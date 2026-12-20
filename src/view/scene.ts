import { pallet, transferSeconds, type CellId, type Snapshot } from '../shared/contracts.ts'
import { sameTile, traffic } from '../robots/lanes.ts'
import { Iso, project, type Point } from './iso.ts'
import { drawFactory, drawDock, stack } from './factory.ts'
import { center, drawCell, drawRobot } from './models.ts'

export type Selection = number | CellId | null
const lerp = (a: number,b: number,t: number) => a + (b-a)*t
const clamp = (v: number, limit: number) => Math.max(-limit, Math.min(limit, v))

export function scene(canvas: HTMLCanvasElement, select: (value: Selection) => void) {
  const c = canvas.getContext('2d')!
  const g = new Iso(c)
  const floor = document.createElement('canvas')
  const hits = new Map<Selection, Point>()
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  let zoom = 1, dx = 0, dy = 0, scale = 1, tx = 0, ty = 0
  let state: Snapshot, selected: Selection = null, elapsed = 0
  let map: Snapshot['map'] | undefined
  let routes: ReturnType<typeof traffic>

  function draw() {
    if (!state) return
    const w = canvas.clientWidth, h = canvas.clientHeight
    if (!w || !h) return
    const dpr = Math.min(2.5, window.devicePixelRatio)
    const width = Math.round(w*dpr), height = Math.round(h*dpr)
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
    }
    const mobile = w <= 680
    const fit = Math.min((w-(mobile ? 8 : 28))/1164, (h-(mobile ? 97 : 72))/716)
    scale = fit * zoom
    dx = clamp(dx, 480*scale)
    dy = clamp(dy, 280*scale)
    tx = w/2-136*scale+dx
    ty = h/2-215*scale+dy+(mobile ? 18 : 0)
    c.setTransform(1,0,0,1,0,0)
    c.clearRect(0,0,width,height)
    c.setTransform(scale*dpr,0,0,scale*dpr,tx*dpr,ty*dpr)
    c.lineCap = 'round'
    c.lineJoin = 'round'
    // Cache the machined deck and buildings separately from the moving fleet.
    if (map !== state.map) {
      map = state.map
      routes = traffic(map)
      floor.width = 2400
      floor.height = 1500
      const ctx = floor.getContext('2d')!
      ctx.setTransform(2,0,0,2,930,310)
      ctx.lineJoin = 'round'
      drawFactory(new Iso(ctx),state)
    }
    const shade = c.createRadialGradient(0,0,0,0,0,1)
    shade.addColorStop(0,'#01040ce6')
    shade.addColorStop(.65,'#040710a8')
    shade.addColorStop(1,'#04081000')
    c.save()
    c.translate(142,295)
    c.scale(625,343)
    c.fillStyle = shade
    c.fillRect(-1,-1,2,2)
    c.restore()
    c.drawImage(floor,-465,-155,1200,750)
    map.docks.forEach((at,i) => drawDock(g,at,state.robots.some(r=>r.dock===i && sameTile(r.at,at))))
    hits.clear()
    const objects: { depth: number, paint: () => void }[] = []
    const transfers: (()=>void)[] = []
    const labels: (()=>void)[] = []
    const labelSize = Math.max(1,Math.min(1.4,.5/scale))
    for (const r of state.robots) {
      const speed = r.loaded ? .75 : 1
      const progress = reduced.matches ? 1 : 1-Math.max(0,r.travelRemaining-elapsed)*speed
      const x = lerp(r.from[0],r.at[0],progress)
      const y = lerp(r.from[1],r.at[1],progress)
      const [u,v] = project(x,y)
      const charging = r.dock !== null && sameTile(r.at,map.docks[r.dock]) && r.travelRemaining===0
      const active = selected === r.id
      if (active) {
        const target = r.dock !== null ? map.docks[r.dock] :
          r.job ? (r.loaded ? state.cells.find(cell=>cell.id===r.job)?.at : map.warehouse) : undefined
        const route = target && routes.route(r.at,target)
        if (route?.length) {
          c.setLineDash([7,6])
          g.line([[u,v],project(...r.at),...route.map(p=>project(...p))],'#ffbf4a',4)
          c.setLineDash([])
        }
      }
      const transfer = r.busy && !reduced.matches
      const t = 1-Math.max(0,r.busyFor-elapsed)/transferSeconds
      const cell = state.cells.find(cell=>cell.id===r.job)
      objects.push({ depth:v, paint: () => {
        drawRobot(g,x,y,active,charging)
        if (r.loaded && cell && !transfer) stack(g,x,y,.66,cell.part,pallet)
      }})
      if (cell && transfer) {
        // The stack clears the machine as one piece, then settles into a free slot.
        const [cx,cy] = center(cell)
        const [hx,hy] = map.warehouse
        const px = r.loaded ? cx+(cell.stock ? -.44 : .43) : hx
        const py = r.loaded ? cy+.51 : hy-.98
        const f = r.loaded ? t : 1-t
        transfers.push(()=>stack(g,lerp(x,px,f),lerp(y,py,f),
          .66+Math.sin(t*Math.PI)*.72-f*.42,cell.part,pallet))
      }
      hits.set(r.id,[u,v-(r.loaded ? 35 : 17)])
      labels.push(() => {
        const size = Math.max(1,Math.min(1.65,.68/scale))
        const color = charging ? '#62ffb6' : active ? '#ffad53' : '#131e2df5'
        const load = transfer ? (r.loaded ? 1-t : t) : Number(r.loaded)
        g.label([u,v-28-46*load], 'R'+r.id, active || charging ? '#121a21' : '#fff',
          'bold '+16*size+'px "Segoe UI", sans-serif', color,37*size,23*size)
      })
    }
    for (const cell of state.cells) {
      const [x,y] = center(cell)
      const [u,v] = project(x,y)
      hits.set(cell.id,[u,v-24])
      const rush = cell.id==='F' && state.time<state.rushUntil
      objects.push({ depth: v, paint: () => drawCell(g,cell,selected===cell.id,rush,cell.stock,labelSize) })
    }
    objects.sort((a,b)=>a.depth-b.depth).forEach(o=>o.paint())
    transfers.forEach(paint=>paint())
    labels.forEach(paint=>paint())
  }

  function update(s: Snapshot, value: Selection, fraction: number) {
    state = s
    elapsed = fraction
    selected = value
    draw()
  }

  const minus = document.querySelector<HTMLButtonElement>('#zoom-out')!
  const plus = document.querySelector<HTMLButtonElement>('#zoom-in')!
  const reset = document.querySelector<HTMLButtonElement>('#zoom')!
  function changeZoom(delta: number) {
    zoom = delta ? Math.min(2.5,Math.max(.75,zoom+delta)) : 1
    if (!delta) dx = dy = 0
    reset.textContent = Math.round(zoom*100)+'%'
    canvas.parentElement!.classList.toggle('zoomed',zoom>1)
    minus.disabled = zoom<=.75
    plus.disabled = zoom>=2.5
    draw()
  }
  minus.onclick = () => changeZoom(-.25)
  plus.onclick = () => changeZoom(.25)
  reset.onclick = () => changeZoom(0)
  let drag: { x: number, y: number, dx: number, dy: number } | null = null
  canvas.onpointerdown = e => {
    canvas.setPointerCapture(e.pointerId)
    drag = { x:e.clientX,y:e.clientY,dx,dy }
  }
  canvas.onpointermove = e => {
    if (!drag) return
    dx = drag.dx + e.clientX-drag.x
    dy = drag.dy + e.clientY-drag.y
    draw()
  }
  canvas.onpointercancel = () => { drag = null }
  canvas.onpointerup = e => {
    if (drag && Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<5) {
      const rect = canvas.getBoundingClientRect()
      const x = (e.clientX-rect.left-tx)/scale, y = (e.clientY-rect.top-ty)/scale
      let best: Selection = null, distance = 1
      for (const [key,[u,v]] of hits) {
        const d = Math.hypot(u-x,v-y)/(typeof key === 'number' ? 48 : 63)
        if (d<distance) { best = key; distance = d }
      }
      select(best)
    }
    drag = null
  }
  new ResizeObserver(draw).observe(canvas)
  return update
}
