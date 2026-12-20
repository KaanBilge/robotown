import { cycleSeconds, duration, fetchSeconds, pallet, tick, transferSeconds, type Command, type Event, type Rejection, type Snapshot } from '../shared/contracts.ts'
import { sense } from '../robots/sensing.ts'
import { sample } from '../shared/fixture.ts'
import { priorities, shortageDelta } from '../hive/index.ts'
import { plan, leaveDockAt } from '../robots/index.ts'
import { sameTile, traffic } from '../robots/lanes.ts'

export type Planner = (s: Snapshot) => Event[]
const dispatch: Planner = s => plan(s, priorities(s))

export function command(s: Snapshot, action: Command) {
  if (action.type === 'reset') {
    Object.assign(s, sample(action.mode))
    if (action.policy) s.policy = action.policy
    if (action.multiplier !== undefined) s.multiplier = action.multiplier
    if (action.schedule) s.schedule = { ...action.schedule }
  }
  if (action.type === 'disconnect') s.mode = 'independent'
  if (action.type === 'rush') s.rushUntil = s.time + 45
}

function requests(s: Snapshot) {
  s.requests = s.cells.filter(c => c.stock <= pallet &&
    !s.robots.some(r => r.job === c.id)).map(c => c.id)
}

// Applies one event, or returns the rule it breaks and leaves the state untouched.
// A load stays with its source until the final tick of the fork transfer.
// The single rail robot fetches one pallet at a time, in the order it hears about them.
function fetch(s: Snapshot, r: Snapshot['robots'][number]) {
  r.palletReadyAt = Math.max(s.railFreeAt, s.time) + fetchSeconds
  s.railFreeAt = r.palletReadyAt
}

// Pickup/deliver remain the atomic handoffs for scripted factory events.
function perform(s: Snapshot, e: Event, occupied: Set<string>): string | null {
  const r = s.robots.find(r => r.id === e.robot)
  if (!r) return 'unknown robot'
  // Talking never waits: a robot can broadcast while it travels or transfers a load.
  if (e.type === 'say') {
    s.messages.push({ ...e.message, from: r.id })
    // The rail robot hears claims and starts fetching that pallet straight away.
    if (e.message.kind === 'claim' && r.job === e.message.cell && r.palletReadyAt === null) fetch(s, r)
    return null
  }
  if (r.travelRemaining > 0) return 'still travelling'
  if (r.busy && (e.type !== r.busy || r.busyFor > 0)) return 'transfer in progress'
  const cell = s.cells.find(c => c.id === r.job)
  switch (e.type) {
    case 'claim':
      if (r.job) return 'robot already has a job'
      if (r.dock !== null) return 'robot holds a dock'
      if (!s.requests.includes(e.cell) ||
          !s.cells.some(c => c.id === e.cell && c.stock <= pallet) ||
          s.robots.some(other => other.job === e.cell)) return 'request is not open'
      r.job = e.cell
      return null
    case 'move': {
      const cost = r.loaded ? 2 : 1
      if (traffic(s.map).route(r.at,e.to)?.length !== 1) return 'not the next tile along a lane'
      if (occupied.has(String(e.to))) return 'tile occupied'
      if (r.battery < cost) return 'battery too low'
      occupied.add(String(e.to))
      r.from = r.at
      r.at = e.to
      r.battery -= cost
      r.travelRemaining = 1 / (r.loaded ? 0.75 : 1)
      return null
    }
    case 'startPickup':
    case 'pickup':
      if (!cell) return 'no claimed job'
      if (r.loaded) return 'already loaded'
      if (!sameTile(r.at,s.map.warehouse)) return 'not at the warehouse'
      if (e.type === 'startPickup') {
        // Without a heard claim, the rail robot only starts fetching when the robot arrives.
        if (r.palletReadyAt === null) fetch(s, r)
        if (s.time < r.palletReadyAt! - 1e-9) return 'pallet not ready'
        r.palletReadyAt = null
        r.busy = 'pickup'
        r.busyFor = transferSeconds
      } else {
        r.loaded = true
        r.busy = null
      }
      return null
    case 'startDelivery':
    case 'deliver':
      if (!cell) return 'no claimed job'
      if (!r.loaded) return 'not loaded'
      if (!sameTile(r.at,cell.at)) return 'not at the cell'
      if (cell.stock > pallet) return 'cell has no free slot'
      if (e.type === 'startDelivery') {
        r.busy = 'deliver'
        r.busyFor = transferSeconds
      } else {
        cell.stock += pallet
        s.metrics.deliveries++
        r.loaded = false
        r.job = null
        r.busy = null
      }
      return null
    case 'reserveDock':
      if (r.job) return 'robot has a job'
      if (r.dock !== null) return 'robot already holds a dock'
      if (!s.map.docks[e.index]) return 'unknown dock'
      if (s.robots.some(other => other.dock === e.index)) return 'dock taken'
      r.dock = e.index
      return null
    case 'releaseDock': {
      if (r.dock === null) return 'no dock reserved'
      const dock = s.map.docks[r.dock]
      // A robot still on its way gives its reservation to one already waiting on the dock.
      const handover = s.robots.some(other => other !== r && !other.job && !other.travelRemaining &&
        other.dock === null && other.battery < 100 && sameTile(other.at,dock))
      if (!handover) {
        if (!sameTile(r.at,dock)) return 'not at the reserved dock'
        if (r.battery < leaveDockAt) return 'not charged enough to leave'
      }
      r.dock = null
      return null
    }
    case 'charge':
      if (r.dock === null) return 'no dock reserved'
      if (!sameTile(r.at,s.map.docks[r.dock])) return 'not at the reserved dock'
      r.battery = Math.min(100,r.battery + 10*tick)
      return null
  }
}

