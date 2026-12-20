import { cycleSeconds, duration, pallet, tick, transferSeconds, type Command, type Event, type Snapshot } from '../shared/contracts.ts'
import { sample } from '../shared/fixture.ts'
import { priorities, shortageDelta } from '../hive/index.ts'
import { plan, leaveDockAt } from '../robots/index.ts'
import { sameTile, traffic } from '../robots/lanes.ts'

export function command(s: Snapshot, action: Command) {
  if (action.type === 'reset') Object.assign(s, sample(action.mode))
  if (action.type === 'disconnect') s.mode = 'independent'
  if (action.type === 'rush') s.rushUntil = s.time + 45
}

function requests(s: Snapshot) {
  s.requests = s.cells.filter(c => c.stock <= pallet &&
    !s.robots.some(r => r.job === c.id)).map(c => c.id)
}

// A load stays with its source until the final tick of the fork transfer.
// Pickup/deliver remain the atomic handoffs for scripted factory events.
export function apply(s: Snapshot, events: Event[]) {
  const occupied = new Set(s.robots.map(r => String(r.at)))
  for (const r of s.robots) if (r.travelRemaining > 0) occupied.add(String(r.from))
  for (const e of events) {
    const r = s.robots.find(r => r.id === e.robot)
    if (!r || r.travelRemaining > 0 || (r.busy && (e.type !== r.busy || r.busyFor > 0))) continue
    const cell = s.cells.find(c => c.id === r.job)
    switch (e.type) {
      case 'claim':
        if (!r.job && r.dock === null && s.requests.includes(e.cell) &&
            s.cells.some(c => c.id === e.cell && c.stock <= pallet) &&
            !s.robots.some(other => other.job === e.cell)) r.job = e.cell
        break
      case 'move': {
        const cost = r.loaded ? 2 : 1
        if (occupied.has(String(e.to)) || r.battery < cost ||
            traffic(s.map).route(r.at,e.to)?.length !== 1) break
        occupied.add(String(e.to))
        r.from = r.at
        r.at = e.to
        r.battery -= cost
        r.travelRemaining = 1 / (r.loaded ? 0.75 : 1)
        break
      }
      case 'startPickup':
      case 'pickup':
        if (!cell || r.loaded || !sameTile(r.at,s.map.warehouse)) break
        if (e.type === 'startPickup') {
          r.busy = 'pickup'
          r.busyFor = transferSeconds
        } else {
          r.loaded = true
          r.busy = null
        }
        break
      case 'startDelivery':
      case 'deliver': {
        if (!cell || !r.loaded || cell.stock > pallet || !sameTile(r.at,cell.at)) break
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
        break
      }
      case 'reserveDock':
        if (!r.job && r.dock === null && s.map.docks[e.index] &&
            !s.robots.some(other => other.dock === e.index)) r.dock = e.index
        break
      case 'releaseDock': {
        if (r.dock === null) break
        const dock = s.map.docks[r.dock]
        const handover = s.robots.some(other => other !== r && !other.job && !other.travelRemaining &&
          other.dock === null && other.battery < 100 && sameTile(other.at,dock))
        if (handover || (r.battery >= leaveDockAt && sameTile(r.at,dock))) r.dock = null
        break
      }
      case 'charge':
        if (r.dock !== null && sameTile(r.at,s.map.docks[r.dock]))
          r.battery = Math.min(100,r.battery + 10*tick)
        break
    }
    requests(s)
  }
}

export function step(s: Snapshot) {
  if (s.time >= duration) return
  if (s.time === 60) command(s,{type:'rush'})
  const events = plan(s, priorities(s))
  for (const r of s.robots) {
    if (!r.travelRemaining) r.from = r.at
    if (!r.busy) continue
    r.busyFor = Math.max(0,r.busyFor-tick)
    if (!r.busyFor) events.push({ type: r.busy, robot: r.id })
  }
  apply(s,events)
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
