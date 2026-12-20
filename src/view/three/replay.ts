// Preview driver for the warehouse scene and its tests. It moves robots and boxes
// legally enough to exercise the renderer. The real Hive and robots modules replace it.
import { allSlots, warehouse } from '../../shared/warehouse-fixture.ts'
import { battery, floorSpeed, kinds, liftSpeed, loadedFactor, railSpeed, sameTile, slotKey, tick, transferSeconds,
  type Box, type FloorRobot, type Order, type RackId, type RackRobot, type Slot, type Tile, type WarehouseSnapshot } from '../../shared/warehouse.ts'

const key = (t: Tile) => `${t[0]},${t[1]}`
const ticks = (seconds: number) => Math.ceil(seconds / tick - 1e-9) * tick
const park = 13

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

  /** Disconnect or reconnect the Hive. */
  setHive(online: boolean) { this.s.hiveOnline = online }

  private box(id: number) { return this.s.boxes.find(b => b.id === id)! }
  private rack(id: RackId) { return this.s.map.racks.find(r => r.id === id)! }

  step() {
    const s = this.s
    for (const r of [...s.floor, ...s.lifts]) if (r.busy) r.busyFor = Math.max(0, r.busyFor - tick)
    for (const r of s.floor) if (!r.travelRemaining) r.from = r.at
    for (const l of s.lifts) if (!l.travelRemaining) { l.fromRow = l.row; l.fromLevel = l.level }
    this.supply()
    this.assign()
    for (const l of s.lifts) this.lift(l)
    for (const r of s.floor) this.floor(r)
    for (const r of [...s.floor, ...s.lifts]) r.travelRemaining = Math.max(0, r.travelRemaining - tick)
    s.metrics.backlog = s.orders.filter(o => o.status !== 'shipped').length
    s.time += tick
  }

  private supply() {
    const s = this.s
    if (s.trucks.length && s.trucks[0].at <= s.time) {
      for (const kind of s.trucks.shift()!.boxes) s.boxes.push({ id: this.nextBox++, kind, place: { at: 'truck' } })
      this.unload = s.time + 1
    }
    const waiting = s.boxes.find(b => b.place.at === 'truck')
    if (waiting && s.time >= this.unload) {
      waiting.place = { at: 'pile' }
      s.metrics.received++
      this.unload = s.time + 2 * transferSeconds
    }
    if (s.time && s.time % 10 === 0) s.orders.push({ id: s.orders.length + 1, kind: kinds[(s.time / 10 * 3) % 4], created: s.time, box: null, status: 'open', shipped: null })
  }

  private order(box: number) { return this.s.orders.find(o => o.box === box && o.status !== 'shipped') }

  private assign() {
    if (this.s.hiveOnline === false) this.assignAlone()
    else this.assignHive()
    this.charge()
  }

  /**
   * Without the Hive, claimed jobs carry on, but nobody plans ahead. A robot takes new
   * work only once it is back in its bay. Each rack robot works through the orders it can
   * fill one at a time, and inbound boxes go to whichever rack is nearest the pile.
   */
  private assignAlone() {
    const s = this.s
    const free = () => s.floor.filter(r => !r.job && r.port === null && !r.busy && !r.travelRemaining && r.battery >= battery.goCharge &&
      sameTile(r.at, this.drive.get(r.id)!.home))
    const nearest = (to: Tile): FloorRobot | undefined =>
      free().sort((a, b) => this.distance(a.at, to) - this.distance(b.at, to) || a.id - b.id)[0]
    const taken = new Set(s.orders.map(o => o.box))
    for (const l of s.lifts) {
      if (this.pads.get(l.rack) || l.task) continue
      const loaded = s.floor.find(r => r.job?.type === 'inbound' && r.job.rack === l.rack && r.carrying !== null && !r.busy)
      if (loaded && this.lastUse.get(l.rack) !== 'inbound') { this.claim(l.rack, 'inbound', loaded.carrying!); continue }
      // Orders the Hive had already given this rack come first, then the oldest it can fill.
      const here = (o: Order) => s.boxes.find(b => b.kind === o.kind && b.place.at === 'slot' && b.place.slot.rack === l.rack && !taken.has(b.id))
      const order = s.orders.find(o => o.status === 'fetching' && this.rackOf(o) === l.rack) ?? s.orders.find(o => o.status === 'open' && here(o))
      const robot = order && !s.floor.some(r => r.job?.type === 'outbound' && r.job.rack === l.rack) && nearest(this.rack(l.rack).padService)
      if (order && robot) {
        if (order.box === null) { order.box = here(order)!.id; order.status = 'fetching'; taken.add(order.box) }
        this.claim(l.rack, 'outbound', order.box)
        l.task = { type: 'fetch', box: order.box, order: order.id }
        robot.job = { type: 'outbound', order: order.id, rack: l.rack }
      } else if (loaded) this.claim(l.rack, 'inbound', loaded.carrying!)
    }
    const b = s.boxes.find(b => b.place.at === 'pile' && !s.floor.some(r => r.job?.type === 'inbound' && r.job.box === b.id))
    const rack = s.map.racks.filter(q => !s.floor.some(r => r.job?.type === 'inbound' && r.job.rack === q.id))
      .sort((a, c) => this.distance(s.map.pile.service, a.padService) - this.distance(s.map.pile.service, c.padService))[0]
    const robot = b && rack && nearest(s.map.pile.service)
    if (robot) robot.job = { type: 'inbound', box: b.id, rack: rack.id }
  }

  private assignHive() {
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
    for (const b of s.boxes.filter(b => b.place.at === 'pile')) {
      if (s.floor.some(r => r.job?.type === 'inbound' && r.job.box === b.id)) continue
      const count = (id: RackId) => s.floor.filter(r => r.job?.type === 'inbound' && r.job.rack === id).length
      const rack = s.map.racks.map(r => r.id).filter(id => count(id) < 1)
        .sort((a, c) => count(a) - count(c) || this.filled(a) - this.filled(c))[0] as RackId | undefined
      const robot = rack && nearest(s.map.pile.service)
      if (!rack || !robot) break
      robot.job = { type: 'inbound', box: b.id, rack }
    }
  }

  private charge() {
    const s = this.s
    for (const r of s.floor) if (!r.job && r.port === null && !r.busy && r.battery < battery.goCharge) {
      const port = s.map.ports.findIndex((_, i) => !s.floor.some(o => o.port === i))
      if (port >= 0) r.port = port
    }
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
      if (l.busyFor > 0) return
      const task = l.task!, b = this.box(task.box)
      if (l.busy === 'take') {
        b.place = { at: 'lift', rack: l.rack }
        l.carrying = b.id
        if (task.type === 'store') this.pads.set(l.rack, null)
      } else {
        l.carrying = null
        if (task.type === 'store') { b.place = { at: 'slot', slot: task.slot }; this.s.metrics.stored++ }
        else { b.place = { at: 'pad', rack: l.rack }; this.order(b.id)!.status = 'onPad' }
        l.task = null
      }
      l.busy = null
      return
    }
    if (!l.task && pad?.type === 'inbound' && this.box(pad.box).place.at === 'pad') {
      const used = new Set(this.s.boxes.map(b => b.place.at === 'slot' ? slotKey(b.place.slot) : ''))
      const slot = allSlots(this.s.map).filter(q => q.rack === l.rack && !used.has(slotKey(q)))
        .sort((a, b) => b.row - b.level - a.row + a.level || a.column - b.column)[0]
      if (slot) l.task = { type: 'store', box: pad.box, slot }
    }
    if (!l.task) return
    const place = this.box(l.task.box).place
    const slot: Slot | null = l.task.type === 'store' ? (l.carrying !== null ? l.task.slot : null) : place.at === 'slot' ? place.slot : null
    const row = slot ? slot.row : park, level = slot ? slot.level : 0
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
      if (r.busyFor > 0) return
      const id = r.busy === 'drop' ? r.carrying! : job!.type === 'inbound' ? job!.box : this.s.orders.find(o => o.id === job!.order)!.box!
      const b = this.box(id)
      if (r.busy === 'pickup') {
        b.place = { at: 'floor', robot: r.id }
        r.carrying = id
        if (job!.type === 'outbound') { this.pads.set(job!.rack, null); this.order(id)!.status = 'toShip' }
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
    const goal = this.commit(r)
    if (!sameTile(r.at, goal)) { this.move(r, goal); return }
    if (r.port !== null) {
      r.battery = Math.min(battery.full, r.battery + battery.chargePerSecond * tick)
      this.s.metrics.charging += tick
      if (r.battery >= battery.leaveCharge) r.port = null
      return
    }
    const current = r.job
    if (!current || sameTile(goal, this.drive.get(r.id)!.home)) return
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
        if (seen.has(state) || !this.lanes.has(k) || k === avoid || (this.spurs.has(k) && !sameTile(n, to))) continue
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
