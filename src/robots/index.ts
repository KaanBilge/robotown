import { allowed, traffic } from './lanes.ts'
export { allowed, oneWay } from './lanes.ts'
import type { Bonuses, CellId, Event, Robot, Snapshot, Tile } from '../shared/contracts.ts'
import { seenOccupied } from './sensing.ts'
import { talk, peerBonuses, waitingForDock, type Decisions } from './comms.ts'

// Robot autonomy: each robot picks its own job, drives the one-way lanes,
// keeps clear of other robots and recharges before its battery runs out.
// plan() is pure: it reads the snapshot and returns ordered events.

const key = (t: Tile) => `${t[0]},${t[1]}`
const same = (a: Tile, b: Tile) => a[0] === b[0] && a[1] === b[1]
const steps: Tile[] = [[1,0],[-1,0],[0,1],[0,-1]]
const loadedSpeed = 0.75

// Spare battery kept on top of a planned trip, for waiting and giving way.
export const margin = 15
// A charging robot leaves early for work once it has this much battery.
export const leaveDockAt = 60
// Battery a robot still has left when it reaches a dock, so it never arrives at 0.
export const dockReserve = 5
// Extra tiles a robot will drive to get around another robot instead of waiting.
export const detourSlack = 4

type Lanes = Set<string>
const laneCache = new WeakMap<Tile[], Lanes>()
function lanesOf(s: Snapshot): Lanes {
  let set = laneCache.get(s.map.lanes)
  if (!set) {
    set = new Set(s.map.lanes.map(key))
    laneCache.set(s.map.lanes, set)
  }
  return set
}

// Tiles a robot may drive to next from `t`.
function exits(lanes: Lanes, t: Tile): Tile[] {
  return steps.map(([dx,dy]) => [t[0]+dx, t[1]+dy] as Tile)
    .filter(n => lanes.has(key(n)) && allowed(t, n))
}

// Shortest one-way lane path from `from` to `to`, avoiding `blocked` tiles.
// Returns the tiles after `from`, ending at `to`, or null when unreachable.
export function route(s: Snapshot, from: Tile, to: Tile, blocked: Set<string> = new Set()): Tile[] | null {
  if (same(from, to)) return []
  if (!blocked.size) return traffic(s.map).route(from,to) ?? null
  const lanes = lanesOf(s)
  const goal = key(to)
  const prev = new Map<string, Tile | null>([[key(from), null]])
  const queue: Tile[] = [from]
  for (let i = 0; i < queue.length; i++) {
    const t = queue[i]
    for (const n of exits(lanes, t)) {
      const k = key(n)
      if (prev.has(k) || (blocked.has(k) && k !== goal)) continue
      prev.set(k, t)
      if (k === goal) {
        const path: Tile[] = [n]
        for (let p = t; prev.get(key(p)); p = prev.get(key(p))!) path.unshift(p)
        return path
      }
      queue.push(n)
    }
  }
  return null
}

// Lane distance in tiles, ignoring other robots.
export function lanesDistance(s: Snapshot, a: Tile, b: Tile) {
  const path = route(s, a, b)
  return path ? path.length : Infinity
}

const nearestDock = (s: Snapshot, from: Tile) =>
  Math.min(...s.map.docks.map(d => lanesDistance(s, from, d)))

// Battery needed to fetch a pallet for `cell`, deliver it and still reach a dock.
export function jobCost(s: Snapshot, r: Robot, cell: CellId) {
  const c = s.cells.find(c => c.id === cell)!
  const hub = s.map.warehouse
  return lanesDistance(s, r.at, hub) + 2 * lanesDistance(s, hub, c.at) + nearestDock(s, c.at) + margin
}

// Estimated seconds to complete a job.
export function tripSeconds(s: Snapshot, r: Robot, cell: CellId) {
  const c = s.cells.find(c => c.id === cell)!
  const hub = s.map.warehouse
  return lanesDistance(s, r.at, hub) + lanesDistance(s, hub, c.at) / loadedSpeed
}

// Safe open jobs for a robot, best first. Bonuses are all zero when independent.
export function options(s: Snapshot, r: Robot, bonus: Bonuses, open: Iterable<CellId>) {
  return [...open]
    .filter(cell => jobCost(s, r, cell) <= r.battery)
    .map(cell => ({ cell, score: bonus[cell] - tripSeconds(s, r, cell) }))
    .sort((a, b) => b.score - a.score || a.cell.localeCompare(b.cell))
}

