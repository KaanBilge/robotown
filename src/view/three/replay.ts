// Preview driver for the warehouse scene and its tests. It moves robots and boxes
// legally enough to exercise the renderer. The real Hive and robots modules replace it.
import { allSlots, warehouse } from '../../shared/warehouse-fixture.ts'
import { battery, floorSpeed, inYard, kinds, liftSpeed, loadedFactor, railSpeed, sameTile, slotKey, tick, transferSeconds,
  type Box, type FloorJob, type FloorRobot, type Order, type RackId, type RackRobot, type Sensors, type Slot, type Tile, type WarehouseSnapshot } from '../../shared/warehouse.ts'

const key = (t: Tile) => `${t[0]},${t[1]}`
const ticks = (seconds: number) => Math.ceil(seconds / tick - 1e-9) * tick
const park = 13
/** How far a floor robot's arm reaches from the middle of its tile, in metres. */
const reach = 1.3
/** After this long on the floor, staff bring a box back to the pile. */
const patience = 45
/** A transfer that takes longer than this has jammed. */
const jammed = 14

/** Who may use a rack's PAD: one inbound or outbound box at a time, from claim to clear. */
type PadUse = { type: 'inbound' | 'outbound', box: number } | null
/** `to` is the spur a robot is heading for. It holds that spur before it sets off, so it never queues on a lane. */
interface Drive { heading: Tile | null, turned: boolean, waited: number, home: Tile, to: Tile, exit: { tile: Tile, heading: Tile, straight: boolean } | null }

export class Replay {
  s: WarehouseSnapshot = warehouse()
  private lanes = new Set(this.s.map.lanes.map(key))
  private spurs = new Set([...this.s.map.racks.map(r => r.padService), this.s.map.pile.service, ...this.s.map.ship.services,
    ...this.s.map.ports, ...this.s.map.parking].map(key))
  private drive = new Map<number, Drive>(this.s.floor.map(r => [r.id, { heading: null, turned: false, waited: 0, home: r.at, to: r.at, exit: null }]))
  private pads = new Map<RackId, PadUse>(this.s.map.racks.map(r => [r.id, null]))
  private lastUse = new Map<RackId, 'inbound' | 'outbound'>()
  private reserved = new Map<string, number>()
  private nextBox = Math.max(...this.s.boxes.map(b => b.id)) + 1
  private unload = 0
  private sensors: Sensors | null = null
  /** How many ticks in a row a box has been seen out of place. */
  private astray = new Map<number, number>()
  private busySince = new Map<number | RackId, number>()
  private litter = new Set<string>()
  private emptied = -Infinity

  private box(id: number) { return this.s.boxes.find(b => b.id === id)! }
  private rack(id: RackId) { return this.s.map.racks.find(r => r.id === id)! }

  /** One tick. With sensors, transfers wait for the physical box and drops are noticed. */
  step(sensors: Sensors | null = null) {
    const s = this.s
    this.sensors = sensors
    for (const r of [...s.floor, ...s.lifts]) if (r.busy) r.busyFor = Math.max(0, r.busyFor - tick)
    for (const r of s.floor) if (!r.travelRemaining) r.from = r.at
    for (const l of s.lifts) if (!l.travelRemaining) { l.fromRow = l.row; l.fromLevel = l.level }
    this.supply()
    this.inspect()
    this.rescue()
    this.assign()
    for (const l of s.lifts) this.lift(l)
    for (const r of s.floor) this.floor(r)
    for (const r of [...s.floor, ...s.lifts]) r.travelRemaining = Math.max(0, r.travelRemaining - tick)
    s.metrics.backlog = s.orders.filter(o => o.status !== 'shipped').length
    s.time += tick
  }

