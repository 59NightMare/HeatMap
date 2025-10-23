import * as THREE from 'three'
import { CanvasTexture, InstancedBufferAttribute, InstancedMesh, Matrix4, PlaneGeometry, ShaderMaterial, WebGLRenderer } from 'three'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { OrbitControls, RenderPass, ShaderPass } from 'three/examples/jsm/Addons.js'
// 如果你使用分离导入，也可以：
// import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
// import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
// import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js'

interface HeatMapPoint {
  x: number
  y: number
  z: number
  intensity: number // 0..1
}

interface Options {
  useBlur?: boolean
  blurStdDev?: number   // 模糊强度（标准差），默认 2.0
  blurIterations?: number // 迭代次数，默认 1~2
  baseSize?: number     // 每个点的世界单位尺寸（Plane 宽/高），默认 10
}

export class HeatMap3D {
  // 纹理
  private heatMapTexture: THREE.Texture | null = null
  private colorTexture: THREE.Texture | null = null

  // 主渲染器与主场景（外部传入）
  mainRenderer: THREE.WebGLRenderer
  mainScene: THREE.Scene
  camera: THREE.Camera
  container: HTMLElement

  // 热力图专用渲染器与场景
  heatRenderer: THREE.WebGLRenderer
  heatScene: THREE.Scene

  // 后期
  composer: EffectComposer | null = null

  // Instanced
  private instanced: InstancedMesh<PlaneGeometry, ShaderMaterial> | null = null
  private geometry: PlaneGeometry
  private material: ShaderMaterial

  // 数据缓存
  private instanceCount = 0
  private maxCount = 0
  private myInstanceMatrix = new Matrix4()

  // 缩放
  initZoom = 1
  lastZoom = 1

  // 选项
  private opts: Required<Options>

  constructor(mainScene: THREE.Scene, mainRenderer: THREE.WebGLRenderer, camera: THREE.Camera, container: HTMLElement, options: Options = {}) {
    this.mainScene = mainScene
    this.mainRenderer = mainRenderer
    this.camera = camera
    this.container = container

    this.opts = {
      useBlur: options.useBlur ?? true,
      blurStdDev: options.blurStdDev ?? 2.0,
      blurIterations: options.blurIterations ?? 1,
      baseSize: options.baseSize ?? 10
    }

    // 热力图专用场景 & 渲染器
    this.heatScene = new THREE.Scene()
    this.heatRenderer = new WebGLRenderer({ antialias: true, alpha: true })
    this.heatRenderer.setSize(container.clientWidth, container.clientHeight)
    this.heatRenderer.setPixelRatio(window.devicePixelRatio)
    this.heatRenderer.setClearColor(0x000000, 0)

    // 覆盖在主渲染器之上
    const el = this.heatRenderer.domElement
    el.style.position = 'absolute'
    el.style.top = '0'
    el.style.left = '0'
    el.style.pointerEvents = 'none'
    el.style.zIndex = '10'
    container.appendChild(el)

    // 纹理
    this.createOpacityTexture()
    this.createColorTexture()

    // 基础几何（正方形面片）
    this.geometry = new PlaneGeometry(this.opts.baseSize, this.opts.baseSize)
    // UV 已有，用于取径向 alpha 贴图

    // 材质（白色 + alpha，由后期着色）
    this.material = new ShaderMaterial({
      uniforms: {
        heatMapTexture: { value: this.heatMapTexture },
        globalOpacity: { value: 1.0 },
        scaleFactor: { value: 1.0 }, // 跟随相机距离缩放
      },
      vertexShader: `
        attribute mat4 myInstanceMatrix;
        attribute float instanceIntensity;
        varying float vIntensity;
        varying vec2 vUv;
        uniform float scaleFactor;
        void main() {
          vUv = uv;
          vIntensity = instanceIntensity;
          // 在本地空间内做额外缩放，避免频繁更新实例矩阵
          vec3 pos = position;
          pos.xy *= scaleFactor;
          vec4 worldPos = myInstanceMatrix * vec4(pos, 1.0);
          gl_Position = projectionMatrix * modelViewMatrix * worldPos;
        }
      `,
      fragmentShader: `
        uniform sampler2D heatMapTexture;
        uniform float globalOpacity;
        varying vec2 vUv;
        varying float vIntensity;
        void main() {
          float a = texture2D(heatMapTexture, vUv).a * vIntensity * globalOpacity;
          // 输出白色，靠后期映射颜色
          gl_FragColor = vec4(1.0, 1.0, 1.0, a);
        }
      `,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending, // 加色混合
    })

    // 先构建一个空的 InstancedMesh，占位（后续 addHeatPoints 时扩容/重建）
    this.rebuildInstanced(0)

    // 后期
    this.composer = new EffectComposer(this.heatRenderer)
    this.composer.addPass(new RenderPass(this.heatScene, this.camera))
    this.addPostprocessing(this.composer)
  }

