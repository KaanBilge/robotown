// Where every robot and box is in the 3D view, without any graphics. Boxes on decks,
// PADs, conveyors and the pile are rigid bodies resting under gravity; grippers hold
// the others. The snapshot stays authoritative: motion only fills in between ticks.
import { Body, Box as Shape, Vec3, World } from 'cannon-es'
import { floorSpeed, kinds, liftSpeed, loadedFactor, railSpeed, sameTile, tick, type Box, type FloorRobot, type Kind, type Rack, type RackId,
  type RackRobot, type Slot, type Tile, type WarehouseMap, type WarehouseSnapshot } from '../../shared/warehouse.ts'

export type Point = [number, number, number]
export const size = {
  box: 0.4, boxHeight: 0.3, robot: 0.44, deck: 0.3, laneOffset: 0.25,
  shelf: 0.15, pitch: 0.85,
  /** How far a gripper raises a box to pass over the one in front. */
  hop: 0.34,
  pileFloor: 0.05, truckBed: 0.7
}
const half = size.boxHeight / 2
const dt = 1 / 90
/** Frames that cover more simulated seconds than this place boxes directly: see `settle`. */
const coarse = 0.15
export const shelfHeight = (level: number) => size.shelf + level * size.pitch

const ease = (t: number, from: number, to: number) => {
  const k = Math.min(1, Math.max(0, (t - from) / (to - from)))
  return k * k * (3 - 2 * k)
}
const mix = (a: number, b: number, k: number) => a + (b - a) * k

export const slotPoint = (rack: Rack, s: Slot): Point => [rack.columns[s.column], shelfHeight(s.level) + half, rack.rows[0] + s.row]

export interface RobotPose { x: number, z: number, yaw: number }
/** z along the rail, x of the gripper, y of the bottom of a held box. */
export interface LiftPose { z: number, x: number, y: number }
export interface BoxPose { id: number, kind: Kind, at: Point, yaw: number }

interface Move { from: Tile, at: Tile, start: Tile, end: Tile, yaw: number, yawTo: number }
/** The part of a record that belongs to the physical box, not to its ID. */
interface Thing {
  at: Point
  body: Body | null
  target: Point | null
  /** Pile column index, once the box has one. */
  column: number | null
  flight: { from: Point, t0: number | null } | null
  truck: Point | null
}
interface Rec { id: number, kind: Kind, yaw: number, grab: Point | null, shippedAt: number | null, thing: Thing }

/** Travel progress. The sim has already spent a move's first tick when we first see it. */
function progress(remaining: number, seconds: number, elapsed: number) {
  const total = Math.ceil(seconds / tick - 1e-9) * tick
  return Math.min(1, Math.max(0, 1 - (Math.ceil(remaining / tick - 1e-9) * tick + tick - elapsed) / total))
}

export class Motion {
  robots = new Map<number, RobotPose>()
  lifts = new Map<RackId, LiftPose>()
  boxes: BoxPose[] = []
  /** Grippers over the pile: one unloads the truck, one loads robots. y is the bottom of a held box. */
  cranes: Record<'unload' | 'load', Point> = { unload: [4, 1.85, 20.5], load: [6, 1.3, 20.5] }
  /** Truck offset along x; 0 when parked at the door, null when there is none. */
  truck: number | null = null
  private map: WarehouseMap | null = null
  private clock = 0
  private moves = new Map<number, Move>()
  private recs = new Map<number, Rec>()
  private decks = new Map<number, Body>()
  private world = new World()
  private leftAt = -Infinity

  /** Call every frame. `elapsed` is simulated seconds since the snapshot's last step. */
  update(s: WarehouseSnapshot, elapsed: number) {
    const now = s.time + elapsed
    if (this.map !== s.map || now < this.clock - 1e-6 || now - this.clock > 2) this.build(s, now)
    const steps = Math.round(now / dt) - Math.round(this.clock / dt)
    const seconds = now - this.clock
    this.clock = now
    for (const r of s.floor) this.robots.set(r.id, this.robot(r, elapsed))
    for (const l of s.lifts) this.lifts.set(l.rack, this.lift(s, l, elapsed))
    this.park(s, now)

    const live = new Set<number>()
    for (const b of s.boxes) {
      live.add(b.id)
      if (this.recs.has(b.id) || b.place.at === 'shipped') continue
      this.recs.set(b.id, { id: b.id, kind: b.kind, yaw: 0, grab: null, shippedAt: null,
        thing: { at: [0, -9, 0], body: null, target: null, column: null, flight: null, truck: null } })
    }
    for (const [id, rec] of this.recs) if (!live.has(id)) { this.release(rec.thing); this.recs.delete(id) }
    this.columns(s)
    this.crane(s, elapsed, now, seconds)
    for (const b of s.boxes) {
      const rec = this.recs.get(b.id)
      if (rec) this.place(s, b, rec, elapsed, now)
    }
    this.simulate(steps)
    this.boxes = [...this.recs.values()].map(r => ({ id: r.id, kind: r.kind, at: r.thing.at, yaw: r.yaw }))
    this.boxes.push(...this.arriving(s, now))
  }