  private supply() {
    const s = this.s
    // Big trucks come one at a time: the next one is held back while the last is still unloading
    // or the pile is already big, so the floor stays full but never overflows.
    const onTruck = s.boxes.some(b => b.place.at === 'truck')
    if (onTruck) this.emptied = s.time
    const pile = s.boxes.filter(b => b.place.at === 'pile').length
    if (s.trucks.length && s.trucks[0].at - s.time <= 5 && (onTruck || s.time - this.emptied < 6 || pile >= 45))
      s.trucks[0].at = s.time + 10
    if (s.trucks.length && s.trucks[0].at <= s.time) {
      for (const kind of s.trucks.shift()!.boxes) s.boxes.push({ id: this.nextBox++, kind, place: { at: 'truck' } })
      this.unload = s.time + 1
    }
    if (this.sensors) {
      for (const b of s.boxes) if (b.place.at === 'truck' && this.sensors.on(b.id)?.type === 'pile') {
        b.place = { at: 'pile' }
        s.metrics.received++
      }
    }
    const waiting = this.sensors ? undefined : s.boxes.find(b => b.place.at === 'truck')
    if (waiting && s.time >= this.unload) {
      waiting.place = { at: 'pile' }
      s.metrics.received++
      this.unload = s.time + 2 * transferSeconds
    }
    if (s.time && s.time % 8 === 0) s.orders.push({ id: s.orders.length + 1, kind: kinds[(s.time / 8 * 3) % 4], created: s.time, box: null, status: 'open', shipped: null })
  }

  // ------------------------------------------------------------- drops and recovery

  /** Compare where every box should be with where the sensors see it. */
  private inspect() {
    const { s, sensors } = this
    this.litter.clear()
    if (!sensors) return
    for (const b of s.boxes) {
      const p = b.place
      if (p.at === 'shipped') continue
      const on = sensors.on(b.id), at = sensors.where(b.id)
      if (p.at === 'dropped') {
        if (at) b.place = { ...p, point: [at[0], at[2]] }
        if (on?.type === 'pile' && !this.handled(b.id)) { b.place = { at: 'pile' }; s.metrics.recovered++ }
        else if (at) this.litter.add(key([Math.round(at[0]), Math.round(at[2])]))
        continue
      }
      if (!on || on.type === 'held') continue
      const robot = p.at === 'floor' ? s.floor.find(r => r.id === p.robot) : undefined
      const lift = p.at === 'lift' ? s.lifts.find(l => l.rack === p.rack) : undefined
      const fine = p.at === 'slot' ? on.type === 'slot' && slotKey(on.slot) === slotKey(p.slot) :
        robot ? (on.type === 'robot' && on.id === robot.id) || (robot.busy === 'drop' && (on.type === 'pad' || on.type === 'ship')) :
        lift ? lift.busy === 'give' && (on.type === 'slot' || on.type === 'pad') :
        p.at === 'pad' ? on.type === 'pad' || on.type === 'robot' :
        on.type !== 'floor'
      if (fine) { this.astray.delete(b.id); continue }
      // One odd reading can be a wobble. Two in a row is a drop.
      const seen = (this.astray.get(b.id) ?? 0) + 1
      this.astray.set(b.id, seen)
      if (seen >= 2 && at) this.dropped(b, at)
    }
  }

  private dropped(b: Box, at: readonly [number, number, number]) {
    const { s } = this, was = b.place
    this.astray.delete(b.id)
    s.metrics.dropped++
    b.place = { at: 'dropped', point: [at[0], at[2]], since: s.time }
    for (const r of s.floor) {
      const job = r.job
      if (!job) continue
      const mine = was.at === 'floor' ? was.robot === r.id : r.busy === 'pickup' && job.type === 'inbound' && job.box === b.id
      if (mine) {
        r.carrying = null
        r.busy = null
        // The robot that dropped it goes back for it.
        r.job = job.type === 'recover' ? job : { type: 'recover', box: b.id, rack: job.rack, then: job }
      } else if (r.busy === 'pickup' && job.type === 'outbound' && this.order(b.id)?.id === job.order) {
        r.busy = null
        r.job = { type: 'recover', box: b.id, rack: job.rack, then: job }
      }
    }
    for (const l of s.lifts) if (l.task?.box === b.id) { l.carrying = null; l.busy = null }
  }

  private handled(box: number) {
    return this.s.floor.some(r => r.job?.type === 'recover' && r.job.box === box) || this.s.lifts.some(l => l.task?.box === box)
  }

  /** The rack robot that can reach a point from its rail. */
  private near([x, y]: readonly [number, number]) {
    return this.s.map.racks.find(r => x > r.rail - 2.3 && x < r.rail + 0.45 && y > r.rows[0] - 0.45 && y < r.pad[1] + 0.45)
  }

