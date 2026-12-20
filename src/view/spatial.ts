import * as T from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { cycleSeconds, type Snapshot, type CellId } from '../shared/contracts.ts'
import { sameTile, traffic } from '../robots/lanes.ts'
import { Pallets, robotPosition, stationX, type Load } from './pallets.ts'
import { block, crate, group, machine, skid, truck, workshop } from './workshop.ts'
import type { Selection } from './scene.ts'

export function spatial(canvas:HTMLCanvasElement,select:(id:Selection)=>void) {
  const stage=new T.Scene()
  const renderer=new T.WebGLRenderer({canvas,antialias:true,alpha:true})
  renderer.setPixelRatio(Math.min(devicePixelRatio,1.75))
  renderer.shadowMap.enabled=true
  renderer.shadowMap.type=T.PCFSoftShadowMap
  const sun=new T.DirectionalLight(0xfff4df,2.14)
  sun.position.set(2,16,10)
  sun.target.position.set(6,0,3)
  sun.castShadow=true
  Object.assign(sun.shadow.camera,{left:-11,right:11,top:11,bottom:-11,near:.1,far:40})
  sun.shadow.mapSize.set(1536,1536)
  sun.shadow.bias=-.00028
  sun.shadow.normalBias=.018
  const rim=new T.DirectionalLight(0x9fcdff,1.25)
  rim.position.set(5,4,-6)
  stage.add(sun,sun.target,rim,new T.HemisphereLight(0xe8f4ff,0x9cbce8,1.74))
  const cam=new T.OrthographicCamera(-10,10,8,-8,.1,120)
  const home=new T.Vector3(6,.42,3.5)
  cam.position.copy(home).add(new T.Vector3(12,15,17))
  const controls=new OrbitControls(cam,canvas)
  controls.target.copy(home)
  controls.minZoom=.7
  controls.maxZoom=4
  controls.minPolarAngle=.12
  controls.maxPolarAngle=1.42
  controls.update()
  controls.saveState()
  const tags=new Map<Selection,{node:HTMLButtonElement,at:T.Vector3}>()
  const picks:{mesh:T.Object3D,key:Selection}[]=[]
  const fleet=new Map<number,{vehicle:ReturnType<typeof truck>,fork:T.Group}>()
  let gantry:ReturnType<typeof workshop>
  const arms=new Map<CellId,ReturnType<typeof machine>>()
  const cargo=new Pallets()
  const models={red:crate('red'),blue:crate('blue'),gold:crate('gold')}
  const base=skid()
  const loads=new Map<Load,{base:T.Group,boxes:T.Group[]}>()
  const routeLine=new T.Line(new T.BufferGeometry(),new T.LineDashedMaterial({color:0xffc042,dashSize:.24,gapSize:.13}))
  routeLine.frustumCulled=false
  const halo=new T.Mesh(new T.RingGeometry(.72,.785,56),new T.MeshBasicMaterial({color:0xffb33f}))
  halo.rotation.x=-Math.PI/2
  stage.add(routeLine,halo)
  const zoom=document.querySelector<HTMLButtonElement>('#zoom')!
  const plus=document.querySelector<HTMLButtonElement>('#zoom-in')!
  const minus=document.querySelector<HTMLButtonElement>('#zoom-out')!
  let ready=false, w=0,h=0, previousPath=''

  function label(key:CellId|number) {
    const node=document.createElement('button')
    node.className='marker '+(typeof key==='number'?'vehicle':'station')
    node.textContent=typeof key==='number' ? 'R'+key : key
    node.setAttribute('aria-label',typeof key==='number'?'Select robot '+key:'Select cell '+key)
    node.onclick=()=>select(key)
    canvas.after(node)
    tags.set(key,{node,at:new T.Vector3()})
    return node
  }

  function mount(s:Snapshot) {
    gantry=workshop(stage,s)
    for(const cell of s.cells) {
      arms.set(cell.id,machine(stage,cell))
      const x=stationX(cell),z=cell.at[1]+2
      label(cell.id)
      tags.get(cell.id)!.at.set(x-.62,1.63,z+.54)
      const hit=new T.Mesh(new T.BoxGeometry(1.93,1.7,2.3),new T.MeshBasicMaterial({visible:false}))
      hit.position.set(x,.85,z)
      stage.add(hit)
      picks.push({mesh:hit,key:cell.id})
    }
    for(const r of s.robots) {
      const vehicle=truck(r.id),fork=group(stage)
      stage.add(vehicle.group)
      for(const dx of [-.18,.18]) block(fork,0x526577,dx,0,0,.086,.043,.84)
      fleet.set(r.id,{vehicle,fork})
      picks.push({mesh:vehicle.group,key:r.id})
      label(r.id)
    }
    ready=true
  }

  const ndc=new T.Vector3()
  function paint() {
    if(!ready || !w || !h) return
    renderer.render(stage,cam)
    for (const {node,at} of tags.values()) {
      ndc.copy(at).project(cam)
      node.style.left=((1+ndc.x)*w/2)+'px'
      node.style.top=((1-ndc.y)*h/2)+'px'
      node.hidden=Math.abs(ndc.x)>1 || Math.abs(ndc.y)>1
    }
    const percent=Math.round(cam.zoom*100)
    zoom.textContent=percent+'%'
    plus.disabled=percent>=400
    minus.disabled=percent<=70
    canvas.parentElement!.classList.toggle('zoomed',percent>100)
  }

  function resize() {
    w=canvas.clientWidth
    h=canvas.clientHeight
    if(!w || !h) return
    const span=Math.max(w*13.84/Math.max(110,h-(w<=680?95:62)),20.55)
    cam.left=-span/2
    cam.right=span/2
    cam.top=span*h/w/2
    cam.bottom=-cam.top
    cam.updateProjectionMatrix()
    renderer.setSize(w,h,false)
    paint()
  }
  controls.addEventListener('change',paint)
  function setZoom(delta:number) {
    cam.zoom=T.MathUtils.clamp(cam.zoom+delta,controls.minZoom,controls.maxZoom)
    cam.updateProjectionMatrix()
    paint()
  }
  plus.onclick=()=>setZoom(.25)
  minus.onclick=()=>setZoom(-.25)
  zoom.onclick=()=>{controls.reset();paint()}
  new ResizeObserver(resize).observe(canvas)
  resize()
  const ray=new T.Raycaster()
  let start=new T.Vector2()
  canvas.addEventListener('pointerdown',e=>{start.set(e.clientX,e.clientY)})
  canvas.addEventListener('pointerup',e=>{
    if(Math.hypot(e.clientX-start.x,e.clientY-start.y)>4) return
    const rect=canvas.getBoundingClientRect()
    ray.setFromCamera(new T.Vector2(2*(e.clientX-rect.left)/w-1,1-2*(e.clientY-rect.top)/h),cam)
    let distance=Infinity, chosen:Selection=null
    for(const {mesh,key} of picks) {
      const hit=ray.intersectObject(mesh,true)[0]
      if(hit && hit.distance<distance) { chosen=key;distance=hit.distance }
    }
    select(chosen)
  })

  return (s:Snapshot, selected:Selection, elapsed:number)=>{
    if(!ready) mount(s)
    cargo.update(s,elapsed)
    for(const [load,model] of loads)if(!cargo.loads.includes(load)){
      stage.remove(model.base,...model.boxes)
      loads.delete(load)
    }
    for(const load of cargo.loads){
      if(!loads.has(load)){
        const model={base:base.clone(),boxes:load.crates.map(()=>models[load.part].clone())}
        loads.set(load,model)
        stage.add(model.base,...model.boxes)
      }
      const model=loads.get(load)!
      model.base.position.copy(load.base.position)
      while(model.boxes.length>load.crates.length) stage.remove(model.boxes.pop()!)
      load.crates.forEach((box,i)=>{
        model.boxes[i].position.copy(box.position)
        model.boxes[i].quaternion.copy(box.quaternion)
      })
    }
    halo.visible=false
    routeLine.visible=false
    for(const cell of s.cells) {
      const rush=cell.id==='F' && s.time<s.rushUntil
      arms.get(cell.id)!(cell,cell.progress+elapsed/cycleSeconds(s,cell),rush)
      const tag=tags.get(cell.id)!
      tag.node.classList.toggle('empty',!cell.stock)
      tag.node.classList.toggle('urgent',rush)
      tag.node.classList.toggle('selected',selected===cell.id)
      if (selected===cell.id){
        halo.visible=true
        halo.scale.setScalar(1.42)
        halo.position.set(stationX(cell),.23,cell.at[1]+2)
      }
    }
    const loading=s.robots.find(r=>r.busy==='pickup')
    gantry(loading ? loading.busyFor-elapsed : 0)
    for(const r of s.robots) {
      const {vehicle,fork}=fleet.get(r.id)!
      const [x,z]=robotPosition(r,elapsed)
      vehicle.group.position.set(x,0,z)
      if(!sameTile(r.from,r.at)) vehicle.body.rotation.y=Math.atan2(r.from[1]-r.at[1],r.at[0]-r.from[0])
      if(!s.time) vehicle.body.rotation.y=0
      vehicle.gate.visible = !r.busy
      const led = vehicle.led.material as T.MeshStandardMaterial
      led.color.setHex(r.battery<20 ? 0xff3d27 : r.dock!==null ? 0x40dcff : 0x54ffac)
      led.emissive.copy(led.color)
      const load=cargo.loads.find(l=>l.truck===r.id)
      fork.visible=!!r.busy
      if (r.busy && load) {
        const [px,py,pz]=load.target
        fork.position.set((px+x)/2,py+.02,(pz+z)/2)
        fork.rotation.y=Math.atan2(px-x,pz-z)
        fork.scale.z=1+Math.hypot(px-x,pz-z)/.84
      }
      const tag=tags.get(r.id)!
      tag.at.set(x,r.loaded && !r.busy ? 1.62 : .82,z)
      tag.node.classList.toggle('selected',selected===r.id)
      tag.node.classList.toggle('charging',r.dock!==null && !r.travelRemaining && sameTile(r.at,s.map.docks[r.dock]))
      if (selected===r.id) {
        halo.visible=true
        halo.scale.setScalar(1)
        halo.position.set(x,.018,z)
        const target=r.dock!==null?s.map.docks[r.dock]:r.job ? (r.loaded?s.cells.find(c=>c.id===r.job)?.at:s.map.warehouse):undefined
        if (target) {
          const key=r.at+'>'+target
          if (key!==previousPath) {
            const path=traffic(s.map).route(r.at,target)??[]
            routeLine.geometry.dispose()
            routeLine.geometry=new T.BufferGeometry().setFromPoints([r.at,...path].map(([px,pz])=>new T.Vector3(px,.032,pz)))
            routeLine.computeLineDistances()
            previousPath=key
          }
          routeLine.visible=true
        }
      }
    }
    paint()
  }
}
