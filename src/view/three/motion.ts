// Physics for the warehouse view. Every box is a free rigid body. Nothing is ever
// attached to a robot: decks and rollers move boxes by friction, and suction grippers
// pull on them with a limited force. So boxes slip, tip and fall when the physics says so.
// Motion is also the sim's sensors: it reports where each box really is.
import RAPIER from '@dimforge/rapier3d-compat'
import { floorSpeed, inYard, kinds, liftSpeed, loadedFactor, railSpeed, sameTile, tick, type Box, type FloorRobot, type Kind, type Machine, type Rack,
  type RackId, type RackRobot, type Sensors, type Slot, type Support, type Tile, type WarehouseMap, type WarehouseSnapshot } from '../../shared/warehouse.ts'

await RAPIER.init()

export type Point = [number, number, number]
export const size = {
  box: 0.34, boxHeight: 0.28, robot: 0.44, deck: 0.3, laneOffset: 0.25,
  /** Low rails along the sides of a deck. The ends are open, for the rollers. */
  rail: 0.025,
  shelf: 0.15, pitch: 0.85,
  /** How far a gripper raises a box to pass over the one in front. */
  hop: 0.36,
  pileFloor: 0.05, truckBed: 0.7
}
const half = size.boxHeight / 2, wide = size.box / 2
/** Physics runs at a fixed rate, so a shift plays out the same at any frame rate. */
export const dt = 1 / 60
const rollerSpeed = 0.6
export const shelfHeight = (level: number) => size.shelf + level * size.pitch

const ease = (t: number, from: number, to: number) => {
  const k = Math.min(1, Math.max(0, (t - from) / (to - from)))
  return k * k * (3 - 2 * k)
}
const mix = (a: number, b: number, k: number) => a + (b - a) * k
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

export const slotPoint = (rack: Rack, s: Slot): Point => [rack.columns[s.column], shelfHeight(s.level) + half, rack.rows[0] + s.row]

export interface RobotPose { x: number, z: number, yaw: number }
/** z of the mast along the rail, and where the gripper plate is. */
export interface LiftPose { z: number, grip: Point }
export interface BoxPose { id: number, kind: Kind, at: Point, q: [number, number, number, number] }

/** Drives have inertia: a machine's speed changes over this many steps, so loads feel about 2 m/s². */
const inertia = { floor: 20, rail: 30 }
/** Averages the last few targets. It never overshoots the path the sim planned. */
class Smooth {
  private past: number[][]
  private next = 0
  constructor(start: number[], steps: number) { this.past = Array.from({ length: steps }, () => start) }
  add(target: number[]) {
    this.past[this.next++ % this.past.length] = target
    return target.map((_, i) => this.past.reduce((sum, p) => sum + p[i], 0) / this.past.length)
  }
}

interface Move { from: Tile, at: Tile, start: Tile, end: Tile, yaw: number, yawTo: number }
/** The physical box. Two records may trade these when the boxes look the same. */
interface Thing { body: RAPIER.RigidBody, mass: number }
interface Rec { id: number, kind: Kind, thing: Thing }
interface Target { x: number, z: number, top: number }
/** What a gripper should do next. `pick` and `put` return null once there is nothing left to do. */
interface Order { pick: () => Rec | null, put: () => Target | null }

/** Travel progress. The sim has already spent a move's first tick when we first see it. */
function progress(remaining: number, seconds: number, elapsed: number) {
  const total = Math.ceil(seconds / tick - 1e-9) * tick
  return clamp(1 - (Math.ceil(remaining / tick - 1e-9) * tick + tick - elapsed) / total, 0, 1)
}

