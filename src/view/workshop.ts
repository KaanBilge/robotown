import * as T from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { traffic } from '../robots/lanes.ts'
import type { Cell, Snapshot } from '../shared/contracts.ts'
import { boxSize, palletThickness, slotPosition, stationX } from './pallets.ts'
import { dims, gantry, robot } from './three/models.ts'

type Color = number | T.Material
type Part = Cell['part']
const painted = new Map<number,T.MeshStandardMaterial>()
const rubber=0x172335, gunmetal=0x374961, steel=0x8a9eb2, enamel=0xd6e2ea, yellow=0xffba0b, orange=0xfc6c14
export const parts = { red:0xfc4844, gold:0xffac0e, blue:0x248bff }
const cyan = new T.MeshBasicMaterial({color:0x70f5ff})
const white = new T.MeshBasicMaterial({color:0xfffcdf})
const grid = new T.BoxGeometry()
const drum = new T.CylinderGeometry(.5,.5,1,20)
function mat(c: Color) {
  if (typeof c!=='number') return c
  if (!painted.has(c)) painted.set(c,new T.MeshStandardMaterial({ color:c,roughness:.67,metalness:.08 }))
  return painted.get(c)!
}

export function group(parent: T.Object3D,x=0,y=0,z=0) {
  const node = new T.Group()
  node.position.set(x,y,z)
  parent.add(node)
  return node
}

export function block(parent:T.Object3D, color:Color,x:number,y:number,z:number,
  w:number,h:number,d:number, bevel=0) {
  const mesh = new T.Mesh(bevel ? new RoundedBoxGeometry(w,h,d,1,bevel) : grid,mat(color))
  if (!bevel) mesh.scale.set(w,h,d)
  mesh.position.set(x,y,z)
  mesh.castShadow = mesh.receiveShadow = true
  parent.add(mesh)
  return mesh
}

function cylinder(parent:T.Object3D,color:Color,x:number,y:number,z:number,d:number,h:number) {
  const mesh = new T.Mesh(drum,mat(color))
  mesh.position.set(x,y,z)
  mesh.scale.set(d,h,d)
  mesh.castShadow = mesh.receiveShadow = true
  parent.add(mesh)
  return mesh
}

// Bake fixed details into one draw per material without merging moving joints.
function bake(root:T.Group) {
  root.updateWorldMatrix(true,true)
  const inv = root.matrixWorld.clone().invert()
  const batches = new Map<T.Material,T.BufferGeometry[]>()
  root.traverse(o=>{
    if (!(o instanceof T.Mesh)) return
    const geo = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone()
    geo.applyMatrix4(new T.Matrix4().multiplyMatrices(inv,o.matrixWorld))
    if (!batches.has(o.material)) batches.set(o.material,[])
    batches.get(o.material)!.push(geo)
  })
  root.clear()
  for (const [material, geometries] of batches) {
    const mesh = new T.Mesh(mergeGeometries(geometries),material)
    mesh.castShadow = mesh.receiveShadow = true
    root.add(mesh)
    geometries.forEach(g=>g.dispose())
  }
  return root
}

function sign(text:string) {
  const canvas = document.createElement('canvas')
  canvas.width=512
  canvas.height=96
  const c=canvas.getContext('2d')!
  c.fillStyle='#152437'
  c.fillRect(0,0,512,96)
  c.fillStyle='#f6faff'
  c.font='bold 64px Segoe UI, sans-serif'
  c.textAlign='center'
  c.fillText(text,256,72)
  const map=new T.CanvasTexture(canvas)
  map.colorSpace=T.SRGBColorSpace
  map.anisotropy=4
  return new T.MeshBasicMaterial({map})
}

