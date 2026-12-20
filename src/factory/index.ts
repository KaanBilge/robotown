import { cycleSeconds, duration, pallet, tick, type Command, type Event, type Snapshot } from '../shared/contracts.ts'
import { sample } from '../shared/fixture.ts'
import { priorities, shortageDelta } from '../hive/index.ts'
import { plan } from '../robots/index.ts'

export function command(s: Snapshot, action: Command) {
  if (action.type === 'reset') {
    Object.assign(s, sample(action.mode))
    if (action.policy) s.policy = action.policy
    if (action.multiplier !== undefined) s.multiplier = action.multiplier
  }
  if (action.type === 'disconnect') s.mode = 'independent'
  if (action.type === 'rush') s.rushUntil = s.time + 45
}

function requests(s: Snapshot) {
  s.requests = s.cells.filter(c => c.stock <= pallet &&
    !s.robots.some(r => r.job === c.id)).map(c => c.id)
}

// The planner owns movement validation. Apply its ordered events once per tick.
export function apply(s: Snapshot, events: Event[]) {
  for (const e of events) {
    const r = s.robots.find(r => r.id === e.robot)!
    switch (e.type) {
      case 'claim':
        if (!r.job && s.requests.includes(e.cell)) r.job = e.cell
        break
      case 'move':
        r.at = e.to
        r.battery -= r.loaded ? 2 : 1
        r.travelRemaining += 1 / (r.loaded ? 0.75 : 1)
        break
      case 'pickup': r.loaded = true; break
      case 'deliver': {
        const c = s.cells.find(c => c.id === r.job)
        if (c && r.loaded && c.stock <= pallet) {
          c.stock += pallet
          r.loaded = false
          r.job = null
        }
        break
      }
      case 'reserveDock': r.dock = e.index; break
      case 'releaseDock': r.dock = null; break
      case 'charge': r.battery = Math.min(100,r.battery + 10*tick); break
      case 'say': s.messages.push({ ...e.message, from: r.id }); break
    }
    requests(s)
  }
}

export function step(s: Snapshot) {
  if (s.time >= duration) return
  if (s.time === 60) command(s,{type:'rush'})
  // TODO(Person 4): take the rush time and length from a demand schedule, so
  // Person 3 can train on one schedule and evaluate on another.
  s.messages = []
  apply(s, plan(s, priorities(s)))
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
}
