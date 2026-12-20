import { cycleSeconds, duration, pallet, tick, type Command, type Event, type Mode, type Rejection, type Result, type Snapshot, type Tile } from '../shared/contracts.ts'
import { sample } from '../shared/fixture.ts'
import { priorities, shortageDelta } from '../hive/index.ts'
import { plan } from '../robots/index.ts'

export type Planner = (s: Snapshot) => Event[]
const dispatch: Planner = s => plan(s, priorities(s))

export function command(s: Snapshot, action: Command) {
  if (action.type === 'reset') Object.assign(s, sample(action.mode))
  if (action.type === 'disconnect') s.mode = 'independent'
  if (action.type === 'rush') s.rushUntil = s.time + 45
}

function requests(s: Snapshot) {
  s.requests = s.cells.filter(c => c.stock <= pallet &&
    !s.robots.some(r => r.job === c.id)).map(c => c.id)
}

const same = (a: Tile, b: Tile) => a[0] === b[0] && a[1] === b[1]

// Applies one event, or returns the rule it breaks and leaves the state untouched.
function perform(s: Snapshot, e: Event): string | null {
  const r = s.robots.find(r => r.id === e.robot)
  if (!r) return 'unknown robot'
  const travelling = r.travelRemaining > 1e-9
  switch (e.type) {
    case 'claim':
      if (r.job) return 'robot already has a job'
      if (!s.requests.includes(e.cell)) return 'request is not open'
      r.job = e.cell
      return null
    case 'move': {
      const cost = r.loaded ? 2 : 1
      if (travelling) return 'still travelling'
      if (Math.abs(e.to[0]-r.at[0]) + Math.abs(e.to[1]-r.at[1]) !== 1) return 'not an adjacent tile'
      if (!s.map.lanes.some(t => same(t,e.to))) return 'not a lane tile'
      if (s.robots.some(o => o !== r && same(o.at,e.to))) return 'tile occupied'
      if (r.battery < cost) return 'battery too low'
      r.at = [e.to[0],e.to[1]]
      r.battery -= cost
      r.travelRemaining += 1 / (r.loaded ? 0.75 : 1)
      return null
    }
    case 'pickup':
      if (travelling) return 'still travelling'
      if (!r.job) return 'no claimed job'
      if (r.loaded) return 'already loaded'
      if (!same(r.at,s.map.warehouse)) return 'not at the warehouse'
      r.loaded = true
      return null
    case 'deliver': {
      const c = s.cells.find(c => c.id === r.job)
      if (travelling) return 'still travelling'
      if (!c) return 'no claimed job'
      if (!r.loaded) return 'not loaded'
      if (!same(r.at,c.at)) return 'not at the cell'
      if (c.stock > pallet) return 'cell has no free slot'
      c.stock += pallet
      r.loaded = false
      r.job = null
      return null
    }
    case 'reserveDock':
      if (!s.map.docks[e.index]) return 'unknown dock'
      if (r.dock !== null) return 'robot already holds a dock'
      if (s.robots.some(o => o.dock === e.index)) return 'dock taken'
      r.dock = e.index
      return null
    case 'releaseDock':
      if (r.dock === null) return 'no dock reserved'
      r.dock = null
      return null
    case 'charge':
      if (travelling) return 'still travelling'
      if (r.dock === null) return 'no dock reserved'
      if (!same(r.at,s.map.docks[r.dock])) return 'not at the reserved dock'
      r.battery = Math.min(100,r.battery + 10*tick)
      return null
  }
}

// Applies the planner's ordered events once per tick. Illegal events are skipped and
// returned with a reason, so a robot that loses a claim or a tile can retry next tick.
export function apply(s: Snapshot, events: Event[]): Rejection[] {
  const rejected: Rejection[] = []
  for (const event of events) {
    const reason = perform(s,event)
    if (reason) rejected.push({ event, reason })
    else requests(s)
  }
  return rejected
}

// Advances the shift by one tick. Pass a planner to replay scripted events.
export function step(s: Snapshot, planner: Planner = dispatch): Rejection[] {
  if (s.time >= duration) return []
  if (s.time === 60) command(s,{type:'rush'})
  const rejected = apply(s, planner(s))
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
  for (const r of s.robots) r.travelRemaining = Math.max(0,r.travelRemaining-tick)
  requests(s)
  s.time += tick
  return rejected
}

// Runs a whole shift without a browser. `setup` edits the fresh state before the first
// tick, for fixture variants. The scheduled rush at second 60 always applies.
export function runShift(mode: Mode, options: { setup?: (s: Snapshot) => void, planner?: Planner } = {}): Result {
  const s = sample(mode)
  options.setup?.(s)
  let rejected = 0
  while (s.time < duration) rejected += step(s,options.planner).length
  return { mode, shortage: s.metrics.shortage, units: s.metrics.units, rejected }
}