function lanes(floor:T.Scene,s:Snapshot) {
  const resolution=144
  const canvas=document.createElement('canvas')
  canvas.width=canvas.height=resolution*14
  const c=canvas.getContext('2d')!
  c.scale(resolution,resolution)
  c.translate(1,3.5)
  c.fillStyle='#a1b3c3'
  c.fillRect(-1,-3.5,14,14)
  for(let x=-1;x<13;x++) for(let z=-3.5;z<10;z++){
    c.fillStyle='#bbc9d5'
    c.fillRect(x+.008,z+.008,.984,.984)
    c.fillStyle='#71859b'
    c.fillRect(x+.08,z+.08,.035,.035)
  }
  const paths=traffic(s.map).exits
  for (const [line,w] of [['#748a9e',1.53],['#ecf5fe',1.42],['#465669',1.31]] as const) {
    c.beginPath()
    for (const [a,next] of paths) for (const b of next) {
      c.moveTo(...a)
      c.lineTo(...b)
    }
    c.lineCap='round'
    c.strokeStyle=line
    c.lineWidth=w
    c.stroke()
  }
  for (const [[x,z],next] of paths) for (const [u,v] of next) {
    c.save()
    c.translate(x,z)
    c.rotate(Math.atan2(v-z,u-x))
    c.fillStyle='#aabaca'
    if ((x+z)%3===0) {
      c.beginPath()
      c.moveTo(.2,-.18)
      c.lineTo(.64,0)
      c.lineTo(.2,.18)
      c.lineTo(.3,0)
      c.fill()
    } else c.fillRect(.26,-.024,.4,.048)
    c.restore()
  }
  for(const z of [0,4,8]) for(const x of [1,7,11]) {
    c.fillStyle='#c4d1dc'
    for(let i=-2;i<=2;i++)c.fillRect(x-.18,z+i*.22-.05,.36,.1)
  }
  const map=new T.CanvasTexture(canvas)
  map.colorSpace=T.SRGBColorSpace
  map.anisotropy=8
  const mesh=new T.Mesh(new T.PlaneGeometry(14,14),new T.MeshStandardMaterial({map}))
  mesh.rotation.x=-Math.PI/2
  mesh.position.set(6,0,3.5)
  mesh.receiveShadow=true
  floor.add(mesh)
}

export function crate(part:Part) {
  const o=new T.Group()
  const [w,h,d]=boxSize
  const color=parts[part]
  block(o,color,0,-.004,0,w-.022,h-.022,d-.02,.023)
  block(o,color,0,h/2-.024,0,w,.04,d,.008)
  block(o,0x293340,0,h/2-.053,0,w-.015,.01,d-.015)
  for(const side of [-1,1]){
    block(o,rubber,0,.017,side*(d/2-.006),.136,.037,.016)
    block(o,rubber,side*(w/2-.006),.017,0,.014,.037,.129)
    block(o,0xf5f1de,.17*side,-.025,side*d/2,.083,.057,.005)
  }
  block(o,color,0,h/2-.003,0,.46,.006,.43)
  return bake(o)
}

export function skid() {
  const o=new T.Group()
  block(o,gunmetal,0,palletThickness/2-.015,0,.7,.03,.66)
  for(const dx of [-.29,0,.29])block(o,steel,dx,-.014,0,.09,.048,.65)
  return bake(o)
}

function rack(root:T.Group,x:number) {
  const rack=group(root,x,0,-2.04)
  for (const z of [-.53,.53])for(const dx of [-1.54,1.54])
    block(rack,orange,dx,.9,z,.075,1.83,.075)
  for (const y of [.08,.88,1.71]) {
    block(rack,gunmetal,0,y,0,3.22,.115,1.22)
    block(rack,yellow,0,y,.624,3.18,.04,.025)
  }
  for(let i=0;i<4;i++) {
    const u=(i-1.5)*.75
    const color=[parts.blue,parts.gold,parts.red,parts.blue][i]
    for (let j=0;j<3;j++)block(rack,color,u,.26+j*.218,.12,.66,.201,.72)
    block(rack,steel,u,1.23,.03,.65,.56,.94)
    block(rack,gunmetal,u,1.241,.03,.085,.56,.96)
  }
}

