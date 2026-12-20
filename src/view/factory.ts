import { traffic } from '../robots/lanes.ts'
import type { Cell, Snapshot, Tile } from '../shared/contracts.ts'
import { Iso, project, steel, metal, dark, black, safety, type Finish } from './iso.ts'

const colors: Record<Cell['part'], Finish> = {
  red: ['#ff9891','#f15850','#bd3941'],
  blue: ['#85c7ff','#418df6','#285cc4'],
  gold: ['#ffe188','#ffb324','#e17e16']
}

export function stack(g: Iso, x: number, y: number, z: number, part: Cell['part'], count: number) {
  if (!count) return
  g.box(x,y,.83,.79,z,.075,dark)
  for (let i=0; i<count; i++) {
    const h = z + .075 + i*.191
    g.box(x,y,.75,.71,h,.185,colors[part],.036)
    g.line([project(x-.33,y+.356,h+.012),project(x+.34,y+.356,h+.012),
      project(x+.376,y+.32,h+.012),project(x+.376,y-.32,h+.012)],'#321d365e',1.6)
    g.line([project(x-.09,y+.356,h+.128),project(x+.09,y+.356,h+.128)],'#251c2c94',2.5)
    g.line([project(x+.376,y-.1,h+.129),project(x+.376,y+.1,h+.129)],'#22142a7d',2.5)
  }
  const h = z+.075+count*.191
  g.plate(x,y,.59,.54,h,'#1e233026',.03,'#ffffff66')
  g.plate(x-.13,y+.09,.18,.17,h,'#ffffffe0')
}

function deck(g: Iso) {
  g.box(6,3.5,14.16,13.65,-.63,.3,black,.38)
  g.box(6,3.5,14.26,13.75,-.45,.37,dark,.38)
  g.box(6,3.5,14.28,13.77,-.15,.15,metal,.39)
  g.plate(6,3.5,14.16,13.65,0,'#a2b1bf',.34,'#dce7ee')
  for (let i=0; i<13; i++) {
    g.face(i,10.38,-.29,'front', c => {
      c.fillStyle = '#1c2a3a'
      c.fillRect(-17,-5,34,10)
      c.fillStyle = i%3 === 1 ? '#a4efff' : '#38495e'
      c.fillRect(-14,-2,28,4)
    })
    g.face(13.14,i-2.5,-.29,'right', c => {
      c.fillStyle = '#101b2a'
      c.fillRect(-14,-5,28,10)
      c.fillStyle = i%3 === 2 ? '#80deff' : '#314256'
      c.fillRect(-12,-2,24,4)
    })
  }
  for (let x=-.5; x<13; x++) {
    for (let y=-2.5; y<10; y++) {
      if (y>9 || (x<0 && y< -2)) continue
      g.plate(x,y,.987,.987,0,(x+y)%2 === 0 ? '#bbcad5' : '#b8c6d1',0,'#91a3b1')
      g.disk(project(x+.43,y+.43),1.1,'#84959f',.7)
    }
  }
}

function roads(g: Iso, map: Snapshot['map']) {
  const { exits } = traffic(map)
  // Stroke in floor coordinates to keep the road width uniform at junctions.
  const c = g.ctx
  c.save()
  c.transform(45,21,-38,25,0,0)
  c.lineCap = 'round'
  c.lineJoin = 'round'
  for (const [width, color] of [[1.45,'#8496a6'], [1.37,'#ecf1ef'], [1.25,'#596979']] as const) {
    c.beginPath()
    for (const [a,neighbors] of exits) for (const b of neighbors) {
      c.moveTo(...a)
      c.lineTo(...b)
    }
    c.strokeStyle = color
    c.lineWidth = width
    c.stroke()
  }
  c.restore()
  for (const [a, neighbors] of exits) for (const b of neighbors) {
    const dx=b[0]-a[0], dy=b[1]-a[1]
    const p = (forward: number, across: number) => project(a[0]+dx*forward-dy*across,a[1]+dy*forward+dx*across)
    if ((a[0]+a[1])%3 === 1) {
      g.poly([p(.19,-.17),p(.64,0),p(.19,.17),p(.29,0)],'#d6e0e5c7')
    } else g.line([p(.28,0),p(.7,0)],'#c1ced7ad',2.4)
  }
  for (const y of [0,4,8]) for (const x of [0,6,12]) {
    for (let i=-2; i<=2; i++) {
      if (x!==12) g.plate(x+.99,y+i*.2,.37,.098,0,'#e0e5e5b8')
    }
  }
}