  private build(s: WarehouseSnapshot, now: number) {
    this.map = s.map
    this.clock = now
    for (const m of [this.moves, this.recs, this.decks, this.robots, this.lifts]) m.clear()
    this.leftAt = -Infinity
    const w = this.world = new World({ gravity: new Vec3(0, -9.81, 0), allowSleep: true })
    w.defaultContactMaterial.restitution = 0.03
    w.defaultContactMaterial.friction = 0.1
    const solid = (x0: number, x1: number, z0: number, z1: number, top: number) => w.addBody(new Body({ mass: 0,
      shape: new Shape(new Vec3((x1 - x0) / 2, 0.1, (z1 - z0) / 2)), position: new Vec3((x0 + x1) / 2, top - 0.1, (z0 + z1) / 2) }))
    for (const r of s.map.racks) solid(r.pad[0] - 0.25, r.pad[0] + 0.25, r.pad[1] - 0.3, r.pad[1] + 0.74, size.deck)
    const { at, size: area } = s.map.pile.area
    solid(at[0] - 0.5, at[0] + area[0] - 0.5, at[1] - 0.5, at[1] + area[1] - 0.5, size.pileFloor)
    for (const [x, z] of s.map.ship.services) solid(x - 0.25, x + 0.25, z + 0.26, z + 4, size.deck)
    for (const r of s.floor) {
      const deck = new Body({ type: Body.KINEMATIC, shape: new Shape(new Vec3(size.robot / 2, 0.02, size.robot / 2)),
        position: new Vec3(r.at[0], size.deck - 0.02, r.at[1]) })
      // A sleeping kinematic body ignores its velocity and would leave its box behind.
      deck.allowSleep = false
      w.addBody(deck)
      this.decks.set(r.id, deck)
    }
  }

  // ------------------------------------------------------------- robots

  /** Robots keep right on lanes and stand centred on spurs. */
  private spur(t: Tile) {
    const m = this.map!
    return [...m.racks.map(r => r.padService), m.pile.service, ...m.ship.services, ...m.ports, ...m.parking].some(p => sameTile(p, t))
  }