/** Small seeded generator: a new seed gives a different shift, the same seed repeats it. */
function random(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * A suction gripper. It moves at a limited speed and acceleration, and pulls a box with
 * damped spring forces. When the pull needed is more than the seal can take, it lets go.
 */
class Gripper {
  at: Point
  base: Point
  holding: Rec | null = null
  phase: 'idle' | 'over' | 'lower' | 'lift' | 'bring' | 'set' | 'up' | 'home' = 'idle'
  order: Order | null = null
  /** Grips that broke, for QA. */
  lost = 0
  private velocity: Point = [0, 0, 0]
  private last: Point
  private seal = 0
  private aim: Target | null = null
  private turn = 0
  private top: number
  private pull: number
  private rand: () => number
  constructor(base: Point, top: number, pull: number, rand: () => number) {
    this.base = base
    this.at = [...base]
    this.last = [...base]
    this.top = top
    this.pull = pull
    this.rand = rand
  }

  /** Head for a point without ever exceeding the arm's acceleration, also around corners. */
  private go(to: Point, near = 0.004) {
    const d = to.map((v, i) => v - this.at[i]), far = Math.hypot(...d)
    const speed = Math.min(this.top, Math.sqrt(1.6 * this.pull * far), far / dt)
    const change = d.map((v, i) => (far > 1e-6 ? v / far * speed : 0) - this.velocity[i])
    const size = Math.hypot(...change), k = size > 1e-9 ? Math.min(1, this.pull * dt / size) : 0
    this.velocity = this.velocity.map((v, i) => v + change[i] * k) as Point
    this.at = this.at.map((v, i) => v + this.velocity[i] * dt) as Point
    return Math.hypot(...to.map((v, i) => v - this.at[i])) < near && Math.hypot(...this.velocity) < 0.25
  }

  step() {
    const { base } = this, height = base[1]
    // How fast the machine under the arm is moving, so the arm can ride along with it.
    const ride = base.map((v, i) => (v - this.last[i]) / dt)
    this.last = [...base]
    switch (this.phase) {
      case 'idle':
        // Ride along, and close any small gap gently.
        this.velocity = ride.map((v, i) => v + (base[i] - this.at[i]) * 8) as Point
        this.at = this.at.map((v, i) => v + this.velocity[i] * dt) as Point
        if (this.holding) { if (this.order?.put()) this.phase = 'bring' }
        else if (this.order?.pick()) this.phase = 'over'
        break
      case 'over': {
        const box = this.order?.pick()
        if (!box) { this.phase = 'up'; break }
        const p = box.thing.body.translation()
        if (this.go([p.x, Math.max(height, p.y + wide + 0.06), p.z], 0.02)) this.phase = 'lower'
        break
      }
      case 'lower': {
        const box = this.order?.pick()
        if (!box) { this.phase = 'up'; break }
        const p = box.thing.body.translation()
        if (Math.hypot(p.x - this.at[0], p.z - this.at[2]) > 0.12) { this.phase = 'over'; break }
        if (this.go([p.x, p.y + reach(box.thing.body), p.z], 0.01)) { this.grab(box); this.phase = 'lift' }
        break
      }
      case 'lift':
        if (!this.holding) this.phase = 'up'
        else if (this.go([this.at[0], height, this.at[2]], 0.02)) this.phase = this.order?.put() ? 'bring' : 'home'
        break
      case 'bring': {
        this.aim ??= this.scatter(this.order?.put() ?? null)
        if (!this.holding || !this.aim) { this.phase = 'up'; break }
        if (this.go([this.aim.x, height, this.aim.z], 0.01)) this.phase = 'set'
        break
      }
      case 'set':
        if (!this.holding || !this.aim) { this.phase = 'up'; break }
        if (this.go([this.aim.x, this.aim.top + 2 * reach(this.holding.thing.body) + 0.008, this.aim.z])) { this.holding = null; this.phase = 'up' }
        break
      case 'up':
        this.aim = null
        if (this.go([this.at[0], Math.max(height, this.at[1]), this.at[2]], 0.02)) this.phase = 'home'
        break
      case 'home':
        if (this.go(base, 0.01)) this.phase = 'idle'
    }
    if (this.phase !== 'bring' && this.phase !== 'set') this.aim = null
    if (this.holding) this.tug(this.holding)
  }

  /** Nobody sets a box down perfectly. Now and then it lands well off centre. */
  private scatter(to: Target | null): Target | null {
    if (!to) return null
    const spread = this.rand() < 0.1 ? 0.07 : 0.02
    return { top: to.top, x: to.x + (this.rand() - 0.5) * spread, z: to.z + (this.rand() - 0.5) * spread }
  }

  private grab(box: Rec) {
    this.holding = box
    // Most seals are good for 10 kg or more. A few barely hold a heavy box.
    this.seal = this.rand() < 0.07 ? 26 + this.rand() * 22 : 110 + this.rand() * 70
    const q = box.thing.body.rotation()
    this.turn = Math.round(Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.y * q.y + q.x * q.x)) / (Math.PI / 2)) * Math.PI / 4
  }

  private tug(box: Rec) {
    const { body, mass } = box.thing
    const p = body.translation(), v = body.linvel(), w = body.angvel(), q = body.rotation()
    const goal: Point = [this.at[0], this.at[1] - reach(body), this.at[2]]
    const stiff = 1600, damp = 64
    const f = [p.x, p.y, p.z].map((a, i) => mass * (stiff * (goal[i] - a) - damp * ([v.x, v.y, v.z][i] - this.velocity[i]) + (i === 1 ? 9.81 : 0)))
    if (Math.hypot(...f) > this.seal) {
      this.holding = null
      this.lost++
      return
    }
    body.applyImpulse({ x: f[0] * dt, y: f[1] * dt, z: f[2] * dt }, true)
    // Turn the box level: rotation from q to a pure yaw of 2 * turn, as a small vector.
    const c = Math.cos(this.turn), s = Math.sin(this.turn)
    let ew = c * q.w + s * q.y, ex = -c * q.x - s * q.z, ey = s * q.w - c * q.y, ez = -c * q.z + s * q.x
    if (ew < 0) { ew = -ew; ex = -ex; ey = -ey; ez = -ez }
    const n = Math.hypot(ex, ey, ez), angle = 2 * Math.atan2(n, ew), k = n > 1e-6 ? Math.min(angle, 0.2) / n : 0
    const inertia = mass * (size.box ** 2 + size.boxHeight ** 2) / 12
    const t = [ex, ey, ez].map((e, i) => inertia * (stiff * e * k - damp * [w.x, w.y, w.z][i]) * dt)
    body.applyTorqueImpulse({ x: t[0], y: t[1], z: t[2] }, true)
  }
}