  /** Give every dropped box to a machine that can reach it. */
  private rescue() {
    const { s } = this
    for (const b of s.boxes) {
      if (b.place.at !== 'dropped') continue
      const { point, since } = b.place, order = this.order(b.id)
      if (s.time - since > patience && !s.lifts.some(l => l.carrying === b.id) && this.sensors?.on(b.id)?.type !== 'held') {
        // Nobody could get it. Staff return it, and the Hive fills the order with another box.
        b.place = { at: 'pile' }
        s.metrics.returned++
        if (order) { order.box = null; order.status = 'open' }
        for (const r of s.floor) if (r.job && (r.job.type === 'recover' ? r.job.box === b.id : r.job.type === 'outbound' && r.job.order === order?.id)) { r.job = null; r.busy = null }
        for (const l of s.lifts) if (l.task?.box === b.id) { l.task = null; l.busy = null }
        for (const [rack, use] of this.pads) if (use?.box === b.id) this.pads.set(rack, null)
        continue
      }
      if (this.handled(b.id) || inYard(s.map, point[0], point[1])) continue
      const rack = this.near(point), pad = rack && this.pads.get(rack.id)
      if (rack) {
        const l = s.lifts.find(l => l.rack === rack.id)!
        if (l.task || l.travelRemaining > 0) continue
        if (order) {
          if (pad && pad.box !== b.id) continue
          this.claim(rack.id, 'outbound', b.id)
          order.status = 'fetching'
          l.task = { type: 'fetch', box: b.id, order: order.id }
        } else {
          const slot = this.freeSlot(rack.id)
          if (slot) l.task = { type: 'store', box: b.id, slot }
        }
        continue
      }
      const robot = s.floor.filter(r => !r.job && r.carrying === null && r.port === null && r.battery >= battery.goCharge)
        .sort((a, c) => Math.hypot(a.at[0] - point[0], a.at[1] - point[1]) - Math.hypot(c.at[0] - point[0], c.at[1] - point[1]) || a.id - c.id)[0]
      if (!robot || !this.stand(robot, point)) continue
      const id = s.map.racks.map(r => r.id).sort((a, c) => this.filled(a) - this.filled(c))[0]
      const then: Exclude<FloorJob, { type: 'recover' }> = order ? { type: 'outbound', order: order.id, rack: id } : { type: 'inbound', box: b.id, rack: id }
      robot.job = { type: 'recover', box: b.id, rack: id, then }
    }
  }

  /** The closest lane tile from which a robot's arm reaches a point. */
  private stand(r: FloorRobot, [x, y]: readonly [number, number]): Tile | null {
    const gap = (t: Tile) => Math.hypot(t[0] - x, t[1] - y)
    const good = (t: Tile) => gap(t) < reach && gap(t) > 0.55
    if (good(r.at)) return r.at
    return this.s.map.lanes.filter(t => good(t) && !this.spurs.has(key(t)) && !this.litter.has(key(t)))
      .sort((a, b) => this.distance(r.at, a) - this.distance(r.at, b) || gap(a) - gap(b))[0] ?? null
  }

  private freeSlot(rack: RackId): Slot | undefined {
    const used = new Set(this.s.boxes.map(b => b.place.at === 'slot' ? slotKey(b.place.slot) : ''))
    return allSlots(this.s.map).filter(q => q.rack === rack && !used.has(slotKey(q)))
      .sort((a, b) => b.row - b.level - a.row + a.level || a.column - b.column)[0]
  }

  /** A service ends after its minimum time, and only when the sensors confirm it. */
  private finished(machine: number | RackId, busyFor: number, confirm: (see: Sensors) => boolean) {
    if (!this.busySince.has(machine)) this.busySince.set(machine, this.s.time)
    if (busyFor > 0 || (this.sensors && !confirm(this.sensors))) return false
    this.busySince.delete(machine)
    return true
  }

  /** The box has been stuck in a transfer for too long: treat it as dropped, so someone picks it up. */
  private unjam(machine: number | RackId, box: Box) {
    if (this.s.time - (this.busySince.get(machine) ?? this.s.time) < jammed) return
    const at = this.sensors?.where(box.id)
    if (!at || this.sensors!.on(box.id)?.type === 'held') return
    this.busySince.delete(machine)
    if (box.place.at !== 'dropped') this.dropped(box, at)
  }

  private order(box: number) { return this.s.orders.find(o => o.box === box && o.status !== 'shipped') }

