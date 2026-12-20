import { pallet, type Cell, type Tile } from '../shared/contracts.ts'
import { Iso, project, dark, black, steel, metal, safety, type Point, type Finish } from './iso.ts'
import { stack } from './factory.ts'

const orange: Finish = ['#ffb843','#f87516','#c04b0e']
const body: Finish = ['#ffe058','#ffc01b','#ea8a09']

function arm(g: Iso, x: number, y: number, phase: number) {
  const base = project(x,y,.56)
  const bend = project(x-.33+phase*.14,y,1.26-phase*.18)
  const head = project(x+.49,y+.1,1.53-phase*.44)
  const tool: Point = [head[0]+6,head[1]+14]
  function joint(at: Point, r: number) {
    g.disk([at[0]+2,at[1]+3],r+1,'#733710')
    g.disk(at,r,'#ff9627')
    g.disk(at,r*.72,'#343e4b')
    g.disk(at,r*.41,'#9daec1')
    g.disk([at[0]-1,at[1]-1],r*.21,'#dbe0e8')
  }
  function beam(a: Point, b: Point, width: number) {
    g.line([[a[0]+3,a[1]+4],[b[0]+3,b[1]+4]],'#9e400e',width+1)
    g.line([a,b],'#fb7a14',width)
    g.line([[a[0]-3,a[1]-5],[b[0]-3,b[1]-5]],'#ffbc4d',width*.3)
  }
  g.box(x,y,.89,.79,.14,.2,dark,.13)
  g.box(x,y,.68,.64,.34,.17,orange,.13)
  g.line([[base[0]+9,base[1]],[bend[0]+13,bend[1]],[head[0],head[1]]],'#324051',5)
  beam(base,bend,16)
  joint(base,11)
  beam(bend,head,13)
  joint(bend,10)
  g.line([head,tool],'#293446',9)
  g.line([[tool[0]-6,tool[1]+6],[tool[0]-6,tool[1]],[tool[0]+6,tool[1]],[tool[0]+6,tool[1]+6]],'#253044',3)
  joint(head,7)
}

export function center(c: Cell): Tile {
  return [c.at[0] === 5 ? 4.08 : c.at[0] === 2 ? 1.95 : 9.87, c.at[1]+2]
}

export function drawCell(g: Iso, cell: Cell, selected: boolean, rush: boolean, count: number, labelSize: number) {
  const [x,y] = center(cell)
  const light = cell.stock ? rush ? '#ffac27' : '#37f598' : '#ff3b44'
  g.shadow(x,y,1.67,1.92,.07)
  g.box(x,y,1.85,2,.07,.1,dark,.12)
  g.plate(x,y,1.8,1.95,.18,selected ? '#ffcf85' : cell.stock ? '#e5e9ec' : '#ffbdb3',.12)
  g.box(x+.6,y-.61,.41,.51,.18,.86,steel,.04)
  for (let i=0;i<4;i++) g.plate(x+.48+i*.08,y-.61,.045,.35,1.05,'#647589')
  g.box(x+.61,y-.58,.085,.085,1.05,.31,black)
  g.light(project(x+.61,y-.58,1.37),4.9,light)
  arm(g,x-.12,y-.17,cell.stock ? Math.sin(cell.progress*Math.PI)**2 : .95)
  for (const slot of [1,0]) {
    const cx = x+.43-slot*.87, cy = y+.51
    const n = Math.min(pallet, Math.max(0, count-slot*pallet))
    g.box(cx,cy,.83,.81,.18,.056,metal)
    g.plate(cx,cy,.73,.71,.24,'#455267')
    stack(g,cx,cy,.24,cell.part,n)
  }
  const [u,v] = project(x-.56,y+.39,1.13)
  g.line([[u,v],[u,v+45]],'#364658',3)
  g.label([u,v],cell.id,'#fff','bold '+21*labelSize+'px "Segoe UI", sans-serif',
    cell.stock ? '#172233' : '#b3232c',42*labelSize,29*labelSize,light)
}

export function drawRobot(g: Iso, x: number, y: number, selected: boolean, charging: boolean) {
  if (selected) {
    const at = project(x,y)
    g.disk(at,51,'#ffb736',28)
    g.disk(at,48,'#785128',25)
  }
  g.shadow(x,y,.97,.9)
  g.box(x,y,.98,.87,.04,.23,black,.1)
  for (const dx of [-.32,.32]) for (const dy of [-.32,.32]) {
    g.box(x+dx,y+dy,.28,.34,.035,.2,black,.03)
    g.box(x+dx,y+dy,.15,.35,.085,.092,metal,.02)
  }
  g.box(x,y,1.12,.98,.2,.29,body,.13)
  g.box(x,y,.91,.78,.49,.07,safety,.08)
  g.box(x,y,.81,.68,.56,.072,black,.08)
  g.plate(x,y,.71,.58,.64,'#738091',.06)
  for (const offset of [-.21,0,.21])
    g.plate(x+offset,y,.105,.51,.65,'#354354',.02)
  g.face(x,y+.495,.34,'front',c => {
    c.fillStyle='#1b2939'
    c.fillRect(-14,-4,28,8)
    c.fillStyle=charging ? '#6affaf' : '#a0f7ff'
    c.fillRect(-11,-2,7,3)
    c.fillRect(4,-2,7,3)
  })
  g.face(x+.565,y,.34,'right',c => {
    c.fillStyle='#3b3023'
    for (let i=-1; i<=1; i++) c.fillRect(i*5-1,-3,2.5,6)
  })
  for (const side of [-1,1]) g.light(project(x+side*.43,y+.38,.5),2.4,charging ? '#5cff9e' : '#fffaaf')
}

export function portrait(canvas: HTMLCanvasElement) {
  canvas.width = 144
  canvas.height = 120
  const c = canvas.getContext('2d')!
  c.setTransform(1.58,0,0,1.58,72,68)
  c.lineJoin = 'round'
  drawRobot(new Iso(c),0,0,false,false)
}