function warehouse(root:T.Group) {
  const house=group(root,6,0,-2.12)
  block(house,steel,0,.94,0,4.72,1.88,2.04,.07)
  block(house,gunmetal,0,.16,0,4.83,.32,2.13)
  for (let i=-12;i<=12;i++)block(house,enamel,i*.185,.91,1.025,.052,1.65,.04)
  for (const dx of [-1.52,0,1.52]) {
    block(house,rubber,dx,.77,1.065,1.29,1.52,.08)
    for(let i=0;i<(dx ? 10 : 2);i++)
      block(house,steel,dx,1.34-i*.134,1.12,1.12,.12,.05)
    block(house,white,dx,1.49,1.15,.83,.05,.06)
    for(const side of [-1,1]){
      cylinder(house,yellow,dx+side*.63,.23,1.25,.096,.46)
      cylinder(house,rubber,dx+side*.63,.31,1.25,.098,.1)
    }
  }
  for (const side of [-1,1])for(let j=-3;j<=3;j++)
    block(house,0x396381,side*2.37,1.14,j*.262,.02,.56,.208)
  block(house,enamel,0,1.92,0,4.94,.18,2.27,.038)
  block(house,gunmetal,0,2.23,1.16,3.22,.62,.12)
  block(house,sign('WAREHOUSE'),0,2.23,1.226,3.15,.58,.01)
  for(const dx of [-1.8,-.87]) {
    block(house,steel,dx,2.13,-.3,.82,.24,.85)
    cylinder(house,rubber,dx,2.26,-.3,.65,.06)
    for(let i=0;i<4;i++)block(house,steel,dx,2.297,-.3,.55,.02,.043).rotation.y=i*Math.PI/4
    cylinder(house,enamel,dx,2.323,-.3,.15,.05)
  }
  for(let i=0;i<5;i++)block(house,0x446481,.07+i*.433,2.044,-.14,.38,.07,1.29)
}

export function workshop(parent:T.Scene,s:Snapshot) {
  const root=group(parent)
  block(root,gunmetal,6,-.31,3.5,14.09,.6,14.09,.13)
  block(root,steel,6,-.08,3.5,14.14,.13,14.14,.05)
  for(let i=0;i<13;i++)for(const side of [-1,1]){
    block(root,rubber,i,-.35,3.5+7.05*side,.76,.21,.026)
    block(root,rubber,6+7.05*side,-.35,i-2.5,.026,.21,.76)
    if (i%3===1) {
      block(root,cyan,i,-.35,3.5+7.07*side,.57,.054,.021)
      block(root,cyan,6+7.07*side,-.35,i-2.5,.024,.054,.57)
    }
  }
  rack(root,1.31)
  warehouse(root)
  rack(root,10.69)
  for(const z of [2,6]){
    for(const x of [3,9]) {
      block(root,0x8498a9,x,.04,z,4.42,.08,2.43,.04)
      for(const dx of [-2.09,2.09])for(let j=0;j<9;j++)
        block(root,j%2 ? rubber : yellow,x+dx,.09,z-1+j*.25,.15,.024,.245)
    }
    block(root,gunmetal,7.58,.24,z,1.21,.38,1.92,.048)
    for(let j=0;j<10;j++) cylinder(root,steel,7.58,.46,z-.8+j*.178,.137,1.11).rotation.z=Math.PI/2
    block(root,steel,7.58,.58,z+.28,.82,.14,.64,.04)
    block(root,rubber,7.58,.645,z+.28,.57,.025,.43)
  }
  for (const c of s.cells) {
    const x=stationX(c), z=c.at[1]+2
    block(root,0xd5e1ea,x,.146,z,1.81,.13,2.32,.055)
    for(const slot of [0,1]){
      const [u,y,v]=slotPosition(c,slot)
      block(root,gunmetal,u,y-.03,v,.76,.06,.75)
    }
    block(root,steel,x+.5,.64,z+.48,.46,.94,.7,.03)
    for(let i=0;i<4;i++) block(root,gunmetal,x+.5,.86-.065*i,z+.841,.33,.035,.02)
    block(root,rubber,x+.5,1.23,z+.46,.065,.31,.065)
  }
  for(const [x,z] of s.map.docks){
    block(root,gunmetal,x,.12,z+1.37,2.17,.24,1.35,.09)
    block(root,cyan,x,.25,z+1.37,1.98,.028,1.19)
    block(root,rubber,x,.27,z+1.37,1.83,.028,1.05)
    for(const dx of [-.83,.83]){
      block(root,steel,x+dx,.46,z+1.37,.27,.41,1.14,.052)
      block(root,cyan,x+dx,.665,z+1.37,.09,.028,.92)
    }
    const bolt = new T.Shape()
    bolt.moveTo(-.03,.43);bolt.lineTo(.27,.43);bolt.lineTo(.04,.05)
    bolt.lineTo(.3,.05);bolt.lineTo(-.22,-.42);bolt.lineTo(-.05,-.055)
    bolt.lineTo(-.32,-.055)
    const mesh = new T.Mesh(new T.ShapeGeometry(bolt),cyan)
    mesh.rotation.x=-Math.PI/2
    mesh.position.set(x,.291,z+1.37)
    root.add(mesh)
  }
  for(const [start,end] of [[-.8,.56],[3.51,8.49],[11.44,12.79]]){
    const count=Math.ceil(end-start)
    for(let j=0;j<=count;j++){
      const x=start+j*(end-start)/count
      block(root,gunmetal,x,.06,10.16,.16,.12,.17)
      block(root,yellow,x,.26,10.16,.061,.5,.06)
    }
    for(const y of [.24,.49])block(root,yellow,(start+end)/2,y,10.16,end-start+.061,.052,.06)
  }
  bake(root)
  lanes(parent,s)
  const crane=group(parent,s.map.warehouse[0],0,s.map.warehouse[1]-.36)
  crane.scale.set(1.04,1.34,1)
  const head=gantry(crane)
  const shaft=block(crane,steel,0,1.1,0,.071,1,.07)
  return (loading:number)=>{
    head.position.y=1.15-.146*Math.sin(loading*Math.PI)
    shaft.scale.y=1.25-head.position.y
    shaft.position.y=1.25-shaft.scale.y/2
  }
}