  private assign() {
    const s = this.s
    const taken = new Set(s.orders.map(o => o.box))
    for (const o of s.orders) if (o.box === null) {
      const stored = s.boxes.filter(b => b.kind === o.kind && b.place.at === 'slot' && !taken.has(b.id))
      const load = (rack: RackId) => s.orders.filter(q => q.box !== null && q.status === 'fetching' && this.rackOf(q) === rack).length * 10
      const cost = (b: Box) => b.place.at === 'slot' ? park - b.place.slot.row + b.place.slot.level + load(b.place.slot.rack) : Infinity
      const pick = stored.sort((a, b) => cost(a) - cost(b) || a.id - b.id)[0]
      if (pick) { o.box = pick.id; o.status = 'fetching'; taken.add(pick.id) }
    }
    const free = () => s.floor.filter(r => !r.job && r.port === null && !r.busy && r.battery >= battery.goCharge)
    const nearest = (to: Tile): FloorRobot | undefined =>
      free().sort((a, b) => this.distance(a.at, to) - this.distance(b.at, to) || a.id - b.id)[0]
    for (const o of s.orders) if (o.status === 'onPad') {
      const p = this.box(o.box!).place
      if (p.at === 'pad') this.staff(p.rack, o)
    }
    for (const l of s.lifts) {
      if (this.pads.get(l.rack) || l.task) continue
      const order = s.orders.find(o => o.status === 'fetching' && this.rackOf(o) === l.rack)
      const loaded = s.floor.find(r => r.job?.type === 'inbound' && r.job.rack === l.rack && r.carrying !== null && !r.busy)
      // Orders first, but a loaded robot that is already waiting gets every other turn.
      if (loaded && (!order || this.lastUse.get(l.rack) === 'outbound')) this.claim(l.rack, 'inbound', loaded.carrying!)
      // Keep robots back for inbound work.
      else if (order && s.floor.filter(r => r.job?.type === 'outbound').length < 6) {
        const robot = nearest(this.rack(l.rack).padService)
        if (!robot) continue
        this.claim(l.rack, 'outbound', order.box!)
        l.task = { type: 'fetch', box: order.box!, order: order.id }
        robot.job = { type: 'outbound', order: order.id, rack: l.rack }
      }
    }
    // Newest pile boxes first: they sit on top of the stacks, so the crane never digs one out from underneath.
    for (const b of s.boxes.filter(b => b.place.at === 'pile').reverse()) {
      if (s.floor.some(r => r.job?.type === 'inbound' && r.job.box === b.id)) continue
      if (this.sensors && this.sensors.on(b.id)?.type !== 'pile') continue
      const count = (id: RackId) => s.floor.filter(r => r.job?.type === 'inbound' && r.job.rack === id).length
      const rack = s.map.racks.map(r => r.id).filter(id => count(id) < 1)
        .sort((a, c) => count(a) - count(c) || this.filled(a) - this.filled(c))[0] as RackId | undefined
      const robot = rack && nearest(s.map.pile.service)
      if (!rack || !robot) break
      robot.job = { type: 'inbound', box: b.id, rack }
    }
    for (const r of s.floor) if (!r.job && r.port === null && !r.busy && r.battery < battery.goCharge) {
      const port = s.map.ports.findIndex((_, i) => !s.floor.some(o => o.port === i))
      if (port >= 0) r.port = port
    }
  }

  /** Make sure a robot is coming for an order that waits on a PAD. */
  private staff(rack: RackId, order: Order) {
    if (this.s.floor.some(r => r.job && (r.job.type === 'recover' ? r.job.then : r.job).type === 'outbound' &&
      ((r.job.type === 'recover' ? r.job.then : r.job) as { order: number }).order === order.id)) return
    const { padService } = this.rack(rack)
    const robot = this.s.floor.filter(r => !r.job && r.port === null && r.battery >= battery.goCharge)
      .sort((a, b) => this.distance(a.at, padService) - this.distance(b.at, padService) || a.id - b.id)[0]
    if (robot) robot.job = { type: 'outbound', order: order.id, rack }
  }

  private claim(rack: RackId, type: 'inbound' | 'outbound', box: number) {
    this.pads.set(rack, { type, box })
    this.lastUse.set(rack, type)
  }
  private filled(rack: RackId) { return this.s.boxes.filter(b => b.place.at === 'slot' && b.place.slot.rack === rack).length }
  private rackOf(o: Order): RackId | null {
    const p = o.box === null ? null : this.box(o.box).place
    return p?.at === 'slot' ? p.slot.rack : null
  }