function rail(g: Iso, x: number, y: number, length: number) {
  const spans = Math.ceil(length/1.25)
  for (let i=0;i<=spans;i++) {
    const px = x+length*i/spans
    g.box(px,y,.13,.13,0,.09,dark)
    g.box(px,y,.067,.067,.09,.42,safety)
  }
  for (const z of [.26,.5]) g.box(x+length/2,y,length+.07,.068,z,.05,safety)
}

function ventilator(g: Iso, x: number, y: number, z: number) {
  g.box(x,y,.83,.76,z,.22,metal,.04)
  g.plate(x,y,.76,.69,z+.22,'#c4d3de')
  const at = project(x,y,z+.22)
  g.disk(at,18,'#29384a',10)
  g.disk(at,15,'#66778c',8)
  for (let a=0; a<6; a++) {
    const ang = a*Math.PI/3
    g.line([at,[at[0]+Math.cos(ang)*12,at[1]+Math.sin(ang)*6]],'#28384a',4)
  }
  g.disk(at,4,'#98adc0',2.5)
}

function warehouse(g: Iso, [x,y]: Tile) {
  const cy = y-2.03
  g.shadow(x,cy,4.6,2.1)
  g.box(x,cy,4.55,2.04,0,.22,dark)
  g.box(x,cy,4.39,1.94,.22,1.46,steel)
  g.face(x+2.2,cy,1.1,'right',c => {
    c.fillStyle = '#50657b'
    for (let i=-34;i<=34;i+=5) c.fillRect(i,-22,1,60)
    c.fillStyle = '#253b54'
    c.fillRect(-37,-10,74,19)
    for (let i=-34;i<=29;i+=11) {
      c.fillStyle = '#73b7dc'
      c.fillRect(i,-7,9,12)
      c.fillStyle = '#aadcf5'
      c.fillRect(i,-7,9,5)
    }
  })
  g.face(x,cy+.98,1,'front',c => {
    c.fillStyle = '#4a6079'
    c.fillRect(-97,-28,194,67)
    for (const dx of [-62,0,62]) {
      c.fillStyle = '#253448'
      c.fillRect(dx-28,-23,56,61)
      for (let i=0; i<(dx ? 8 : 3); i++) {
        c.fillStyle = i===0 ? '#faf6c3' : '#8ba4b9'
        c.fillRect(dx-24,-19+i*7,48,5.5)
      }
      c.fillStyle = '#ffc235'
      c.fillRect(dx-29,21,4,16)
      c.fillRect(dx+25,21,4,16)
    }
  })
  g.box(x,cy,4.54,2.12,1.64,.22,dark)
  g.box(x,cy,4.65,2.2,1.86,.13,steel)
  g.plate(x,cy,4.43,1.98,2,'#a9bac9',0,'#778ea3')
  for (const off of [-1.6,-.65]) ventilator(g,x+off,cy-.32,2)
  for (let i=0; i<4;i++) {
    const px=x+.33+i*.44
    g.box(px,cy-.05,.36,1.32,2,.07,metal)
    g.plate(px,cy-.05,.28,1.24,2.08,'#4e637b')
    for (let j=-2; j<=2; j++) g.plate(px,cy-.05+j*.24,.26,.2,2.08,'#6d90ac')
  }
  g.box(x,cy+.99,3.2,.19,1.64,.65,black,.04)
  g.face(x,cy+1.092,1.96,'front',c => {
    c.fillStyle = '#fcfcff'
    c.font = 'bold 17px "Segoe UI", sans-serif'
    c.textAlign = 'center'
    c.fillText('WAREHOUSE',0,6.5)
  })
  for (const dx of [-2,-1.38,1.38,2]) {
    g.box(x+dx,y-.88,.11,.115,0,.36,safety)
    g.box(x+dx,y-.88,.112,.118,.21,.08,black)
  }
}

