import type { Snapshot, Tile } from '../shared/contracts.ts'

export const sameTile = (a: Tile, b: Tile) => a[0] === b[0] && a[1] === b[1]

// The layout is fixed for a shift. Reset replaces the map and its route cache.
const layouts = new WeakMap<Snapshot['map'], ReturnType<typeof buildRoutes>>()
export function traffic(map: Snapshot['map']) {
  let layout = layouts.get(map)
  if (!layout) {
    layout = buildRoutes(map)
    layouts.set(map, layout)
  }
  return layout
}

// Both loops leave the central junction along the spine. The outside
// aisles feed back to the middle row. Keep the floor markings in sync.
function buildRoutes(map: Snapshot['map']) {
  const [spine, north] = map.warehouse
  const south = Math.max(...map.lanes.map(([, y]) => y))
  const middle = (north + south) / 2
  const tiles = new Map(map.lanes.map(tile => [String(tile), tile]))
  const exits = new Map<Tile, Tile[]>()
  for (const tile of map.lanes) {
    const [x, y] = tile
    const neighbors: Tile[] = []
    for (const dx of [-1, 1]) {
      const next = tiles.get(String([x + dx, y]))
      if (next && (y === middle ? dx * (spine - x) > 0 : dx * (x - spine) >= 0))
        neighbors.push(next)
    }
    for (const dy of [-1, 1]) {
      const next = tiles.get(String([x, y + dy]))
      if (next && (x === spine ? dy * (y - middle) >= 0 : dy * (middle - y) > 0))
        neighbors.push(next)
    }
    exits.set(tile, neighbors)
  }

  // Breadth-first paths include the destination, excluding the starting tile.
  const paths = new Map<Tile, Map<Tile, Tile[]>>()
  function route(from: Tile, to: Tile): Tile[] | undefined {
    const start = tiles.get(String(from)), end = tiles.get(String(to))
    if (!start || !end) return
    if (!paths.has(start)) {
      const found = new Map<Tile, Tile[]>([[start, []]])
      for (const [at, path] of found) {
        for (const next of exits.get(at)!) {
          if (!found.has(next)) found.set(next, [...path, next])
        }
      }
      paths.set(start, found)
    }
    return paths.get(start)!.get(end)
  }
  return { exits, route }
}