  private lift(l: RackRobot) {
    if (l.travelRemaining > 0) return
    const pad = this.pads.get(l.rack)
    if (l.busy) {
      const task = l.task!, b = this.box(task.box)
      const done = this.finished(l.rack, l.busyFor, see => {
        const on = see.on(b.id)
        if (!see.ready(l.rack)) return false
        if (l.busy === 'take') return on?.type === 'held' && on.by === l.rack
        return task.type === 'store' ? on?.type === 'slot' && slotKey(on.slot) === slotKey(task.slot) : on?.type === 'pad' && on.rack === l.rack
      })
      if (!done) return this.unjam(l.rack, b)
      if (b.place.at === 'dropped') this.s.metrics.recovered++
      if (l.busy === 'take') {
        b.place = { at: 'lift', rack: l.rack }
        l.carrying = b.id
        if (task.type === 'store' && pad?.box === b.id) this.pads.set(l.rack, null)
      } else {
        l.carrying = null
        if (task.type === 'store') { b.place = { at: 'slot', slot: task.slot }; this.s.metrics.stored++ }
        else {
          b.place = { at: 'pad', rack: l.rack }
          const order = this.order(b.id)!
          order.status = 'onPad'
          this.staff(l.rack, order)
        }
        l.task = null
      }
      l.busy = null
      return
    }
    if (!l.task && pad?.type === 'inbound' && this.box(pad.box).place.at === 'pad') {
      const slot = this.freeSlot(l.rack)
      if (slot) l.task = { type: 'store', box: pad.box, slot }
    }
    if (!l.task) return
    const place = this.box(l.task.box).place
    let row = park, level = 0
    if (l.task.type === 'store' && l.carrying !== null) ({ row, level } = l.task.slot)
    else if (l.carrying === null && place.at === 'slot') ({ row, level } = place.slot)
    else if (l.carrying === null && place.at === 'dropped') {
      row = Math.min(park, Math.max(0, Math.round(place.point[1]) - this.rack(l.rack).rows[0]))
      level = Math.min(3, Math.max(0, Math.floor((this.sensors?.where(l.task.box)?.[1] ?? 0) / 0.85)))
    }
    if (l.row === row && l.level === level) {
      l.busy = l.carrying !== null ? 'give' : 'take'
      l.busyFor = transferSeconds
      return
    }
    l.travelRemaining = ticks(Math.max(Math.abs(row - l.row) / railSpeed, Math.abs(level - l.level) / liftSpeed))
    l.row = row
    l.level = level
  }

  private wish(r: FloorRobot): Tile {
    const { map } = this.s
    if (r.port !== null) return map.ports[r.port]
    if (!r.job) return this.drive.get(r.id)!.home
    if (r.job.type === 'recover') {
      const p = this.box(r.job.box).place
      return (p.at === 'dropped' && this.stand(r, p.point)) || this.drive.get(r.id)!.home
    }
    const service = this.rack(r.job.rack).padService
    if (r.job.type === 'outbound') return r.carrying === null ? service : this.conveyor(r)
    if (r.carrying === null) return map.pile.service
    return this.pads.get(r.job.rack)?.box === r.carrying ? service : this.drive.get(r.id)!.home
  }

  /** The conveyor this robot already holds, else a free one, else any. */
  private conveyor(r: FloorRobot): Tile {
    const { services } = this.s.map.ship
    return services.find(t => this.reserved.get(key(t)) === r.id) ?? services.find(t => !this.reserved.has(key(t))) ?? services[0]
  }