/** Height of a box's highest side above its centre, whichever way up it lies. */
function reach(body: RAPIER.RigidBody) {
  const { x, y, z, w } = body.rotation()
  return Math.abs(2 * (x * y + w * z)) * wide + Math.abs(1 - 2 * (x * x + z * z)) * half + Math.abs(2 * (y * z - w * x)) * wide
}

export class Motion implements Sensors {
  robots = new Map<number, RobotPose>()
  lifts = new Map<RackId, LiftPose>()
  boxes: BoxPose[] = []
  /** Grippers over the pile: one unloads the truck, one loads robots. */
  cranes: Record<'unload' | 'load', Point> = { unload: [3.9, 2.2, 20], load: [6, 1.6, 20.2] }
  /** The small arm on each red robot, used to pick boxes up off the floor. */
  arms = new Map<number, Point>()
  /** Truck offset along x; 0 when parked at the door, null when there is none. */
  truck: number | null = null
  private seed: number | null
  private rand = random(1)
  private map: WarehouseMap | null = null
  private s: WarehouseSnapshot | null = null
  private count = 0
  private moves = new Map<number, Move>()
  private recs = new Map<number, Rec>()
  private grippers = new Map<Machine, Gripper>()
  private world: RAPIER.World | null = null
  private decks = new Map<number, RAPIER.RigidBody>()
  private pads = new Map<RackId, RAPIER.RigidBody>()
  private belts: { body: RAPIER.RigidBody, at: Tile }[] = []
  private bed: RAPIER.Collider | null = null
  private spurs = new Set<string>()
  private leftAt = -Infinity
  /** Time of the last snapshot whose boxes were matched with bodies. */
  private synced = -1
  private drives = new Map<Machine, Smooth>()
  private places = new Map<number, Box['place']['at']>()

  /** Without a seed every shift is different. */
  constructor(seed: number | null = null) { this.seed = seed }

  /** Call at least once per tick. `elapsed` is simulated seconds since the snapshot's last step. */
  update(s: WarehouseSnapshot, elapsed: number) {
    const now = s.time + elapsed, goal = Math.floor(now / dt + 1e-6)
    if (this.map !== s.map || goal < this.count || goal - this.count > 2 / dt) this.build(s, Math.floor(s.time / dt + 1e-6))
    this.s = s
    this.park(s, now)
    if (this.synced !== s.time) { this.sync(s); this.synced = s.time }
    while (this.count < goal) {
      this.direct(s)
      this.step(s, this.count * dt - s.time)
      this.count++
    }
    this.boxes = [...this.recs.values()].map(({ id, kind, thing }) => {
      const p = thing.body.translation(), q = thing.body.rotation()
      return { id, kind, at: [p.x, p.y, p.z], q: [q.x, q.y, q.z, q.w] }
    })
    this.boxes.push(...this.arriving(s, now))
    this.cranes = { unload: this.grippers.get('unload')!.at, load: this.grippers.get('load')!.at }
    for (const r of s.floor) this.arms.set(r.id, this.grippers.get(r.id)!.at)
    for (const l of s.lifts) this.lifts.get(l.rack)!.grip = this.grippers.get(l.rack)!.at
  }

  dispose() { this.world?.free(); this.world = null }

  // ------------------------------------------------------------- sensors

