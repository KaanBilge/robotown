import { pallet, type Bonuses, type Event, type Snapshot, type Tile } from '../shared/contracts.ts'
import { traffic } from './lanes.ts'

export function plan(s: Snapshot, bonus: Bonuses): Event[] {
  const events: Event[] = []
  const { warehouse, docks } = s.map
  const { route } = traffic(s.map)
  const distance = (a: Tile, b: Tile) => route(a, b)?.length ?? Infinity
  const open = new Set(s.requests)
  const reserved = new Set(s.robots.map(r => r.dock))
  // Keep every starting tile occupied for this tick, even when its owner moves.
  const occupied = new Set(s.robots.map(r => String(r.at)))
  for (const r of s.robots) {
    if (r.job) open.delete(r.job)
    if (r.travelRemaining > 0) occupied.add(String(r.from))
  }

  for (const r of [...s.robots].sort((a, b) => a.id - b.id)) {
    if (r.travelRemaining > 0 || r.busy) continue
    const robot = r.id
    const cell = s.cells.find(c => c.id === r.job)
    let target = r.dock !== null ? docks[r.dock] : r.loaded ? cell?.at : warehouse
    if (r.dock === null && !r.job) {
      const empty = distance(r.at, warehouse)
      const options = s.cells.filter(c => open.has(c.id) && c.stock <= pallet).map(c => {
        const loaded = distance(warehouse, c.at)
        const reserve = Math.min(...docks.map(d => distance(c.at, d)))
        return {
          cell: c.id, cost: empty + 2 * loaded + reserve,
          score: bonus[c.id] - empty - loaded / 0.75
        }
      }).filter(o => o.cost <= r.battery).sort((a, b) => b.score - a.score)
      if (options.length) {
        const { cell } = options[0]
        events.push({ type: 'claim', robot, cell })
        open.delete(cell)
        continue
      }
      if (!open.size || r.battery >= 100) continue

      // Queue along the common approach. Reserving ahead of the fork can
      // strand a waiting robot in front of both reservation holders.
      const reachable = docks.map((at, index) => ({ index, cost: distance(r.at, at), at }))
        .filter(d => d.cost <= r.battery).sort((a, b) => a.cost - b.cost)
      const first = reachable[0]
      if (!first) continue
      const next = route(r.at, first.at)?.[0]
      if (next && reachable.length > 1 && reachable.every(d => route(r.at, d.at)?.[0] === next)) {
        target = first.at
      } else {
        const dock = reachable.find(d => !reserved.has(d.index))
        if (dock) {
          events.push({ type: 'reserveDock', robot, index: dock.index })
          reserved.add(dock.index)
        }
        continue
      }
    }
    const path = target && route(r.at, target)
    if (!path) continue
    if (path.length) {
      const to = path[0]
      if (!occupied.has(String(to)) && r.battery >= (r.loaded ? 2 : 1)) {
        occupied.add(String(to))
        events.push({ type: 'move', robot, to })
      }
    } else if (r.dock !== null) {
      events.push({ type: r.battery >= 100 ? 'releaseDock' : 'charge', robot })
    } else if (!r.loaded) {
      events.push({ type: 'startPickup', robot })
    } else if (cell && cell.stock <= pallet) {
      events.push({ type: 'startDelivery', robot })
    }
  }
  return events
}
