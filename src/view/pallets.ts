import { Body, Box, Vec3, World } from 'cannon-es'
import { pallet, tick, transferSeconds, type Cell, type Robot, type Snapshot, type Tile } from '../shared/contracts.ts'

export type Position = readonly [number,number,number]
export const boxSize = [.59, .19, .56] as const
export const truckDeck = .43
export const palletThickness = .075

export function robotPosition(r: Robot, elapsed: number): Tile {
  // The factory has already deducted the first tick of travel when we see a
  // new destination. Interpolate that interval too, including the final tick.
  const travel = Math.ceil(1 / (r.loaded ? .75 : 1) / tick) * tick
  const remaining = Math.max(0, (Math.ceil(r.travelRemaining / tick) + 1) * tick - elapsed) / travel
  return [
    r.at[0] + (r.from[0]-r.at[0])*remaining,
    r.at[1] + (r.from[1]-r.at[1])*remaining
  ]
}

export function stationX(cell: Cell) {
  return cell.at[0] === 5 ? 4.26 : cell.at[0]
}

export function slotPosition(cell: Cell, slot: number): Position {
  return [stationX(cell)+(slot ? -.4 : .4), .25, cell.at[1]+1.18]
}

const ease = (t: number, from: number, to: number) => {
  const k = Math.min(1, Math.max(0, (t-from)/(to-from)))
  return k*k*(3-2*k)
}

// Lift clear, then move along one axis at a time so a pallet never sweeps
// diagonally through the neighbouring slot. Deliveries shift sideways over
// the lane first and then reach in; pickups reach out first and then shift.
export function lift(a: Position,b: Position,t: number, sidewaysFirst = true): Position {
  const first = ease(t,.18,.5), second = ease(t,.5,.82)
  const fx = sidewaysFirst ? first : second, fz = sidewaysFirst ? second : first
  return [a[0]+(b[0]-a[0])*fx, a[1]+(b[1]-a[1])*t+.23*Math.sin(Math.PI*t), a[2]+(b[2]-a[2])*fz]
}

const dt = 1/90

// Each guided pallet has a moving kinematic base. Package bands hold the
// boxes upright and limit lateral slip. Gravity and contacts carry their weight.
export class Load {
  part: Cell['part']
  cell: Cell['id']
  truck: number | null
  slot: number
  base: Body
  crates: Body[] = []
  target: Position
  world: World
  constructor(cell: Cell, slot: number, point: Position, count: number, truck: number | null = null) {
    this.cell = cell.id
    this.part = cell.part
    this.slot = slot
    this.truck = truck
    this.target = point
    const [x,y,z] = point
    this.world = new World({ gravity:new Vec3(0,-9.81,0), allowSleep:true })
    this.world.defaultContactMaterial.restitution = .035
    this.base = new Body({ type:Body.KINEMATIC, shape:new Box(new Vec3(.35,palletThickness/2,.33)),
      position:new Vec3(x,y+palletThickness/2,z) })
    // A sleeping kinematic body ignores its velocity, so the boxes would
    // slide off a pallet that stopped following its robot.
    this.base.allowSleep = false
    this.world.addBody(this.base)
    for (let i=0;i<count;i++) {
      const height = y+palletThickness+(i+.5)*boxSize[1]
      const box = new Body({ mass:2, shape:new Box(new Vec3(boxSize[0]/2,boxSize[1]/2,boxSize[2]/2)), fixedRotation:true,
        position:new Vec3(x,height+(truck===null ? 0 : .025*(i+1)),z) })
      this.world.addBody(box)
      if (truck===null) box.sleep()
      this.crates.push(box)
    }
  }

  consume() {
    const box = this.crates.pop()
    if (box) this.world.removeBody(box)
  }

  advance(to: Position, steps: number) {
    if (!steps) return
    const [x,y,z] = to
    const v = this.base.velocity, p = this.base.position
    const seconds = steps*dt
    if (this.crates.every(b=>b.sleepState===Body.SLEEPING) &&
        to.every((coordinate,i)=>coordinate===this.target[i])) return
    v.set((x-p.x)/seconds,(y+palletThickness/2-p.y)/seconds,(z-p.z)/seconds)
    const moving = v.lengthSquared()>.000001
    for (let i=0;i<steps;i++) {
      for (const box of this.crates) {
        if (moving) box.wakeUp()
        box.velocity.x = v.x + 14*(p.x-box.position.x)
        box.velocity.z = v.z + 14*(p.z-box.position.z)
      }
      this.world.step(dt)
    }
    this.target = to
  }
}

// Keep the same bodies from warehouse to robot to cell. A partial pallet
// stays in its own slot and is always consumed before the next inbound one.
export class Pallets {
  loads: Load[] = []
  private map?: Snapshot['map']
  private clock = 0

  update(s: Snapshot, elapsed: number) {
    const now = Math.round((s.time+elapsed)/dt)
    if (this.map !== s.map || now < this.clock) {
      this.map = s.map
      this.clock = now
      this.loads = []
    }
    const steps = now-this.clock
    this.clock = now
    const [hx,hz] = s.map.warehouse
    const platform: Position = [hx,.3,hz-.98]
    for (const c of s.cells) {
      const truck = s.robots.find(r=>r.job===c.id && (r.busy || r.loaded))
      const atCell = this.loads.filter(l=>l.cell===c.id && l.truck===null)
      let incoming = this.loads.find(l=>l.cell===c.id && l.truck!==null)
      if (incoming && !truck) {
        incoming.truck = null
        atCell.push(incoming)
        incoming = undefined
      }
      let total = atCell.reduce((n,l)=>n+l.crates.length,0)
      while (total>c.stock) {
        const first = atCell.find(l=>l.crates.length)!
        first.consume()
        total--
      }
      this.loads = this.loads.filter(l=>l.crates.length)
      const emptySlot = () => this.loads.some(l=>l.cell===c.id && l.truck===null && !l.slot) ? 1 : 0
      while (total<c.stock) {
        const slot = emptySlot()
        const count = Math.min(pallet,c.stock-total)
        this.loads.push(new Load(c,slot,slotPosition(c,slot),count))
        total += count
      }
      if (truck) {
        const [x,z] = robotPosition(truck,elapsed)
        const deck: Position = [x,truckDeck,z]
        if (!incoming) {
          incoming = new Load(c,emptySlot(),truck.loaded ? deck : platform,pallet,truck.id)
          this.loads.push(incoming)
        }
        const f = 1-Math.max(0,truck.busyFor-elapsed)/transferSeconds
        const to = truck.busy==='pickup' ? lift(platform,deck,f,false) :
          truck.busy==='deliver' ? lift(deck,slotPosition(c,incoming.slot),f) : deck
        incoming.advance(to,steps)
      }
      for (const load of atCell) {
        if (load.crates.length) load.advance(slotPosition(c,load.slot),steps)
      }
    }
  }
}