  /** 生成径向 alpha 贴图（热力点外观） */
  private createOpacityTexture() {
    const radius = 128
    const c = document.createElement('canvas')
    c.width = c.height = radius * 2
    const ctx = c.getContext('2d')!
    const grd = ctx.createRadialGradient(radius, radius, 0, radius, radius, radius)
    grd.addColorStop(0, 'rgba(255,255,255,1)')
    grd.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = grd
    ctx.fillRect(0, 0, c.width, c.height)
    this.heatMapTexture = new CanvasTexture(c)
    this.heatMapTexture.minFilter = THREE.LinearFilter
    this.heatMapTexture.magFilter = THREE.LinearFilter
    this.heatMapTexture.generateMipmaps = false
  }

  /** 颜色查表（0..1 -> 蓝绿黄红） */
  private createColorTexture() {
    const stops: Array<[number, string]> = [
      [0.0, 'rgba(0, 0, 255, 0.0)'],
      [0.2, 'rgba(0, 0, 255, 0.6)'],
      [0.6, 'rgba(0, 255, 0, 0.7)'],
      [0.82, 'rgba(255, 255, 0, 0.9)'],
      [1.0, 'rgba(255, 0, 0, 1.0)'],
    ]
    const w = 256, h = 1
    const c = document.createElement('canvas')
    c.width = w; c.height = h
    const ctx = c.getContext('2d')!
    const grd = ctx.createLinearGradient(0, 0, w, 0)
    stops.forEach(([p, col]) => grd.addColorStop(p, col))
    ctx.fillStyle = grd
    ctx.fillRect(0, 0, w, h)
    this.colorTexture = new CanvasTexture(c)
    this.colorTexture.minFilter = THREE.LinearFilter
    this.colorTexture.magFilter = THREE.LinearFilter
    this.colorTexture.generateMipmaps = false
  }