  private floor(r: FloorRobot) {
    if (r.travelRemaining > 0) return
    const job = r.job
    if (r.busy) {
      const id = r.busy === 'drop' ? r.carrying! : job!.type === 'outbound' ? this.s.orders.find(o => o.id === job!.order)!.box! : job!.box
      const b = this.box(id)
      const done = this.finished(r.id, r.busyFor, see => {
        const on = see.on(id)
        if (r.busy === 'drop') return job!.type === 'inbound' ? on?.type === 'pad' && on.centred : on?.type === 'ship'
        return on?.type === 'robot' && on.id === r.id && (job!.type === 'outbound' ? on.centred : see.ready(job!.type === 'recover' ? r.id : 'load'))
      })
      if (!done) return this.unjam(r.id, b)
      if (job!.type === 'recover') {
        this.s.metrics.recovered++
        const order = this.order(id)
        if (order) order.status = 'toShip'
        for (const [rack, use] of this.pads) if (use?.type === 'outbound' && use.box === id) this.pads.set(rack, null)
        r.job = job!.then
      }
      if (r.busy === 'pickup') {
        b.place = { at: 'floor', robot: r.id }
        r.carrying = id
        if (job!.type === 'outbound') {
          if (this.pads.get(job!.rack)?.box === id) this.pads.set(job!.rack, null)
          this.order(id)!.status = 'toShip'
        }
      } else {
        r.carrying = null
        r.job = null
        if (job!.type === 'inbound') b.place = { at: 'pad', rack: job!.rack }
        else {
          const o = this.order(id)!
          b.place = { at: 'shipped', time: this.s.time }
          o.status = 'shipped'
          o.shipped = this.s.time
          this.s.metrics.shipped++
          this.s.metrics.leadTime += this.s.time - o.created
        }
      }
      r.busy = null
    }
    if (r.job?.type === 'recover') {
      const p = this.box(r.job.box).place
      // Someone else got to it, or it rolled back into place.
      if (p.at !== 'dropped') r.job = null
      else if (sameTile(this.stand(r, p.point) ?? [-1, -1], r.at)) {
        r.busy = 'pickup'
        r.busyFor = transferSeconds
        return
      }
    }
    const goal = this.commit(r)
    if (!sameTile(r.at, goal)) { this.move(r, goal); return }
    if (r.port !== null) {
      r.battery = Math.min(battery.full, r.battery + battery.chargePerSecond * tick)
      this.s.metrics.charging += tick
      if (r.battery >= battery.leaveCharge) r.port = null
      return
    }
    const current = r.job
    if (!current || current.type === 'recover' || sameTile(goal, this.drive.get(r.id)!.home)) return
    const ready = r.carrying !== null || current.type === 'inbound' ||
      this.s.boxes.some(b => b.place.at === 'pad' && b.place.rack === current.rack && this.order(b.id)?.id === current.order)
    if (ready) {
      r.busy = r.carrying === null ? 'pickup' : 'drop'
      r.busyFor = transferSeconds
    }
  }

  // ------------------------------------------------------------- traffic

  /** Where the robot drives: the spur it wants if it can hold it, otherwise its own bay. */
  private commit(r: FloorRobot): Tile {
    const d = this.drive.get(r.id)!, wish = this.wish(r)
    // Let go of a spur only once clear of the tile in front of it.
    for (const [k, id] of this.reserved) if (id === r.id && k !== key(d.to)) {
      const [x, y] = k.split(',').map(Number)
      if (Math.abs(x - r.at[0]) + Math.abs(y - r.at[1]) > 1) this.reserved.delete(k)
    }
    if (sameTile(wish, d.to)) return d.to
    const holder = this.reserved.get(key(wish))
    if (sameTile(wish, d.home)) d.to = wish
    else if (holder === undefined || holder === r.id) { this.reserved.set(key(wish), r.id); d.to = wish }
    else d.to = d.home
    return d.to
  }

  /** Shortest way between two spurs or lane tiles, never doubling back on a lane. */
  private route(from: Tile, to: Tile, heading: Tile | null = null, avoid?: string): Tile[] | null {
    const clear = this.litter.size ? this.search(from, to, heading, avoid, true) : null
    return clear ?? this.search(from, to, heading, avoid, false)
  }
  private search(from: Tile, to: Tile, heading: Tile | null, avoid: string | undefined, tidy: boolean): Tile[] | null {
    interface Node { at: Tile, heading: Tile | null, back: Node | null }
    const seen = new Set<string>()
    const queue: Node[] = [{ at: from, heading: this.spurs.has(key(from)) ? null : heading, back: null }]
    for (let i = 0; i < queue.length; i++) {
      const node = queue[i], { at, heading: h } = node
      if (sameTile(at, to)) {
        const path: Tile[] = []
        for (let p: Node = node; p.back; p = p.back) path.unshift(p.at)
        return path
      }
      for (const d of [[0, 1], [0, -1], [1, 0], [-1, 0]] as Tile[]) {
        const n: Tile = [at[0] + d[0], at[1] + d[1]], k = key(n), state = k + '/' + key(d)
        if (h && h[0] === -d[0] && h[1] === -d[1]) continue
        if (seen.has(state) || !this.lanes.has(k) || k === avoid || (tidy && this.litter.has(k)) || (this.spurs.has(k) && !sameTile(n, to))) continue
        seen.add(state)
        queue.push({ at: n, heading: d, back: node })
      }
    }
    return null
  }
  private distance(a: Tile, b: Tile) { return this.route(a, b)?.length ?? Infinity }

