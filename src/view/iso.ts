import type { Tile } from '../shared/contracts.ts'

export type Point = readonly [number, number]
export type Paint = string | CanvasGradient
export type Finish = readonly [string, string, string]
export const steel: Finish = ['#d9e5ef','#92a6bc','#687e98']
export const metal: Finish = ['#98aabe','#62758d','#41536c']
export const dark: Finish = ['#536479','#303e52','#212e40']
export const black: Finish = ['#293546','#172334','#0e1725']
export const safety: Finish = ['#ffdf72','#ffb422','#db7d10']

export function project(x: number, y: number, z = 0): Point {
  return [45*x - 38*y, 21*x + 25*y - 47*z]
}

export function footprint(x: number, y: number, w: number, d: number, z: number, cut = 0) {
  const a = x-w/2, b = x+w/2, c = y-d/2, e = y+d/2
  const corners: Tile[] = cut
    ? [[a+cut,c],[b-cut,c],[b,c+cut],[b,e-cut],[b-cut,e],[a+cut,e],[a,e-cut],[a,c+cut]]
    : [[a,c],[b,c],[b,e],[a,e]]
  return corners.map(([u,v]) => project(u,v,z))
}

// Orthographic primitives. Each material has a top, a lit face and a shaded face.
export class Iso {
  ctx: CanvasRenderingContext2D
  constructor(ctx: CanvasRenderingContext2D) { this.ctx = ctx }

  path(points: Point[]) {
    this.ctx.beginPath()
    for (const [x,y] of points) this.ctx.lineTo(x,y)
  }

  poly(points: Point[], fill: Paint, edge?: string, width = 1) {
    this.path(points)
    this.ctx.closePath()
    this.ctx.fillStyle = fill
    this.ctx.fill()
    if (edge) {
      this.ctx.strokeStyle = edge
      this.ctx.lineWidth = width
      this.ctx.stroke()
    }
  }

  line(points: Point[], color: string, width: number) {
    this.path(points)
    this.ctx.strokeStyle = color
    this.ctx.lineWidth = width
    this.ctx.stroke()
  }

  disk([x,y]: Point, radius: number, color: Paint, height = radius) {
    this.ctx.beginPath()
    this.ctx.ellipse(x,y,radius,height,0,0,Math.PI*2)
    this.ctx.fillStyle = color
    this.ctx.fill()
  }

  light([x,y]: Point, size: number, color: string) {
    const glow = this.ctx.createRadialGradient(x,y,0,x,y,size*4)
    glow.addColorStop(0, color + 'bb')
    glow.addColorStop(1, color + '00')
    this.disk([x,y], size*4, glow)
    this.disk([x,y], size, color)
    this.disk([x-.4,y-.6], size*.52, '#ffffffbe')
  }

  plate(x: number, y: number, w: number, d: number, z: number, color: Paint, cut = 0, edge?: string) {
    this.poly(footprint(x,y,w,d,z,cut), color, edge)
  }

  shadow(x: number, y: number, w: number, d: number, z = 0) {
    for (const a of [.36,.21,.08,0])
      this.plate(x+.06,y+.07,w+a,d+a,z,'#0c192f29',Math.min(.15, w/3, d/3))
  }

  box(x: number, y: number, w: number, d: number, z: number, h: number, colors: Finish, cut = 0) {
    const top = footprint(x,y,w,d,z+h,cut)
    const bottom = footprint(x,y,w,d,z,cut)
    for (let i = 1; i < top.length-1; i++) {
      this.poly([top[i],top[i+1],bottom[i+1],bottom[i]],colors[i <= (cut ? 3 : 1) ? 2 : 1])
    }
    this.poly(top,colors[0])
    if (h > .09) this.line(top.slice(cut ? 2 : 1, cut ? 7 : 4),'#ffffff47',1)
  }

  // Local coordinates on the southeast or southwest face of a machine.
  face(x: number, y: number, z: number, side: 'front' | 'right', paint: (ctx: CanvasRenderingContext2D) => void) {
    const [u,v] = project(x,y,z)
    this.ctx.save()
    if (side === 'front') this.ctx.transform(1,21/45,0,1,u,v)
    else this.ctx.transform(1,-25/38,0,1,u,v)
    paint(this.ctx)
    this.ctx.restore()
  }

  label([x,y]: Point, text: string, color: string, font: string, bg: string, width: number, height: number, glow?: string) {
    const c = this.ctx
    c.save()
    c.translate(x,y)
    c.fillStyle = bg
    c.beginPath()
    c.roundRect(-width/2,-height/2,width,height,6)
    c.fill()
    c.strokeStyle = '#e0ebff42'
    c.lineWidth = 1.2
    c.stroke()
    if (glow) this.light([-width/2+11,0],3.6,glow)
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.fillStyle = color
    c.font = font
    c.fillText(text,glow ? 6 : 0,0.7)
    c.restore()
  }
}