  private robot(r: FloorRobot, elapsed: number): RobotPose {
    let m = this.moves.get(r.id)
    const moving = !sameTile(r.from, r.at)
    if (!m || (moving && !(sameTile(m.from, r.from) && sameTile(m.at, r.at))) || (!moving && !sameTile(m.at, r.at))) {
      const h: Tile = [r.at[0] - r.from[0], r.at[1] - r.from[1]]
      const side = (t: Tile): Tile => this.spur(t) ? t : [t[0] - h[1] * size.laneOffset, t[1] + h[0] * size.laneOffset]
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

  private lift(s: WarehouseSnapshot, l: RackRobot, elapsed: number): LiftPose {
    const rack = s.map.racks.find(r => r.id === l.rack)!
    const seconds = Math.max(Math.abs(l.row - l.fromRow) / railSpeed, Math.abs(l.level - l.fromLevel) / liftSpeed, tick)
    const p = l.row === l.fromRow && l.level === l.fromLevel ? 1 : ease(progress(l.travelRemaining, seconds, elapsed), 0, 1)
    const pose = { z: rack.rows[0] + mix(l.fromRow, l.row, p), x: rack.rail, y: shelfHeight(mix(l.fromLevel, l.level, p)) + size.hop }
    if (!l.busy) return pose
    const f = 1 - Math.max(0, l.busyFor - elapsed)
    const atPad = l.row > rack.rows[1] - rack.rows[0]
    const slot = atPad ? null : this.slotOf(s, l)
    const reach = ease(f, 0, 0.35) - ease(f, 0.65, 1)
    if (slot) pose.x = mix(rack.rail, rack.columns[slot.column], reach)
    pose.y = mix(pose.y, atPad ? size.deck : shelfHeight(l.level), ease(f, 0.35, 0.5) - ease(f, 0.5, 0.65))
    return pose
  }

  private slotOf(s: WarehouseSnapshot, l: RackRobot): Slot | null {
    if (!l.task) return null
    if (l.task.type === 'store') return l.task.slot
    const p = s.boxes.find(b => b.id === l.task!.box)?.place
    return p?.at === 'slot' ? p.slot : null
  }

  // ------------------------------------------------------------- pile, truck and cranes

  private columnPoint(kind: Kind, column: number, layer: number): Point {
    const [x, z] = this.map!.pile.area.at
    return [x - 0.25 + column * 0.5, size.pileFloor + half + layer * size.boxHeight, z - 0.25 + kinds.indexOf(kind) * 0.5]
  }

  /** Pile boxes stack in columns by kind, filled lowest column first. */
  private columns(s: WarehouseSnapshot) {
    for (const b of s.boxes) {
      const thing = this.recs.get(b.id)?.thing
      if (!thing) continue
      if (b.place.at !== 'pile') { thing.column = null; continue }
      if (thing.column !== null) continue
      const count = [0, 0, 0, 0, 0, 0]
      for (const o of this.recs.values()) if (o.kind === b.kind && o.thing.column !== null) count[o.thing.column]++
      thing.column = count.indexOf(Math.min(...count))
      if (thing.truck) thing.flight = { from: [...thing.at], t0: null }
      else thing.at = this.columnPoint(b.kind, thing.column, count[thing.column])
    }
  }

  /**
   * Only a box on top of its column can be lifted. Boxes of one kind look the same,
   * so when the sim asks for a buried one, it trades places with one on top.
   */
  private surface(rec: Rec) {
    const top = ({ kind, thing }: Rec) => !thing.flight && ![...this.recs.values()].some(o =>
      o.thing !== thing && o.kind === kind && o.thing.column === thing.column && (o.thing.flight || o.thing.at[1] > thing.at[1] + 0.1))
    if (rec.thing.column === null || top(rec)) return
    const other = [...this.recs.values()].filter(o => o.kind === rec.kind && o.thing.column !== null && top(o))
      .sort((a, b) => b.thing.at[1] - a.thing.at[1])[0]
    if (other) [rec.thing, other.thing] = [other.thing, rec.thing]
  }

  private crane(s: WarehouseSnapshot, elapsed: number, now: number, seconds: number) {
    const glide = (head: Point, to: Point) => { for (const i of [0, 1, 2]) head[i] = mix(head[i], to[i], 1 - Math.exp(-seconds * 8)) }
    const service = s.map.pile.service
    const away = (r: FloorRobot) => Math.hypot(r.at[0] - service[0], r.at[1] - service[1])
    const robot = s.floor.filter(r => r.job?.type === 'inbound' && r.carrying === null).sort((a, b) => away(a) - away(b))[0]
    const load = this.cranes.load
    const wanted = robot?.job?.type === 'inbound' && away(robot) < 3.5 ? this.recs.get(robot.job.box) : undefined
    if (robot && wanted && wanted.thing.column !== null) {
      if (!wanted.grab) this.surface(wanted)
      const { at, flight } = wanted.thing
      if (robot.busy) {
        const grab = wanted.grab ??= [...at]
        const f = 1 - Math.max(0, robot.busyFor - elapsed)
        const deck = this.robots.get(robot.id)!
        const across = ease(f, 0.28, 0.68), high = 1.3
        load[0] = mix(grab[0], deck.x, across)
        load[2] = mix(grab[2], deck.z, across)
        load[1] = f < 0.5 ? mix(grab[1] - half, high, ease(f, 0, 0.35)) : mix(high, size.deck + 0.01, ease(f, 0.62, 0.95))
      } else glide(load, [at[0], at[1] - half + (flight ? 0.6 : 0), at[2]])
    } else glide(load, [service[0], 1.3, service[1] + 0.75])

    const queue = [...this.recs.values()].filter(r => r.thing.flight)
    const flying = queue.find(r => r.thing.flight!.t0 !== null) ?? queue[0]
    const next = s.boxes.filter(b => b.place.at === 'truck').map(b => this.recs.get(b.id)!.thing.truck).find(t => t)
    const unload = this.cranes.unload
    if (flying?.thing.flight) {
      const thing = flying.thing, { from } = flying.thing.flight
      const f = (now - (flying.thing.flight.t0 ??= now)) / 1.2
      const below = [...this.recs.values()].filter(o => o !== flying && !o.thing.flight && o.kind === flying.kind && o.thing.column === thing.column).length
      const to = this.columnPoint(flying.kind, thing.column!, below)
      const across = ease(f, 0.1, 0.88), high = 1.85
      unload[0] = mix(from[0], to[0], across)
      unload[2] = mix(from[2], to[2], across)
      unload[1] = f < 0.5 ? mix(from[1] - half, high, ease(f, 0, 0.3)) : mix(high, to[1] - half + 0.02, ease(f, 0.75, 1))
      if (f >= 1) { thing.flight = null; thing.truck = null; thing.at = [to[0], to[1] + 0.02, to[2]] }
    } else if (next) glide(unload, [next[0], next[1] - half, next[2]])
    else glide(unload, [3.9, 1.85, s.map.delivery.area.at[1] + 1])
  }

  private truckPoint(index: number, count: number): Point {
    const i = count - 1 - index
    const [x, z] = this.map!.delivery.area.at
    return [x + 0.1 + (i % 6) * 0.46, size.truckBed + half + Math.floor(i / 24) * size.boxHeight, z + 0.55 + (Math.floor(i / 6) % 4) * 0.46]
  }

  private park(s: WarehouseSnapshot, now: number) {
    if (s.boxes.some(b => b.place.at === 'truck')) { this.truck = 0; this.leftAt = now; return }
    const gone = now - this.leftAt, due = s.trucks.length ? s.trucks[0].at - now : Infinity
    if (gone < 4) this.truck = -7 * ease(gone, 1.2, 4)
    else this.truck = due < 4 ? -7 * (1 - ease(4 - due, 0, 3.6)) : null
  }

  /** Boxes on a truck that is still driving in. They only get IDs when it arrives. */
  private arriving(s: WarehouseSnapshot, now: number): BoxPose[] {
    if (!s.trucks.length || this.truck === null || s.trucks[0].at - now >= 4 || now - this.leftAt < 4) return []
    const { boxes } = s.trucks[0]
    return boxes.map((kind, i) => {
      const [x, y, z] = this.truckPoint(i, boxes.length)
      return { id: -1 - i, kind, at: [x + this.truck!, y, z], yaw: 0 }
    })
  }

  // ------------------------------------------------------------- boxes

  private release(thing: Thing) {
    if (thing.body) this.world.removeBody(thing.body)
    thing.body = null
    thing.target = null
  }
  private hold(rec: Rec, at: Point) { this.release(rec.thing); rec.thing.at = at }

  /** Let gravity carry the box, guided sideways toward x, z. `top` is the surface it rests on. */
  private rest({ thing }: Rec, x: number, z: number, top: number) {
    if (Math.abs(thing.at[0] - x) > 0.6 || Math.abs(thing.at[2] - z) > 0.6 || Math.abs(thing.at[1] - top - half) > 1.2) {
      this.release(thing)
      thing.at = [x, top + half + 0.005, z]
    }
    if (!thing.body) {
      thing.body = new Body({ mass: 2, fixedRotation: true, shape: new Shape(new Vec3(size.box / 2, half, size.box / 2)), position: new Vec3(...thing.at) })
      this.world.addBody(thing.body)
    }
    if (thing.target && (thing.target[0] !== x || thing.target[2] !== z)) thing.body.wakeUp()
    thing.target = [x, top, z]
  }

  private place(s: WarehouseSnapshot, b: Box, rec: Rec, elapsed: number, now: number) {
    const p = b.place, { thing } = rec
    if (p.at !== 'floor') rec.yaw = 0
    if (p.at !== 'pile') rec.grab = null
    if (p.at === 'truck') {
      if (!thing.truck) {
        const load = s.boxes.filter(o => o.place.at === 'truck')
        thing.truck = this.truckPoint(load.indexOf(b), load.length)
      }
      return this.hold(rec, [...thing.truck])
    }
    if (p.at === 'pile') {
      const { unload, load } = this.cranes
      if (thing.flight) return this.hold(rec, thing.flight.t0 === null ? [...thing.flight.from] : [unload[0], unload[1] + half, unload[2]])
      if (rec.grab) return this.hold(rec, [load[0], load[1] + half, load[2]])
      const [x, , z] = this.columnPoint(rec.kind, thing.column!, 0)
      return this.rest(rec, x, z, thing.at[1] - half)
    }
    if (p.at === 'slot' || p.at === 'lift' || p.at === 'pad') {
      const rackId = p.at === 'slot' ? p.slot.rack : p.rack
      const lift = s.lifts.find(l => l.rack === rackId)!, pose = this.lifts.get(rackId)!
      const rack = s.map.racks.find(r => r.id === rackId)!
      const f = 1 - Math.max(0, lift.busyFor - elapsed)
      const mine = lift.busy !== null && lift.task?.box === b.id
      const held = mine ? (lift.busy === 'take' ? f >= 0.5 : f < 0.5) : p.at === 'lift'
      if (held) return this.hold(rec, [pose.x, pose.y + half, pose.z])
      if (p.at === 'slot') return this.hold(rec, slotPoint(rack, p.slot))
      if (p.at === 'lift') {
        // Set down, with the gripper on its way out.
        if (lift.task?.type === 'store') return this.hold(rec, slotPoint(rack, lift.task.slot))
        return this.rest(rec, rack.pad[0], rack.pad[1], size.deck)
      }
      const robot = s.floor.find(r => r.busy === 'pickup' && r.job?.type === 'outbound' && r.job.rack === rackId)
      const k = robot ? ease(1 - Math.max(0, robot.busyFor - elapsed), 0.05, 0.95) : 0
      return this.rest(rec, rack.pad[0], mix(rack.pad[1], rack.padService[1], k), size.deck)
    }
    if (p.at === 'floor') {
      const r = s.floor.find(r => r.id === p.robot)!, pose = this.robots.get(r.id)!
      rec.yaw = pose.yaw
      // The crane has set it down, even if no frame showed the last few centimetres.
      if (!thing.body) thing.at = [pose.x, size.deck + half + 0.005, pose.z]
      if (r.busy !== 'drop' || !r.job) return this.rest(rec, pose.x, pose.z, size.deck)
      const { job } = r
      const to = job.type === 'inbound' ? s.map.racks.find(k => k.id === job.rack)!.pad : [r.at[0], r.at[1] + 1]
      const k = ease(1 - Math.max(0, r.busyFor - elapsed), 0.05, 0.95)
      return this.rest(rec, mix(pose.x, to[0], k), mix(pose.z, to[1], k), size.deck)
    }
    // Shipped: ride the conveyor out through the hatch in the south wall.
    rec.shippedAt ??= now
    const ship = s.map.ship.services.reduce((a, b) => Math.abs(b[0] - thing.at[0]) < Math.abs(a[0] - thing.at[0]) ? b : a)
    const out = ship[1] + 1 + (now - rec.shippedAt)
    if (out > ship[1] + 3.4) return this.hold(rec, [ship[0], -9, out])
    this.rest(rec, ship[0], out, size.deck)
  }

  /**
   * A slow frame at high speed skips whole moves, so a deck would slide out from under
   * its box before gravity is done. Every guided box knows the surface it rests on, so
   * put decks and boxes where the snapshot says and carry on from there.
   */
  private settle() {
    for (const [id, deck] of this.decks) {
      const p = this.robots.get(id)!
      deck.position.x = p.x
      deck.position.z = p.z
      deck.velocity.setZero()
      deck.aabbNeedsUpdate = true
    }
    for (const { thing: { body, target } } of this.recs.values()) {
      if (!body || !target || (body.sleepState === Body.SLEEPING && body.position.x === target[0] && body.position.z === target[2])) continue
      body.position.set(target[0], target[1] + half, target[2])
      body.velocity.setZero()
      body.aabbNeedsUpdate = true
    }
  }

  private simulate(steps: number) {
    if (steps * dt > coarse) this.settle()
    else if (steps > 0) {
      const span = steps * dt
      for (const [id, deck] of this.decks) {
        const p = this.robots.get(id)!
        deck.velocity.set((p.x - deck.position.x) / span, 0, (p.z - deck.position.z) / span)
      }
      const guided: [Body, number, number][] = []
      for (const { thing: { body, target } } of this.recs.values())
        if (body && target && body.sleepState !== Body.SLEEPING)
          guided.push([body, (target[0] - body.position.x) / steps, (target[2] - body.position.z) / steps])
      // Guides set the sideways position, so a box never snags on the seam between
      // two decks. Gravity and contacts decide its height.
      const start = guided.map(([body]) => [body.position.x, body.position.z])
      for (let i = 1; i <= steps; i++) {
        this.world.step(dt)
        guided.forEach(([body, x, z], j) => {
          body.position.x = start[j][0] + x * i
          body.position.z = start[j][1] + z * i
          body.velocity.x = body.velocity.z = 0
        })
      }
    }
    for (const { thing } of this.recs.values())
      if (thing.body) thing.at = [thing.body.position.x, thing.body.position.y, thing.body.position.z]
  }
}