  /** Robots on a tile or about to turn onto it, each with its heading and whether it goes straight on. */
  private occupants(tile: Tile, except: number) {
    const k = key(tile)
    return this.s.floor.filter(r => r.id !== except).flatMap(r => {
      const d = this.drive.get(r.id)!, here = key(r.at) === k
      const found: { heading: Tile | null, straight: boolean }[] = []
      if (here) {
        const next = this.route(r.at, d.to, d.heading)?.[0]
        found.push({ heading: d.heading, straight: !!next && !!d.heading && sameTile([next[0] - r.at[0], next[1] - r.at[1]], d.heading) })
      } else if (r.travelRemaining > 0 && key(r.from) === k) found.push({ heading: d.heading, straight: !d.turned })
      if (d.exit && key(d.exit.tile) === k) found.push(d.exit)
      return found
    })
  }

  /** Two robots share a lane tile only when both go straight on in opposite directions. */
  private open(tile: Tile, heading: Tile, straight: boolean, robot: number) {
    return this.occupants(tile, robot).every(o => !this.spurs.has(key(tile)) && straight && o.straight && !!o.heading &&
      o.heading[0] === -heading[0] && o.heading[1] === -heading[1])
  }

  private move(r: FloorRobot, goal: Tile) {
    const d = this.drive.get(r.id)!
    let path = this.route(r.at, goal, d.heading)
    // Blocked for a while: go round. Still stuck after that: back out the way it came.
    if (path?.length && d.waited > 4 + r.id * 0.5) {
      const blocked = key(path[0])
      path = this.route(r.at, goal, d.heading, blocked) ?? (d.waited > 8 + r.id * 0.5 ? this.route(r.at, goal, null, blocked) ?? this.route(r.at, d.home, null, blocked) : null) ?? path
    }
    d.waited += tick
    if (!path?.length) return
    const n = path[0]
    const heading: Tile = [n[0] - r.at[0], n[1] - r.at[1]]
    const turned = !d.heading || !sameTile(heading, d.heading)
    if (turned && this.occupants(r.at, r.id).length) return
    const after = path.length > 1 ? path[1] : null
    const turn = (i: number): Tile | null => path![i + 1] ? [path![i + 1][0] - path![i][0], path![i + 1][1] - path![i][1]] : null
    const leave = turn(0), straight = !!leave && sameTile(leave, heading)
    if (!this.open(n, heading, straight, r.id)) return
    // A robot that will turn on the next tile claims its way out first, or two could face off there.
    let exit: Drive['exit'] = null
    if (after && leave && !straight && !this.spurs.has(key(after))) {
      const then = turn(1)
      exit = { tile: after, heading: leave, straight: !!then && sameTile(then, leave) }
      if (!this.open(after, leave, exit.straight, r.id)) return
    }
    d.exit = exit
    r.from = r.at
    r.at = n
    r.battery = Math.max(0, r.battery - (r.carrying === null ? battery.perTile : battery.perLoadedTile))
    r.travelRemaining = ticks(1 / (floorSpeed * (r.carrying === null ? 1 : loadedFactor)))
    d.heading = heading
    d.turned = turned
    d.waited = 0
  }
}

/** Play sim and physics together. Returns the simulated seconds since the sim's last step. */
export function play(sim: Replay, motion: Sensors & { update(s: WarehouseSnapshot, elapsed: number): void }, elapsed: number, seconds: number,
  each?: (s: WarehouseSnapshot) => void) {
  while (seconds > 1e-9) {
    const d = Math.min(seconds, tick - elapsed)
    elapsed += d
    seconds -= d
    motion.update(sim.s, elapsed)
    if (elapsed < tick - 1e-9) continue
    sim.step(motion)
    each?.(sim.s)
    elapsed = 0
  }
  return elapsed
}