  /** What a box is resting on, or which gripper holds it. Null while it is in the air. */
  on(id: number): Support | null {
    const rec = this.recs.get(id), map = this.map
    if (!rec || !map) return null
    for (const [by, g] of this.grippers) if (g.holding === rec) return { type: 'held', by }
    const p = rec.thing.body.translation(), v = rec.thing.body.linvel()
    const decked = Math.abs(p.y - size.deck - half) < 0.07
    if (decked) {
      for (const [robot, pose] of this.robots) {
        const dx = p.x - pose.x, dz = p.z - pose.z, c = Math.cos(pose.yaw), s = Math.sin(pose.yaw)
        const x = dx * c - dz * s, z = dx * s + dz * c
        if (Math.abs(x) < 0.25 && Math.abs(z) < 0.25) return { type: 'robot', id: robot, centred: Math.abs(x) < 0.09 && Math.abs(z) < 0.08 }
      }
      for (const r of map.racks) {
        const z = p.z - r.pad[1]
        if (Math.abs(p.x - r.pad[0]) < 0.25 && z > -0.45 && z < 0.75) return { type: 'pad', rack: r.id, centred: Math.abs(z) < 0.12 }
      }
      if (map.ship.services.some(([x, z]) => Math.abs(p.x - x) < 0.25 && p.z > z + 0.25)) return { type: 'ship' }
    }
    const { at, size: area } = map.pile.area
    if (p.x > at[0] - 0.5 && p.x < at[0] + area[0] - 0.5 && p.z > at[1] - 0.5 && p.z < at[1] + area[1] - 0.5 && Math.abs(v.y) < 0.2) return { type: 'pile' }
    if (this.truck === 0 && p.y > size.truckBed && p.x < 3 && p.z > map.delivery.area.at[1]) return { type: 'truck' }
    for (const r of map.racks) {
      const column = Math.abs(p.x - r.columns[0]) < 0.25 ? 0 : Math.abs(p.x - r.columns[1]) < 0.25 ? 1 : null
      const level = Math.round((p.y - size.shelf - half) / size.pitch), row = Math.round(p.z - r.rows[0])
      if (column === null || row < 0 || row > r.rows[1] - r.rows[0] || level < 0 || level >= r.levels) continue
      if (Math.abs(p.y - shelfHeight(level) - half) < 0.06 && Math.abs(p.z - r.rows[0] - row) < 0.25) return { type: 'slot', slot: { rack: r.id, column, row, level } }
    }
    return p.y > 0.3 && Math.hypot(v.x, v.y, v.z) > 0.4 ? null : { type: 'floor' }
  }

  where(id: number): Point | null {
    const p = this.recs.get(id)?.thing.body.translation()
    return p ? [p.x, p.y, p.z] : null
  }

  ready(machine: Machine) { return this.grippers.get(machine)?.phase === 'idle' }

  // ------------------------------------------------------------- building

