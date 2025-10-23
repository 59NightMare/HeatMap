import * as THREE from 'three'
import { CanvasTexture, PlaneGeometry, ShaderMaterial } from 'three'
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
  private heatMapTexture: THREE.Texture | null = null
  private colorTexture: THREE.Texture | null = null

  // 主渲染器和场景（用于普通物体）
  mainRenderer: THREE.WebGLRenderer
  mainScene: THREE.Scene

  // 热力图专用渲染器和场景
  heatRenderer: THREE.WebGLRenderer
  heatScene: THREE.Scene

  camera: THREE.Camera
  composer: EffectComposer | null = null

  instancedMesh: THREE.InstancedMesh | null = null
  instanceCount = 0
  dummyList: THREE.Object3D[] = []
  initZoom = 0
  lastZoom = 0

  container: HTMLElement | null = null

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
      alpha: true
    })

    this.heatRenderer.setSize(container.clientWidth, container.clientHeight)
    this.heatRenderer.setPixelRatio(window.devicePixelRatio)
    this.heatRenderer.setClearColor(0x000000, 0)

    this.heatRenderer.domElement.style.position = 'absolute'
    this.heatRenderer.domElement.style.top = '0'
    this.heatRenderer.domElement.style.left = '0'
    this.heatRenderer.domElement.style.pointerEvents = 'none'
    this.heatRenderer.domElement.style.zIndex = '10'

    container.appendChild(this.heatRenderer.domElement)

    this.createOpacityTexture()
    this.createColorTexture()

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
      [1.0, 'rgb(255, 0, 0)']
    ]
    const canvasColor = document.createElement('canvas')
    canvasColor.width = 256
    canvasColor.height = 1
    const ctxColor = canvasColor.getContext('2d')
    if (ctxColor) {
      const grd = ctxColor.createLinearGradient(0, 0, 256, 0)
      colors.forEach(([percent, color]) => {
        // @ts-ignore
        grd.addColorStop(percent, color)
      })
      ctxColor.fillStyle = grd
      ctxColor.fillRect(0, 0, 256, 1)
    }
    this.colorTexture = new CanvasTexture(canvasColor)
  }

  createShaderMaterial (uniforms: UniformsParams) {
    return new ShaderMaterial({
      uniforms: {
        opacity: { value: uniforms.opacity },
        heatMapTexture: { value: uniforms.heatMapTexture },
        colorTexture: { value: uniforms.colorTexture }
      },
      vertexShader: `
        varying vec2 vUv;
        void main(){
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying vec2 vUv;
        uniform float opacity;
        uniform sampler2D heatMapTexture;
void main() {
  vec4 heatSample = texture2D(heatMapTexture, vUv);
  float intensity = vInstanceColor.r * intensityScale;
  float weight = heatSample.a * intensity;
  weight = clamp(weight, 0.0, 1.0); // 限制强度在0~1之间
  vec4 color = texture2D(colorTexture, vec2(weight, 0.5));
  gl_FragColor = vec4(color.rgb, color.a * opacity);
}
      `,
      transparent: true,
      depthTest: false,
      // blending: THREE.AdditiveBlending
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.SrcAlphaFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor
    })
  }

  addShader (composer: any) {
    const colorFullShader = {
      uniforms: {
        tDiffuse: { value: null },
        opacity: { value: 1 },
        colorTexture: { value: this.colorTexture },
        intensityScale: { value: 1.0 }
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
          vec4 texel = texture2D(tDiffuse, vUv);
          float alpha = texel.a;
          alpha = clamp(alpha, 0.0, 1.0);
          alpha = log(1.0 + alpha * 2.0) / log(3.0);
          alpha = smoothstep(0.0, 1.0, alpha);
          vec4 color = texture2D(colorTexture, vec2(alpha, 0.0));
          float threshold = smoothstep(0.01, 0.12, alpha);
          gl_FragColor = vec4(color.rgb * threshold, alpha * threshold * opacity);
        }
      `
    }
    composer.addPass(new ShaderPass(colorFullShader))
  }

  // === InstancedMesh 版本 ===
  addHeatPoints(points: HeatMapPoint[]) {
    this.clearHeatPoints();
  
    const geometry = new THREE.PlaneGeometry(10, 10);
    const material = this.createShaderMaterial({
      opacity: 1,
      heatMapTexture: this.heatMapTexture!,
      colorTexture: this.colorTexture!
    });
  
    this.instanceCount = points.length;
    this.instancedMesh = new THREE.InstancedMesh(geometry, material, this.instanceCount);
    this.instancedMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  
    const color = new THREE.Color();
    this.dummyList = [];
    points.forEach((p, i) => {
      const dummy = new THREE.Object3D();
      dummy.position.set(p.x, p.y, p.z);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      this.instancedMesh!.setMatrixAt(i, dummy.matrix);
      this.dummyList.push(dummy);
      
      // 将强度信息存入实例颜色的r通道
      color.setRGB(p.intensity, 0, 0); // 仅使用r通道存储强度
      this.instancedMesh!.setColorAt(i, color);
    });
  
    this.instancedMesh.instanceColor!.needsUpdate = true;
    this.heatScene.add(this.instancedMesh);
  }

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

  render () {
    this.mainRenderer.render(this.mainScene, this.camera)
    if (this.composer) this.composer.render()
    else this.heatRenderer.render(this.heatScene, this.camera)
  }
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