function storage(g: Iso, x: number, y: number, count: number) {
  g.shadow(x,y,count*.9,.88)
  g.box(x,y,count*.9+.12,.92,0,.1,dark)
  for (let i=0;i<count;i++) {
    const px = x + (i-(count-1)/2)*.9
    stack(g,px,y,.1,(['blue','gold','red'] as const)[i%3], i%2 ? 3 : 4)
  }
  for (const d of [-1,1]) {
    for (const a of [-1,1]) g.box(x+d*(count*.45+.025),y+.42*a,.08,.08,0,1.11,safety)
  }
  g.box(x,y,count*.9+.2,1,1.1,.11,dark)
  for (let i=0;i<count;i++) {
    const px=x+(i-(count-1)/2)*.9
    g.box(px,y,.74,.77,1.21,.39,metal)
    g.plate(px,y,.16,.77,1.61,'#c6d5dd')
  }
}

export function drawDock(g: Iso, [x,y]: Tile, active: boolean) {
  const cy = y+1.36
  const light = active ? '#62ffb6' : '#51edfb'
  g.shadow(x,cy,1.96,1.23)
  g.box(x,cy,2.15,1.32,0,.16,dark,.13)
  g.plate(x,cy,1.96,1.17,.17,light,.1)
  g.plate(x,cy,1.85,1.06,.18,'#243e50',.1)
  for (const side of [-1,1]) {
    g.box(x+.79*side,cy,.22,1.14,.18,.21,metal,.04)
    g.plate(x+.79*side,cy,.076,.83,.4,light)
    g.light(project(x+.79*side,cy+.36,.41),3,light)
  }
  const [a,b]=project(x,cy,.2)
  g.poly([[-3,-13],[11,-13],[3,-3],[14,-3],[-10,14],[-3,2],[-15,2]].map(([dx,dy])=>[a+dx,b+dy]),light)
  g.face(x,cy+.66,.085,'front',c => {
    c.fillStyle=light
    c.fillRect(-28,-1.8,56,3.6)
  })
}

export function drawFactory(g: Iso, s: Snapshot) {
  deck(g)
  roads(g,s.map)
  rail(g,-.6,-3,3.75)
  rail(g,8.83,-3,3.7)
  storage(g,1.24,-1.84,4)
  warehouse(g,s.map.warehouse)
  storage(g,10.72,-1.84,4)
  for (const y of [2,6]) {
    for (const [x, w] of [[3,4.45],[9,4.45]]) {
      g.box(x,y,w,2.36,0,.06,metal,.09)
      g.plate(x,y,w-.1,2.24,.065,'#c8d2db',.08)
      for (const edge of [-1,1]) for (let j=0; j<8; j++) {
        const px=x+edge*(w/2-.13), py=y-.91+j*.26
        g.plate(px,py,.14,.24,.07,j%2 ? '#f7be38' : '#3a4758')
      }
    }
    for (const offset of [-.43,.43]) {
      g.box(7.79,y+offset,1.14,.78,.07,.38,metal,.05)
      g.plate(7.79,y+offset,1,.65,.46,'#596f83')
      for (let j=0; j<6; j++) g.plate(7.37+j*.17,y+offset,.08,.6,.465,'#aab9c5')
    }
  }
  rail(g,-.65,9.84,1.28)
  rail(g,3.53,9.84,4.94)
  rail(g,11.36,9.84,1.23)
  for (const x of [4.25,5.28,6.72,7.75]) {
    g.box(x,9.28,.96,.71,0,.21,metal,.05)
    for (let i=0;i<6;i++) g.plate(x-.33+i*.13,9.28,.07,.52,.22,'#415167')
  }
}