// Applies the planner's ordered events once per tick. Illegal events are skipped and
// returned with a reason, so a robot that loses a claim or a tile can retry next tick.
// Every tile a robot starts the tick on, or is still leaving, stays occupied all tick.
export function apply(s: Snapshot, events: Event[]): Rejection[] {
  const occupied = new Set(s.robots.map(r => String(r.at)))
  for (const r of s.robots) if (r.travelRemaining > 0) occupied.add(String(r.from))
  const rejected: Rejection[] = []
  for (const event of events) {
    const reason = perform(s,event,occupied)
    if (reason) rejected.push({ event, reason })
    else requests(s)
  }
  return rejected
}

// Advances the shift by one tick. Pass a planner to replay scripted events.
export function step(s: Snapshot, planner: Planner = dispatch): Rejection[] {
  if (s.time >= duration) return []
  if (s.time === s.schedule.rushAt) s.rushUntil = s.time + s.schedule.rushFor
  // The planner reads what robots said last tick, then this tick's messages replace them.
  const events = [...planner(s)]
  s.messages = []
  for (const r of s.robots) {
    if (!r.travelRemaining) r.from = r.at
    if (!r.busy) continue
    r.busyFor = Math.max(0,r.busyFor-tick)
    if (!r.busyFor) events.push({ type: r.busy, robot: r.id })
  }
  const rejected = apply(s,events)
  s.metrics.shortage += shortageDelta(s)
  for (const c of s.cells) {
    if (!c.stock) continue
    c.progress += tick / cycleSeconds(s,c)
    if (c.progress >= 1 - 1e-9) {
      c.stock--
      c.progress = 0
      s.metrics.units++
    }
  }
  // Travel rounds up to a whole tick, so a loaded tile takes 1.5 s rather than 4/3 s.
  // The views interpolate on that basis. Keep the two in step.
  for (const r of s.robots) r.travelRemaining = Math.max(0,r.travelRemaining-tick)
  requests(s)
  s.rays = sense(s)
  s.time += tick
  return rejected
}