  private build(s: WarehouseSnapshot, count: number) {
    this.map = s.map
    this.count = count
    for (const m of [this.moves, this.recs, this.decks, this.pads, this.robots, this.lifts, this.arms, this.grippers, this.drives, this.places]) m.clear()
    this.belts = []
    this.synced = -1
    this.leftAt = -Infinity
    this.rand = random(this.seed ?? Math.floor(Math.random() * 2 ** 32))
    this.world?.free()
    const w = this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })
    w.timestep = dt
    const { map } = s
    this.spurs = new Set([...map.racks.map(r => r.padService), map.pile.service, ...map.ship.services, ...map.ports, ...map.parking].map(String))
    const solid = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, body?: RAPIER.RigidBody) => {
      const at = body?.translation() ?? { x: 0, y: 0, z: 0 }
      return w.createCollider(RAPIER.ColliderDesc.cuboid((x1 - x0) / 2, (y1 - y0) / 2, (z1 - z0) / 2)
        .setTranslation((x0 + x1) / 2 - at.x, (y0 + y1) / 2 - at.y, (z0 + z1) / 2 - at.z).setFriction(1), body)
    }
    const roller = (x: number, y: number, z: number) => w.createRigidBody(RAPIER.RigidBodyDesc.kinematicVelocityBased().setTranslation(x, y, z))

    solid(-30, map.width + 30, -1, 0, -30, map.height + 30)
    const west = -0.85, east = map.width - 0.15, north = -0.85, south = map.height - 0.4
    solid(west, east, 0, 3, north - 0.5, north)
    solid(east, east + 0.5, 0, 3, north, south)
    solid(west - 0.5, west, 0, 3, north, map.delivery.area.at[1] - 0.1)
    solid(west, map.ship.services[0][0] - 0.45, 0, 3, south, south + 0.5)
    for (const r of map.racks) {
      const x = (r.columns[0] + r.columns[1]) / 2, z0 = r.rows[0] - 0.5, z1 = r.rows[1] + 0.5, top = shelfHeight(r.levels) - 0.04
      for (let level = 0; level < r.levels; level++) solid(x - 0.8, x + 0.8, level ? shelfHeight(level) - 0.04 : 0, shelfHeight(level), z0, z1)
      for (let z = z0; z <= z1 + 0.01; z++) for (const dx of [-0.78, 0, 0.78]) solid(x + dx - 0.025, x + dx + 0.025, 0, top, z - 0.025, z + 0.025)
      const [px, pz] = r.pad, pad = roller(px, size.deck, pz)
      solid(px - 0.24, px + 0.24, 0.02, size.deck, pz - 0.3, pz + 0.74, pad)
      for (const side of [-1, 1]) solid(px + side * 0.225 - 0.012, px + side * 0.225 + 0.012, size.deck, size.deck + 0.05, pz - 0.3, pz + 0.6, pad)
      this.pads.set(r.id, pad)
    }
    const { at, size: area } = map.pile.area
    solid(at[0] - 0.5, at[0] + area[0] - 0.5, 0, size.pileFloor, at[1] - 0.5, at[1] + area[1] - 0.5)
    for (const [x, z] of map.ship.services) {
      const belt = roller(x, size.deck, z)
      solid(x - 0.24, x + 0.24, 0.02, size.deck, z + 0.26, z + 4.2, belt)
      for (const side of [-1, 1]) solid(x + side * 0.235 - 0.012, x + side * 0.235 + 0.012, size.deck, size.deck + 0.05, z + 0.45, z + 4.2, belt)
      this.belts.push({ body: belt, at: [x, z] })
    }
    const [tx, tz] = map.delivery.area.at
    this.bed = solid(tx - 0.2, tx + 2.75, 0.4, size.truckBed, tz + 0.24, tz + 2.24)

    const w2 = size.robot / 2
    for (const r of s.floor) {
      const pose = this.pose(r, 0), body = roller(pose.x, 0, pose.z)
      w.createCollider(RAPIER.ColliderDesc.cuboid(w2, (size.deck - 0.05) / 2, w2).setTranslation(0, (size.deck + 0.05) / 2, 0).setFriction(1), body)
      for (const side of [-1, 1]) w.createCollider(RAPIER.ColliderDesc.cuboid(w2, size.rail / 2, 0.01).setTranslation(0, size.deck + size.rail / 2, side * (w2 - 0.01)).setFriction(0.5), body)
      this.robots.set(r.id, pose)
      this.drives.set(r.id, new Smooth([pose.x, pose.z, pose.yaw], inertia.floor))
      this.decks.set(r.id, body)
      this.grippers.set(r.id, new Gripper(this.armBase(pose), 1.2, 4, this.rand))
    }
    for (const l of s.lifts) {
      const base = this.liftBase(s, l, 0)
      this.lifts.set(l.rack, { z: base[2], grip: base })
      this.drives.set(l.rack, new Smooth(base, inertia.rail))
      this.grippers.set(l.rack, new Gripper(base, 2, 5, this.rand))
    }
    this.grippers.set('unload', new Gripper([3.9, 2.2, tz + 1], 2.6, 5, this.rand))
    this.grippers.set('load', new Gripper([map.pile.service[0], 1.6, map.pile.service[1] + 0.9], 2.6, 5, this.rand))
  }

  private spawn(id: number, kind: Kind, at: Point, asleep = false) {
    // Boxes differ: most grip the deck well, about one in ten is wrapped in slippery film.
    const mass = 2 + this.rand() * 2.5
    const friction = this.rand() < 0.1 ? 0.12 + this.rand() * 0.1 : 0.4 + this.rand() * 0.3
    const body = this.world!.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(...at).setAngularDamping(0.2))
    this.world!.createCollider(RAPIER.ColliderDesc.roundCuboid(wide - 0.008, half - 0.008, wide - 0.008, 0.008).setMass(mass)
      .setFriction(friction).setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min).setRestitution(0.1), body)
    if (asleep) body.sleep()
    this.recs.set(id, { id, kind, thing: { body, mass } })
  }

  /** Give every box a body the first time it appears, and take away boxes that have left. */
  private sync(s: WarehouseSnapshot) {
    const live = new Set<number>(), [, shipZ] = s.map.ship.services[0]
    const truckload = s.boxes.filter(b => b.place.at === 'truck')
    for (const b of s.boxes) {
      const rec = this.recs.get(b.id), p = b.place
      if (p.at === 'shipped') {
        if (rec && rec.thing.body.translation().z < shipZ + 3.4) live.add(b.id)
        continue
      }
      live.add(b.id)
      if (!rec) {
        const start = this.start(s, b, truckload)
        this.spawn(b.id, b.kind, start, p.at === 'slot')
      } else if (p.at === 'pile' && this.places.get(b.id) === 'dropped') {
        // Staff brought a box back that no robot could reach.
        if (this.on(b.id)?.type !== 'pile') {
          for (const g of this.grippers.values()) if (g.holding === rec) g.holding = null
          const to = this.column(b.kind)
          rec.thing.body.setTranslation({ x: to.x, y: to.top + half + 0.02, z: to.z }, true)
          rec.thing.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true)
          rec.thing.body.setLinvel({ x: 0, y: 0, z: 0 }, true)
          rec.thing.body.setAngvel({ x: 0, y: 0, z: 0 }, true)
        }
      }
    }
    for (const b of s.boxes) this.places.set(b.id, b.place.at)
    for (const [id, rec] of this.recs) if (!live.has(id)) {
      for (const g of this.grippers.values()) if (g.holding === rec) g.holding = null
      this.world!.removeRigidBody(rec.thing.body)
      this.recs.delete(id)
    }
  }

  private start(s: WarehouseSnapshot, b: Box, truckload: Box[]): Point {
    const p = b.place, rack = (id: RackId) => s.map.racks.find(r => r.id === id)!
    const deck = size.deck + half + 0.005
    if (p.at === 'slot') return slotPoint(rack(p.slot.rack), p.slot)
    if (p.at === 'truck') return this.truckPoint(truckload.indexOf(b), truckload.length)
    if (p.at === 'pad') return [rack(p.rack).pad[0], deck, rack(p.rack).pad[1]]
    if (p.at === 'floor') { const r = this.robots.get(p.robot)!; return [r.x, deck, r.z] }
    if (p.at === 'dropped') return [p.point[0], half + 0.01, p.point[1]]
    if (p.at === 'lift') { const g = this.grippers.get(p.rack)!.at; return [g[0], g[1] - half, g[2]] }
    const to = this.column(b.kind)
    return [to.x, to.top + half + 0.003, to.z]
  }

  // ------------------------------------------------------------- robots

  /** Robots keep right on lanes and stand centred on spurs. */
  private pose(r: FloorRobot, elapsed: number): RobotPose {
    let m = this.moves.get(r.id)
    const moving = !sameTile(r.from, r.at)
    if (!m || (moving && !(sameTile(m.from, r.from) && sameTile(m.at, r.at))) || (!moving && !sameTile(m.at, r.at))) {
      const h: Tile = [r.at[0] - r.from[0], r.at[1] - r.from[1]]
      const side = (t: Tile): Tile => this.spurs.has(String(t)) ? t : [t[0] - h[1] * size.laneOffset, t[1] + h[0] * size.laneOffset]
      const start = m && sameTile(m.at, r.from) ? m.end : side(r.from)
      const old = m?.yawTo ?? Math.PI / 2
      // These robots drive both ways, so they never turn more than a quarter turn.
      let d = moving ? (Math.atan2(-h[1], h[0]) - old) % Math.PI : 0
      if (d > Math.PI / 2 + 1e-6) d -= Math.PI
      if (d < -Math.PI / 2 - 1e-6) d += Math.PI
      m = { from: r.from, at: r.at, start, end: side(r.at), yaw: old, yawTo: old + d }
      this.moves.set(r.id, m)
    }
    if (!moving) return { x: m.end[0], z: m.end[1], yaw: m.yawTo }
    const p = progress(r.travelRemaining, 1 / (floorSpeed * (r.carrying === null ? 1 : loadedFactor)), elapsed)
    const across = ease(p, 0, 0.4)
    const eastWest = r.from[1] === r.at[1]
    return {
      x: mix(m.start[0], m.end[0], eastWest ? p : across),
      z: mix(m.start[1], m.end[1], eastWest ? across : p),
      yaw: mix(m.yaw, m.yawTo, ease(p, 0, 0.5))
    }
  }

  private armBase(p: RobotPose): Point { return [p.x, size.deck + 2 * size.boxHeight + 0.1, p.z] }

  private liftBase(s: WarehouseSnapshot, l: RackRobot, elapsed: number): Point {
    const rack = s.map.racks.find(r => r.id === l.rack)!
    const seconds = Math.max(Math.abs(l.row - l.fromRow) / railSpeed, Math.abs(l.level - l.fromLevel) / liftSpeed, tick)
    const p = l.row === l.fromRow && l.level === l.fromLevel ? 1 : progress(l.travelRemaining, seconds, elapsed)
    return [rack.rail, shelfHeight(mix(l.fromLevel, l.level, p)) + size.hop + size.boxHeight, rack.rows[0] + mix(l.fromRow, l.row, p)]
  }

  /** Turn what the sim is doing into orders for the grippers. */
  private direct(s: WarehouseSnapshot) {
    for (const g of this.grippers.values()) g.order = null
    const order = (machine: Machine, id: number, put: () => Target | null, done: () => boolean) => {
      this.grippers.get(machine)!.order = { pick: () => done() ? null : this.recs.get(id) ?? null, put }
    }
    for (const r of s.floor) {
      if (r.busy !== 'pickup' || !r.job) continue
      const loaded = (id: number) => { const on = this.on(id); return on?.type === 'robot' && on.id === r.id && on.centred }
      const deck = () => { const p = this.robots.get(r.id)!; return { x: p.x, z: p.z, top: size.deck } }
      const { job } = r
      if (job.type === 'recover') order(r.id, job.box, deck, () => loaded(job.box))
      if (job.type === 'inbound') {
        const load = this.grippers.get('load')!
        if (load.phase === 'idle') this.surface(job.box)
        order('load', job.box, deck, () => loaded(job.box))
      }
    }
    for (const l of s.lifts) {
      if (!l.busy || !l.task) continue
      const rack = s.map.racks.find(r => r.id === l.rack)!, { task, busy } = l
      const to: Target = task.type === 'fetch' ? { x: rack.pad[0], z: rack.pad[1], top: size.deck } :
        { x: rack.columns[task.slot.column], z: rack.rows[0] + task.slot.row, top: shelfHeight(task.slot.level) }
      order(l.rack, task.box, () => busy === 'give' ? to : null, () => busy === 'give')
    }
    const high = (b: Box) => this.recs.get(b.id)!.thing.body.translation().y
    const fallen = s.boxes.find(b => b.place.at === 'dropped' && inYard(s.map, ...b.place.point) && this.on(b.id)?.type === 'floor')
    const next = fallen ?? s.boxes.filter(b => b.place.at === 'truck' && this.on(b.id)?.type === 'truck')
      .reduce<Box | undefined>((a, b) => a && high(a) > high(b) - 0.1 ? a : b, undefined)
    const unload = this.grippers.get('unload')!, held = unload.holding
    if (held) order('unload', held.id, () => this.column(held.kind), () => true)
    else if (next) order('unload', next.id, () => this.column(next.kind), () => this.on(next.id)?.type !== (fallen ? 'floor' : 'truck'))
  }

  // ------------------------------------------------------------- pile and truck

  /** Where to stack the next box of a kind: the lowest of its six columns. */
  private column(kind: Kind): Target {
    const [x, z] = this.map!.pile.area.at
    const spots = [0, 1, 2, 3, 4, 5].map(i => ({ x: x - 0.25 + i * 0.5, z: z - 0.25 + kinds.indexOf(kind) * 0.5, top: size.pileFloor }))
    for (const { thing } of this.recs.values()) {
      const p = thing.body.translation()
      for (const spot of spots) if (Math.abs(p.x - spot.x) < size.box && Math.abs(p.z - spot.z) < size.box && p.y < 1.4) spot.top = Math.max(spot.top, p.y + reach(thing.body))
    }
    return spots.reduce((a, b) => b.top < a.top - 0.05 ? b : a)
  }

  /**
   * Only a box with nothing on top can be lifted. Boxes of one kind look the same, so
   * when the sim asks for a buried one, it trades places with a free one.
   */
  private surface(id: number) {
    const rec = this.recs.get(id)
    if (!rec || this.on(id)?.type !== 'pile') return
    const all = [...this.recs.values()].map(r => ({ r, p: r.thing.body.translation() }))
    const free = (a: Rec) => {
      const p = a.thing.body.translation()
      return !all.some(({ r, p: q }) => r !== a && q.y > p.y + 0.1 && Math.abs(q.x - p.x) < size.box && Math.abs(q.z - p.z) < size.box)
    }
    if (free(rec)) return
    const other = all.filter(({ r }) => r.kind === rec.kind && r !== rec && this.on(r.id)?.type === 'pile' && free(r)).sort((a, b) => b.p.y - a.p.y)[0]
    if (other) [rec.thing, other.r.thing] = [other.r.thing, rec.thing]
  }

  private truckPoint(index: number, count: number): Point {
    const i = count - 1 - index
    const [x, z] = this.map!.delivery.area.at
    return [x + 0.1 + (i % 6) * 0.46, size.truckBed + half + Math.floor(i / 24) * size.boxHeight, z + 0.55 + (Math.floor(i / 6) % 4) * 0.46]
  }

  private park(s: WarehouseSnapshot, now: number) {
    const here = s.boxes.some(b => b.place.at === 'truck')
    if (this.bed!.isEnabled() !== here) this.bed!.setEnabled(here)
    if (here) { this.truck = 0; this.leftAt = now; return }
    const gone = now - this.leftAt, due = s.trucks.length ? s.trucks[0].at - now : Infinity
    if (gone < 4) this.truck = -7 * ease(gone, 1.2, 4)
    else this.truck = due < 4 ? -7 * (1 - ease(4 - due, 0, 3.6)) : null
  }

  /** Boxes on a truck that is still driving in. They only get IDs and bodies when it arrives. */
  private arriving(s: WarehouseSnapshot, now: number): BoxPose[] {
    if (!s.trucks.length || this.truck === null || s.trucks[0].at - now >= 4 || now - this.leftAt < 4) return []
    const { boxes } = s.trucks[0]
    return boxes.map((kind, i) => {
      const [x, y, z] = this.truckPoint(i, boxes.length)
      return { id: -1 - i, kind, at: [x + this.truck!, y, z], q: [0, 0, 0, 1] }
    })
  }

  // ------------------------------------------------------------- one physics step

  private step(s: WarehouseSnapshot, elapsed: number) {
    /** A body that moves as given, plus rollers on top that push along z. */
    const drive = (body: RAPIER.RigidBody, x: number, y: number, z: number, vx: number, vz: number, roll: number) => {
      body.setTranslation({ x, y, z }, false)
      body.setLinvel({ x: vx, y: 0, z: vz + roll }, vx !== 0 || vz !== 0 || roll !== 0)
    }
    const rolling = new Map<RackId, number>()
    for (const r of s.floor) {
      const a = this.robots.get(r.id)!, want = this.pose(r, elapsed + dt), body = this.decks.get(r.id)!
      const [x, z, yaw] = this.drives.get(r.id)!.add([want.x, want.z, want.yaw]), b = { x, z, yaw }
      const still = Math.hypot(b.x - a.x, b.z - a.z) < 1e-4 && Math.abs(b.yaw - a.yaw) < 1e-4
      let roll = 0
      if (still && r.busy && r.job && r.job.type !== 'recover') {
        const box = r.busy === 'drop' ? r.carrying : r.job.type === 'outbound' ? this.boxFor(s, r.job.order) : null
        const z = box === null ? undefined : this.recs.get(box)?.thing.body.translation().z
        const rack = s.map.racks.find(k => k.id === (r.job as { rack: RackId }).rack)!
        if (z !== undefined && r.busy === 'pickup' && z < rack.padService[1] - 0.02) { roll = rollerSpeed; rolling.set(rack.id, roll) }
        if (z !== undefined && r.busy === 'drop' && r.job.type === 'inbound' && z > rack.pad[1] + 0.03) { roll = -rollerSpeed; rolling.set(rack.id, roll) }
        if (r.busy === 'drop' && r.job.type === 'outbound') roll = rollerSpeed
      }
      drive(body, a.x, 0, a.z, (b.x - a.x) / dt, (b.z - a.z) / dt, roll)
      body.setRotation({ x: 0, y: Math.sin(a.yaw / 2), z: 0, w: Math.cos(a.yaw / 2) }, false)
      body.setAngvel({ x: 0, y: (b.yaw - a.yaw) / dt, z: 0 }, b.yaw !== a.yaw)
      this.robots.set(r.id, b)
      this.grippers.get(r.id)!.base = this.armBase(b)
    }
    for (const r of s.map.racks) drive(this.pads.get(r.id)!, r.pad[0], size.deck, r.pad[1], 0, 0, rolling.get(r.id) ?? 0)
    for (const { body, at } of this.belts) drive(body, at[0], size.deck, at[1], 0, 0, rollerSpeed)
    for (const l of s.lifts) {
      const base = this.drives.get(l.rack)!.add(this.liftBase(s, l, elapsed + dt)) as Point
      this.lifts.get(l.rack)!.z = base[2]
      this.grippers.get(l.rack)!.base = base
    }
    for (const g of this.grippers.values()) g.step()
    this.world!.step()
  }

  private boxFor(s: WarehouseSnapshot, order: number) { return s.orders.find(o => o.id === order)?.box ?? null }
}
