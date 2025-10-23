import * as THREE from 'three'
import { CanvasTexture, Mesh, PlaneGeometry, ShaderMaterial } from 'three'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { OrbitControls, RenderPass, ShaderPass } from 'three/examples/jsm/Addons.js'

interface HeatMapPoint {
  x: number
  y: number
  z: number
  intensity: number
}

interface UniformsParams {
  opacity: number
  heatMapTexture: THREE.Texture
  colorTexture: THREE.Texture
}

export class HeatMap3D {
  private heatMapTexture: THREE.Texture | null = null;
  private colorTexture: THREE.Texture | null = null;

  // 主渲染器和场景（用于普通物体）
  mainRenderer: THREE.WebGLRenderer
  mainScene: THREE.Scene

  // 热力图专用渲染器和场景
  heatRenderer: THREE.WebGLRenderer
  heatScene: THREE.Scene

  camera: THREE.Camera
  composer: EffectComposer | null = null;

  instancedMesh: THREE.InstancedMesh | null = null
  instanceCount:number = 0
  dummyList: THREE.Object3D[] = []
  initZoom: number = 0;
  lastZoom: number = 0;

  // DOM 容器
  container: HTMLElement | null = null;

  constructor (mainScene: THREE.Scene, mainRenderer: THREE.WebGLRenderer, camera: THREE.Camera, container: HTMLElement) {
    this.mainScene = mainScene
    this.mainRenderer = mainRenderer
    this.camera = camera
    this.container = container

    // 创建热力图专用场景
    this.heatScene = new THREE.Scene()

    // 创建热力图专用渲染器
    this.heatRenderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true // 启用透明背景
    })
    this.heatRenderer.setSize(container.clientWidth, container.clientHeight)
    this.heatRenderer.setPixelRatio(window.devicePixelRatio)
    this.heatRenderer.setClearColor(0x000000, 0) // 透明背景

    // 设置热力图渲染器的 DOM 样式
    this.heatRenderer.domElement.style.position = 'absolute'
    this.heatRenderer.domElement.style.top = '0'
    this.heatRenderer.domElement.style.left = '0'
    this.heatRenderer.domElement.style.pointerEvents = 'none' // 不阻挡鼠标事件
    this.heatRenderer.domElement.style.zIndex = '10' // 确保在主渲染器之上

    // 将热力图渲染器添加到容器
    container.appendChild(this.heatRenderer.domElement)

    this.createOpacityTexture()
    this.createColorTexture()

    // 为热力图场景创建后期处理
    this.composer = new EffectComposer(this.heatRenderer)
    this.composer.addPass(new RenderPass(this.heatScene, this.camera))
    this.addShader(this.composer)
  }

  createOpacityTexture () {
    const radius = 50
    const canvas2d = document.createElement('canvas')
    canvas2d.width = radius * 2
    canvas2d.height = radius * 2
    const ctx = canvas2d.getContext('2d')
    if (ctx) {
      const grd = ctx.createRadialGradient(radius, radius, 0, radius, radius, radius)
      grd.addColorStop(0, 'rgba(255,255,255,1)')
      grd.addColorStop(1, 'rgba(0,0,0,0)')
      ctx.fillStyle = grd
      ctx.fillRect(0, 0, radius * 2, radius * 2)
    }
    this.heatMapTexture = new CanvasTexture(canvas2d)
  }

  createColorTexture () {
    const colors = [
      [0, 'rgba(0, 0, 255, 0)'],
      [0.2, 'rgba(0, 0, 255, 0.5)'],
      [0.6, 'rgba(0, 255, 0, 0.5)'],
      [0.8, 'yellow'],
      [1.0, 'rgb(255, 0, 0)'],
    ]
    const canvasColor = document.createElement('canvas')
    canvasColor.width = 256
    canvasColor.height = 1
    const ctxColor = canvasColor.getContext('2d')
    if (ctxColor) {
      const grd = ctxColor.createLinearGradient(0, 0, 256, 0)
      colors.forEach(([percent, color]) => {
        //@ts-ignore
        grd.addColorStop(percent, color)
      })
      ctxColor.fillStyle = grd
      ctxColor.fillRect(0, 0, 256, 1)
    }
    this.colorTexture = new CanvasTexture(canvasColor)
  }
  createShaderMaterial (uniforms: UniformsParams) {
    const shaderMaterial = new ShaderMaterial({
      uniforms: {
        opacity: { value: uniforms.opacity },
        heatMapTexture: { value: uniforms.heatMapTexture },
        colorTexture: { value: uniforms.colorTexture },
      },
      vertexShader: `
        varying vec2 vUv;
        void main(){
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying vec2 vUv;
        uniform float opacity;
        uniform sampler2D heatMapTexture;
        uniform sampler2D colorTexture;
        void main(){
          vec4 colors = texture2D(heatMapTexture, vUv);
          float a = colors.a * opacity;
          // 输出白色，alpha 值保持热力强度，让后期处理来着色
          gl_FragColor = vec4(1.0, 1.0, 1.0, a);
        }
      `,
      transparent: true,
      depthTest: false,
      blending:THREE.AdditiveBlending
      // blending: THREE.CustomBlending,
      // blendEquation: THREE.AddEquation,
      // blendSrc: THREE.SrcAlphaFactor,
      // blendDst: THREE.OneMinusSrcAlphaFactor,
      // blendSrcAlpha: THREE.OneFactor,
      // blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    })
    return shaderMaterial
  }

  addShader (composer: any) {
    const colorFullShader = {
      uniforms: {
        tDiffuse: { value: null },
        opacity: { value: 1 },
        colorTexture: { value: this.colorTexture },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float opacity;
        uniform sampler2D tDiffuse;
        uniform sampler2D colorTexture;
        varying vec2 vUv;
        void main() {
          //得到一个像素点的 rgba 颜色
          vec4 texel = texture2D( tDiffuse, vUv );
          //以 alpha 值作为热力强度
          float alpha = texel.a;
          // 控制叠加强度，防止红色区域扩大
          alpha = clamp(alpha, 0.0, 1.0);
          // 使用对数函数压缩高强度区域，保持红色区域大小
          alpha = log(1.0 + alpha * 2.0) / log(3.0);
          // 轻微的平滑处理
          alpha = smoothstep(0.0, 1.0, alpha);
          //从色阶表中取得该热力对应的颜色
          vec4 color = texture2D( colorTexture, vec2( alpha, 0.0 ));
          
          // 更宽松的阈值过滤，保护边缘
          float threshold = smoothstep(0.01, 0.12, alpha);
          gl_FragColor = vec4(color.rgb * threshold, alpha * threshold * opacity);
           //gl_FragColor = vec4(color.rgb * alpha, alpha * opacity);
        }
      `,
    }
    const colorFullPass = new ShaderPass(colorFullShader)
    composer.addPass(colorFullPass)
  }

  // 添加热力点
  addHeatPoints (points: HeatMapPoint[]) {
    this.clearHeatPoints()

    const geometry = new PlaneGeometry(10, 10)
    const material = this.createShaderMaterial({
      opacity: 1,
      heatMapTexture: this.heatMapTexture!,
      colorTexture: this.colorTexture!
    })

    this.instanceCount = points.length
    this.instancedMesh = new THREE.InstancedMesh(geometry, material, this.instanceCount)
    this.instancedMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)

    const color = new THREE.Color()
    this.dummyList = [] // 重置
    points.forEach((p, i) => {
      const dummy = new THREE.Object3D()
      dummy.position.set(p.x, p.y, p.z)
      dummy.scale.set(1, 1, 1)
      dummy.updateMatrix()
      this.instancedMesh!.setMatrixAt(i, dummy.matrix)
      // console.log(dummy, "new")
      this.dummyList.push(dummy)
      // intensity 存到颜色的 alpha（或者存到 r 通道）
      color.setRGB(p.intensity, p.intensity, p.intensity)
      this.instancedMesh!.setColorAt(i, color)
    })

    this.instancedMesh.instanceColor!.needsUpdate = true
    this.heatScene.add(this.instancedMesh)
  }
  // 清除所有热力点
  clearHeatPoints () {
    if (this.instancedMesh) {
      this.heatScene.remove(this.instancedMesh)
      this.instancedMesh.geometry.dispose()
      if (this.instancedMesh.material instanceof THREE.Material) {
        this.instancedMesh.material.dispose()
      }
      this.instancedMesh = null
    }
  }

  addControlsEvent (controls: OrbitControls) {
    const newZoom = Math.floor(controls.getDistance())
    this.initZoom = newZoom
    this.lastZoom = newZoom
    //注意一下，这里可以加上节流和防抖
    controls.addEventListener('change', () => {
      const zoom = Math.floor(controls.getDistance())
      if (zoom !== this.lastZoom) {
        this.lastZoom = zoom
        this.changeSize()
      }
    })
  }

  changeSize () {
    if (!this.instancedMesh) return
    const newSize = this.lastZoom / this.initZoom
    // console.log(newSize)
    let arr = []
    for (let i = 0; i < this.dummyList.length; i++) {
      const dummy = this.dummyList[i]
      dummy.scale.set(newSize, newSize, 1)
      dummy.updateMatrix()
      this.instancedMesh.setMatrixAt(i, dummy.matrix)
      arr.push(dummy)
      // console.log(dummy)
    }
    this.instancedMesh.instanceMatrix.needsUpdate = true
    this.dummyList = arr
  }
  // 渲染方法
  render () {
    // 先渲染主场景（普通物体）
    this.mainRenderer.render(this.mainScene, this.camera)

    // 再渲染热力图场景（叠加在上面）
    if (this.composer) {
      this.composer.render()
    } else {
      this.heatRenderer.render(this.heatScene, this.camera)
    }
  }

  // 处理窗口大小变化
  handleResize (width: number, height: number) {
    // 更新主渲染器大小
    this.mainRenderer.setSize(width, height)

    // 更新热力图渲染器大小
    this.heatRenderer.setSize(width, height)

    // 更新后期处理器大小
    if (this.composer) {
      this.composer.setSize(width, height)
    }
  }

  // 销毁方法
  dispose () {
    // 清理热力图渲染器
    if (this.container && this.heatRenderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.heatRenderer.domElement)
    }
    this.heatRenderer.dispose()

    // 清理热力点
    this.clearHeatPoints()

    // 清理纹理
    if (this.heatMapTexture) {
      this.heatMapTexture.dispose()
    }
    if (this.colorTexture) {
      this.colorTexture.dispose()
    }
  }
}
function throttle (fn: Function, delay: number) {
  let lastTime = 0
  return function (...args: any[]) {
    const now = Date.now()
    if (now - lastTime >= delay) {
      fn.apply(this, args)
      lastTime = now
    }
  }
}
