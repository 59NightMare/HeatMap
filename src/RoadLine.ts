export class RoadLine extends Mesh {
  points: Vector[]
  map: VMap
  constructor (points: Vector[], opt: { color?: string, bgc?: string, width?: number, style?: string } = {}, vmap) {
    super()
    const { bgc, color, width, style } = opt
    this.map = vmap
    this.points = points
    this.width = width || this.map.options.roadLineWidth || (ua.pc ? 0.6 : 0.4)
    this.up = new Vector3(0, 0, 1)

    const map = new Texture(document.createElement('canvas'))
    map.minFilter = LinearFilter
    map.wrapS = map.wrapT = RepeatWrapping
    map.repeat.x = 0.3

    // 创建材质
    this.material = new MeshBasicMaterial({
      transparent: true,
      opacity: 1,
      depthTest: false,
      depthWrite: false,
      map,
    })

    // this.renderOrder = renderOrderConfig.line
    if (style === 'dashed') {
      this.setTexture2(bgc, color)
    } else {
      this.setTexture(bgc, color)
    }
    //https://github.com/shawn0326/three.path
    // 原文链接：https://blog.csdn.net/weixin_39481659/article/details/125220508
    // https://www.cnblogs.com/dojo-lzz/p/9219290.html
    // https://blog.csdn.net/Amesteur/article/details/95964526
    // 来源：https://www.cnblogs.com/s0611163/p/15549819.html
    this.update()
    this.animate()
  }

  setTexture (bg = 'blue', icon = 'red') {
    let t = this.material.map.image
    let i = t.getContext('2d')
    t.width = 256 * 3
    t.height = 256
    i.clearRect(0, 0, t.width, t.height)
    i.fillStyle = '#999'
    i.fillRect(0, 0, t.width, t.height)
    i.fillStyle = bg
    i.fillRect(0, 30, t.width, t.height - 60)

    i.beginPath()
    i.moveTo(0, 30)
    i.lineTo(70, 30)
    i.lineTo(170, 128)
    i.lineTo(70, 226)
    i.lineTo(0, 226)
    i.lineTo(100, 128)
    i.closePath()
    i.fillStyle = icon
    i.fill()
    this.material.map.needsUpdate = true
  }

  setTexture2 (bg = 'blue', icon = 'red') {
    let t = this.material.map.image
    let i = t.getContext('2d')
    t.width = 256 * 3
    t.height = 256

    // 设置阴影属性
    i.shadowColor = '#fff'      // 阴影颜色为白色
    i.shadowBlur = 100            // 阴影模糊半径，值越大越模糊
    i.shadowOffsetX = 0          // 阴影水平偏移
    i.shadowOffsetY = 0          // 阴影垂直偏移

    // 设置全局透明度
    i.globalAlpha = 0.01
    i.clearRect(0, 0, t.width, t.height)
    i.fillStyle = bg
    i.fillRect(0, 0, t.width, t.height)
    i.fillStyle = bg
    i.fillRect(0, 30, t.width, t.height - 60)

    // 恢复透明度设置（重要！避免影响后续绘制）
    i.globalAlpha = 1.0

    let tailWidth = 350
    i.beginPath()
    i.moveTo(0, 30)
    i.lineTo(70 + tailWidth, 30) // 控制箭头长度 70 + 300
    i.lineTo(170 + tailWidth, 128) // 控制箭头长度 170 + 300
    i.lineTo(70 + tailWidth, 226) // 控制箭头长度 70 + 300
    i.lineTo(0, 226)
    i.lineTo(100, 128)
    i.closePath()

    i.fillStyle = bg
    i.fill()

    // 重置阴影属性（可选，避免影响后续绘制）
    i.shadowColor = 'transparent'
    i.shadowBlur = 0
    this.material.map.needsUpdate = true
  }


  update (points?: Vector) {
    if (points) {
      this.points = points
    }
    this.geometry && this.geometry.dispose()
    // 创建路线点列表
    var pathPointList = new PathPointList()
    pathPointList.set(this.points, 0.5, 10, this.up, false)

    // 创建 geometry
    var geometry = new PathGeometry()
    geometry.update(pathPointList, {
      width: this._width,
      arrow: false,
    })
    this.geometry = geometry
  }

  RAFID
  _width
  width
  animate () {
    this.RAFID = requestAnimationFrame(() => this.animate())
    if (!this.map.navi.status.isNavi && !this.map.navi.status.isSimulate) this.material.map.offset.x -= 0.01

    let width = this.map.amap.getResolution() * this.width * 15
    width = +width.toFixed(1)

    if (this._width !== width) {
      this._width = width
      this.update()
    }
  }

  //@ts-ignore
  dispose () {
    cancelAnimationFrame(this.RAFID)
    super.dispose()
  }
}