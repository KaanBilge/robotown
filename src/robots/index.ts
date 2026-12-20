import type { Bonuses, Event, Snapshot, Tile } from '../shared/contracts.ts'

const distance = (a: Tile, b: Tile) => Math.abs(a[0]-b[0]) + Math.abs(a[1]-b[1])

// Starter dispatch only. Replace distance estimates with lane routes and add execution.
export function plan(s: Snapshot, bonus: Bonuses): Event[] {
  const open = new Set(s.requests)
  const events: Event[] = []
  for (const r of [...s.robots].sort((a,b) => a.id-b.id)) {
    if (r.job || r.dock !== null) continue
    const hub = s.map.warehouse
    const empty = distance(r.at,hub)
    const options = s.cells.filter(c => open.has(c.id)).map(c => {
      const loaded = distance(hub,c.at)
      const reserve = Math.min(...s.map.docks.map(d => distance(c.at,d)))
      return { cell: c.id, cost: empty + 2*loaded + reserve,
        score: bonus[c.id] - empty - loaded/0.75 }
    }).filter(o => o.cost <= r.battery).sort((a,b) => b.score-a.score)
    if (options.length) {
      const cell = options[0].cell
      events.push({ type: 'claim', robot: r.id, cell })
      open.delete(cell)
    }
  }
  return events
}
