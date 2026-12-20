import type { Snapshot, Tile } from '../shared/contracts.ts'

export const sameTile = (a: Tile, b: Tile) => a[0] === b[0] && a[1] === b[1]

// One-way traffic. Two-way single-tile aisles let robots meet head-on and
// jam, so every aisle segment between junctions has one direction. Robots
// leave the warehouse along the north wall, go down a side wall, come back
// along the middle row or the south wall (past the docks) and return up the
// centre aisle. Chosen by simulating every orientation of the sample map and
// keeping the one with the most completed units that keeps batteries safe.
// Segments are named by row (y) or column (x) and which half they lie in;
// +1 means towards larger x or y. Segments not listed stay two-way.
export const oneWay: Record<string, 1 | -1> = {
  y0L: -1, y0R: 1, y4L: -1, y4R: -1, y8L: 1, y8R: -1,
  x0T: 1, x0B: 1, x6T: -1, x6B: -1, x12T: 1, x12B: 1,
}
const midX = 6, midY = 4

export function allowed(from: Tile, to: Tile) {
  const horizontal = from[1] === to[1]
  const segment = horizontal
    ? `y${from[1]}${Math.min(from[0], to[0]) < midX ? 'L' : 'R'}`
    : `x${from[0]}${Math.min(from[1], to[1]) < midY ? 'T' : 'B'}`
  const direction = oneWay[segment]
  const sign = horizontal ? Math.sign(to[0] - from[0]) : Math.sign(to[1] - from[1])
  return direction === undefined || direction === sign
}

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

function buildRoutes(map: Snapshot['map']) {
  const tiles = new Map(map.lanes.map(tile => [String(tile), tile]))
  const exits = new Map<Tile, Tile[]>()
  const steps: Tile[] = [[1,0],[-1,0],[0,1],[0,-1]]
  for (const tile of map.lanes) {
    const neighbors: Tile[] = []
    for (const [dx,dy] of steps) {
      const next = tiles.get(String([tile[0]+dx,tile[1]+dy]))
      if (next && allowed(tile,next)) neighbors.push(next)
    }
    exits.set(tile,neighbors)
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