  /** 后期：可选模糊 + 颜色映射 */
  private addPostprocessing(composer: EffectComposer) {
    // 模糊（双向高斯，迭代若干次）
    if (this.opts.useBlur) {
      const makeBlurPass = (dir: 'x' | 'y') => {
        return new ShaderPass({
          uniforms: {
            tDiffuse: { value: null },
            resolution: { value: new THREE.Vector2(this.container.clientWidth, this.container.clientHeight) },
            direction: { value: dir === 'x' ? new THREE.Vector2(1, 0) : new THREE.Vector2(0, 1) },
            stdDev: { value: this.opts.blurStdDev },
          },
          vertexShader: `
            varying vec2 vUv;
            void main() {
              vUv = uv;
              gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            }
          `,
          fragmentShader: `
            uniform sampler2D tDiffuse;
            uniform vec2 resolution;
            uniform vec2 direction;
            uniform float stdDev;
            varying vec2 vUv;

            // 简化的一维高斯核（根据 stdDev 自适应半径）
            float gaussian(float x, float s) {
              return exp(-(x*x)/(2.0*s*s));
            }

            vec4 blur(sampler2D img, vec2 uv, vec2 dir, float s) {
              float radius = ceil(3.0 * s);
              vec2 texel = dir / resolution;
              vec4 acc = vec4(0.0);
              float wsum = 0.0;
              for (float i = -20.0; i <= 20.0; i += 1.0) {
                if (i > radius || i < -radius) continue;
                float w = gaussian(i, s);
                acc += texture2D(img, uv + texel * i) * w;
                wsum += w;
              }
              return acc / max(wsum, 1e-6);
            }

            void main() {
              gl_FragColor = blur(tDiffuse, vUv, direction, stdDev);
            }
          `,
        })
      }

      for (let i = 0; i < this.opts.blurIterations; i++) {
        composer.addPass(makeBlurPass('x'))
        composer.addPass(makeBlurPass('y'))
      }
    }

    // 颜色映射（按 alpha 到 LUT 取色）
    const colorMapPass = new ShaderPass({
      uniforms: {
        tDiffuse: { value: null },
        colorTexture: { value: this.colorTexture },
        opacity: { value: 1.0 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform sampler2D tDiffuse;
        uniform sampler2D colorTexture;
        uniform float opacity;
        varying vec2 vUv;
        void main() {
          vec4 tex = texture2D(tDiffuse, vUv); // 白色 + alpha
          float a = clamp(tex.a, 0.0, 1.0);

          // 轻微压缩高强度，避免红色泛滥
          a = log(1.0 + a * 2.0) / log(3.0);
          a = smoothstep(0.0, 1.0, a);

          vec3 col = texture2D(colorTexture, vec2(a, 0.0)).rgb;
          float mask = smoothstep(0.01, 0.12, a);

          gl_FragColor = vec4(col * mask, a * mask * opacity);
        }
      `,
    })
    composer.addPass(colorMapPass)
  }

  /** 构建/重建 InstancedMesh（当容量变化时调用） */
  private rebuildInstanced(capacity: number) {
    // 清理旧的
    if (this.instanced) {
      this.heatScene.remove(this.instanced)
      this.instanced.geometry.dispose()
      this.instanced.material.dispose()
      this.instanced = null
    }

    this.maxCount = Math.max(1, capacity)
    const geom = this.geometry.clone()

    // 实例强度（每实例一个 float）
    const intensities = new Float32Array(this.maxCount)
    geom.setAttribute('instanceIntensity', new InstancedBufferAttribute(intensities, 1))

    // 新建 InstancedMesh
    this.instanced = new InstancedMesh(geom, this.material, this.maxCount)
    this.instanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    this.instanced.count = 0 // 当前有效实例数
    this.instanced.renderOrder = 7

    this.heatScene.add(this.instanced)
  }

  /** 扩容策略（翻倍） */
  private ensureCapacity(targetCount: number) {
    if (targetCount <= this.maxCount) return
    const newCap = Math.max(this.maxCount * 2, targetCount)
    this.rebuildInstanced(newCap)
  }

  /** 批量添加热力点 */
  addHeatPoints(points: HeatMapPoint[]) {
    if (!this.instanced) return
    this.ensureCapacity(this.instanceCount + points.length)

    const mesh = this.instanced!
    const intensAttr = mesh.geometry.getAttribute('instanceIntensity') as InstancedBufferAttribute

    points.forEach(p => {
      const id = this.instanceCount
      // 设置实例矩阵（平移到点位置；缩放用 shader 的 scaleFactor 统一控制）
      this.myInstanceMatrix.identity()
      this.myInstanceMatrix.setPosition(p.x, p.y, p.z)
      mesh.setMatrixAt(id, this.myInstanceMatrix)

      // 强度
      intensAttr.setX(id, THREE.MathUtils.clamp(p.intensity, 0, 1))

      this.instanceCount++
    })

    intensAttr.needsUpdate = true
    mesh.count = this.instanceCount
    mesh.instanceMatrix.needsUpdate = true
  }

  /** 添加单个点 */
  addHeatPoint(p: HeatMapPoint) {
    this.addHeatPoints([p])
  }

  /** 清空所有点 */
  clearHeatPoints() {
    if (!this.instanced) return
    this.instanceCount = 0
    this.instanced.count = 0
    // 不释放容量，便于复用；如需释放可调用 dispose()
  }

  /** 绑定 OrbitControls 以响应缩放 */
  addControlsEvent(controls: OrbitControls) {
    const d = Math.max(1, Math.floor(controls.getDistance()))
    this.initZoom = d
    this.lastZoom = d
    controls.addEventListener('change', () => {
      const nd = Math.max(1, Math.floor(controls.getDistance()))
      if (nd !== this.lastZoom) {
        this.lastZoom = nd
        this.updateScaleFactor()
      }
    })
    // 初始化一次
    this.updateScaleFactor()
  }

  /** 根据相机距离设置全局缩放（越远点越大以保持可见） */
  private updateScaleFactor() {
    if (!this.instanced) return
    const k = this.lastZoom / Math.max(1e-6, this.initZoom)
    // 你可以改成反比或非线性映射：例如 scale = pow(k, 0.5)
    const scale = k
    this.material.uniforms.scaleFactor.value = scale
  }

  /** 渲染（主场景先，热力后） */
  render() {
    this.mainRenderer.render(this.mainScene, this.camera)
    if (this.composer) {
      this.composer.render()
    } else {
      this.heatRenderer.render(this.heatScene, this.camera)
    }
  }

  /** 窗口变化 */
  handleResize(width: number, height: number) {
    this.mainRenderer.setSize(width, height)
    this.heatRenderer.setSize(width, height)
    if (this.composer) this.composer.setSize(width, height)
  }

  /** 资源释放 */
  dispose() {
    if (this.container && this.heatRenderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.heatRenderer.domElement)
    }
    this.heatRenderer.dispose()

    if (this.instanced) {
      this.heatScene.remove(this.instanced)
      this.instanced.geometry.dispose()
      this.instanced.material.dispose()
      this.instanced = null
    }
    if (this.heatMapTexture) this.heatMapTexture.dispose()
    if (this.colorTexture) this.colorTexture.dispose()
  }

  /** 可选：调整整体透明度（0..1） */
  setOpacity(opacity: number) {
    this.material.uniforms.globalOpacity.value = THREE.MathUtils.clamp(opacity, 0, 1)
  }

  /** 可选：切换模糊强度或开关（重建后期链更简单稳妥） */
  setBlur(enabled: boolean, stdDev = this.opts.blurStdDev, iterations = this.opts.blurIterations) {
    this.opts.useBlur = enabled
    this.opts.blurStdDev = stdDev
    this.opts.blurIterations = iterations
    if (this.composer) {
      // 重新创建后期（最简单可靠）
      this.composer = new EffectComposer(this.heatRenderer)
      this.composer.addPass(new RenderPass(this.heatScene, this.camera))
      this.addPostprocessing(this.composer)
    }
  }
}