// Who goes first when robots get in each other's way: robots heading to a
// dock to recharge, then robots carrying a pallet, then robots on their way
// to one, then everyone else; ties by ID. Idle robots therefore still claim
// jobs in robot ID order.
const rank = (r: Robot) => (r.dock !== null ? 0 : r.loaded ? 1 : r.job ? 2 : 3) * 1000 + r.id

export function plan(s: Snapshot, hive: Bonuses): Event[] {
  // When the Hive is silent, robots rank cells from what their peers reported.
  const bonus = Object.values(hive).every(b => b === 0) ? peerBonuses(s) : hive
  const said: Decisions = { paths: new Map(), low: new Set(), yields: new Map() }
  const open = new Set(s.requests)
  for (const r of s.robots) if (r.job) open.delete(r.job)
  const events: Event[] = []
  // Working copies, so dock hand-overs below are seen by the rest of the plan.
  const robots: Robot[] = s.robots.map(r => ({ ...r }))
  // A robot without a reservation that is already standing on a dock takes
  // it over from a robot that reserved it but has not arrived yet. Otherwise
  // the newcomer would wait behind a robot that can never leave the dock.
  s.map.docks.forEach((d, index) => {
    const holder = robots.find(r => r.dock === index)
    const sitter = robots.find(r => !r.job && !r.travelRemaining && r.dock === null && r.battery < 100 && same(r.at,d))
    if (!holder || holder.travelRemaining || !sitter || same(holder.at, d)) return
    events.push({ type: 'releaseDock', robot: holder.id })
    events.push({ type: 'reserveDock', robot: sitter.id, index })
    holder.dock = null
    sitter.dock = index
  })
  const lanes = lanesOf(s)
  const takenDocks = new Set(robots.map(r => r.dock).filter((d): d is number => d !== null))
  // Tiles nobody else may enter this tick: every robot's current tile plus
  // tiles already promised this tick. Entering only free tiles rules out
  // collisions; one-way lanes rule out head-on swaps.
  // What the robots can see: their own bodies plus every ray hit. No robot
  // reads another robot's position from the snapshot (see sensing.ts).
  const occupied = seenOccupied(s)
  const stations = new Set([s.map.warehouse, ...s.map.docks, ...s.cells.map(c => c.at)].map(key))
  // Robots parked at their dock are never asked to move.
  const parked = new Set(robots
    .filter(r => r.dock !== null && same(r.at, s.map.docks[r.dock]))
    .map(r => key(r.at)))
  // A robot is low when it could not safely take any job, even if every
  // cell asked for one. Low robots wait for a dock instead of burning their
  // last charge, and only move aside for robots heading to a dock.
  const low = new Set(robots.filter(r => !r.job && r.dock === null &&
    options(s, r, bonus, s.cells.map(c => c.id)).length === 0).map(r => r.id))
  // Robots that announced last tick that they are waiting for a dock.
  const needy = waitingForDock(s)
  for (const id of low) said.low.add(id)

  const lowTiles = new Set(robots.filter(r => low.has(r.id)).map(r => key(r.at)))
  // Tiles whose robot has been asked to move along by the robot behind it.
  const pushed = new Set<string>()

  const goalOf = (r: Robot): Tile | null => {
    if (r.dock !== null) return s.map.docks[r.dock]
    const cell = r.job ? s.cells.find(c => c.id === r.job)! : null
    return cell ? (r.loaded ? cell.at : s.map.warehouse) : null
  }

  // Battery guard: never make a move after which the robot could no longer
  // reach a dock (its reserved one, or else the nearest). A robot that may
  // not move just waits; this keeps every battery at or above dockReserve.
  const step = (r: Robot, next: Tile) => {
    const dock = r.dock !== null
      ? lanesDistance(s, next, s.map.docks[r.dock])
      : nearestDock(s, next)
    if (r.battery - (r.loaded ? 2 : 1) - dockReserve < dock) return false
    events.push({ type: 'move', robot: r.id, to: next })
    occupied.add(key(next))
    return true
  }

  const moveToward = (r: Robot, goal: Tile) => {
    if (same(r.at, goal)) return
    const direct = route(s, r.at, goal)
    if (!direct) return
    const blocked = new Set(occupied)
    blocked.delete(key(r.at))
    // Drive around robots that are in the way when the detour is short;
    // otherwise wait behind them and ask them to move along.
    const detour = route(s, r.at, goal, blocked)
    const path = detour && detour.length <= direct.length + detourSlack ? detour : direct
    const next = path[0]
    said.paths.set(r.id, path)
    if (!occupied.has(key(next))) { step(r, next); return }
    // Low robots only make way for robots heading to a dock.
    const k = key(next)
    if (!parked.has(k) && (!lowTiles.has(k) || r.dock !== null)) { pushed.add(k); said.yields.set(r.id, next) }
  }

  // Move along to make room for the robot behind; if that tile is taken
  // too, pass the request forward so the queue moves next tick.
  const moveAlong = (r: Robot) => {
    // A robot with somewhere to be only moves along its own route.
    const goal = goalOf(r)
    const ahead = goal ? (route(s, r.at, goal) ?? []).slice(0, 1) : exits(lanes, r.at)
    const free = ahead.find(n => !occupied.has(key(n)))
    if (free) { step(r, free); return }
    for (const n of ahead) if (!parked.has(key(n))) pushed.add(key(n))
  }

  // Robots with no safe job that need a dock. A charging robot makes way
  // for them once it has enough battery to work again.
  const order = [...robots].sort((a, b) => rank(a) - rank(b))
  for (const r of order) {
    if (r.travelRemaining > 1e-9 || r.busy) continue
    const atDock = r.dock !== null && same(r.at, s.map.docks[r.dock])
    const cell = r.job ? s.cells.find(c => c.id === r.job)! : null

    // The factory completes the handoff once the fork transfer has finished.
    if (cell && !r.loaded && same(r.at, s.map.warehouse)) {
      // Wait for the rail robot if it is still bringing the pallet down.
      if (r.palletReadyAt === null || s.time >= r.palletReadyAt - 1e-9) events.push({ type: 'startPickup', robot: r.id })
      continue
    }
    if (cell && r.loaded && same(r.at, cell.at)) {
      events.push({ type: 'startDelivery', robot: r.id }); continue
    }

    // Charging, or heading to a reserved dock. A robot that just made room
    // for a waiting robot must not take a dock again this tick.
    let left = false
    if (r.dock !== null) {
      if (!atDock) { moveToward(r, s.map.docks[r.dock]); continue }
      const ready = !r.job && r.battery >= leaveDockAt
      const leave = ready && (needy > 0 || options(s, r, bonus, open).length > 0)
      if (r.battery < 100 && !leave) { events.push({ type: 'charge', robot: r.id }); continue }
      events.push({ type: 'releaseDock', robot: r.id })
      takenDocks.delete(r.dock)
      parked.delete(key(r.at))
      left = true
    }

    // Carrying out a job.
    if (cell) { moveToward(r, r.loaded ? cell.at : s.map.warehouse); continue }

    // Idle: claim the best safe job and start driving.
    const best = options(s, r, bonus, open)[0]
    if (best) {
      events.push({ type: 'claim', robot: r.id, cell: best.cell })
      open.delete(best.cell)
      moveToward(r, s.map.warehouse)
      continue
    }

    // No safe job: recharge at the closest free dock it can reach. If none,
    // wait for one to free up rather than burn battery driving around.
    if (r.battery < 100 && !left) {
      const dock = s.map.docks
        .map((d, index) => ({ index, distance: lanesDistance(s, r.at, d) }))
        .filter(d => !takenDocks.has(d.index) && d.distance + dockReserve <= r.battery)
        .sort((a, b) => a.distance - b.distance)[0]
      if (dock) {
        events.push({ type: 'reserveDock', robot: r.id, index: dock.index })
        takenDocks.add(dock.index)
        moveToward(r, s.map.docks[dock.index])
        continue
      }
      // Every reachable dock is busy: queue up just before the closest one.
      if (low.has(r.id)) {
        const closest = s.map.docks
          .map((d, index) => ({ d, index, distance: lanesDistance(s, r.at, d) }))
          .filter(x => x.distance + dockReserve <= r.battery)
          .sort((a, b) => a.distance - b.distance)[0]
        const next = closest && route(s, r.at, closest.d)?.[0]
        if (next && !same(next, closest.d) && !occupied.has(key(next))) step(r, next)
        continue
      }
    }

    // Nothing to do: keep off stations so working robots can reach them.
    if (stations.has(key(r.at))) moveAlong(r)
  }

  // Robots asked to make room move along, front of the queue first.
  for (let round = 0; round < robots.length; round++) {
    const acted = new Set(events.map(e => e.robot))
    const asked = order.filter(r => !r.busy && !acted.has(r.id) && r.travelRemaining <= 1e-9 &&
      pushed.has(key(r.at)) && !parked.has(key(r.at)))
    if (!asked.length) break
    for (const r of asked) moveAlong(r)
  }
  // Broadcast what was decided (see comms.ts).
  return [...events, ...talk(s, events, said)]
}