export function truck(id:number) {
  const m=robot(id,false)
  m.group.scale.set(1.42,1.34375,1.42)
  m.deck.position.y=dims.deckY
  m.column.position.y=.23
  m.column.scale.y=.124
  block(m.body,yellow,0,.152,0,.658,.157,.616,.048)
  for (const side of [-1,1]) {
    block(m.body,rubber,0,.16,side*.31,.33,.075,.014)
    for(const dx of [-.093,.093])block(m.body,cyan,dx,.16,.32*side,.075,.029,.019)
    block(m.body,rubber,side*.33,.16,0,.023,.078,.34)
    block(m.body,white,side*.345,.16,0,.016,.029,.24)
  }
  for(const x of [-.16,0,.16])block(m.deck,gunmetal,x,.022,0,.104,.006,.468)
  m.led.position.set(-.289,.245,.18)
  return m
}

export function machine(parent:T.Scene,cell:Cell) {
  const x=stationX(cell),z=cell.at[1]+2
  const root=group(parent,x-.27,.22,z+.47)
  cylinder(root,gunmetal,0,.11,0,.76,.22)
  cylinder(root,orange,0,.283,0,.586,.145)
  const shoulder=group(root,0,.46,0)
  const elbow=group(shoulder,0,.88,0)
  const tool=group(elbow,.99,0,0)
  for(const [joint,rad] of [[shoulder,.37],[elbow,.33],[tool,.231]] as const){
    cylinder(joint,orange,0,0,0,rad,.33).rotation.x=Math.PI/2
    cylinder(joint,rubber,0,0,0,rad*.72,.35).rotation.x=Math.PI/2
    cylinder(joint,steel,0,0,0,rad*.4,.37).rotation.x=Math.PI/2
  }
  block(shoulder,orange,0,.417,0,.262,.852,.243,.054)
  block(shoulder,gunmetal,.147,.41,0,.069,.69,.104)
  block(elbow,orange,.506,0,0,.94,.196,.221,.046)
  block(tool,rubber,0,-.16,0,.108,.28,.104)
  block(tool,gunmetal,0,-.3,0,.34,.087,.102)
  for(const dx of [-.14,.14])block(tool,rubber,dx,-.39,0,.047,.176,.091)
  const signal=new T.MeshBasicMaterial()
  cylinder(parent,signal,x+.5,1.43,z+.46,.148,.22)
  block(parent,rubber,x+.5,.46,z+.841,.389,.105,.02)
  const gauge=block(parent,signal,x+.5,.46,z+.855,.36,.057,.018)
  return (c:Cell,phase:number,rush:boolean)=>{
    const reach=c.stock ? Math.sin(Math.PI*phase)**2 : .8
    root.rotation.y=.64+reach*.59
    shoulder.rotation.z=.42-reach*.36
    elbow.rotation.z=-shoulder.rotation.z+.28-reach*.65
    tool.rotation.z=-elbow.rotation.z-shoulder.rotation.z
    signal.color.setHex(!c.stock ? 0xff342e : rush ? 0xffb72e : 0x2aff99)
    gauge.scale.x=.36*phase
    gauge.position.x=x+.32+gauge.scale.x/2
  }
}
