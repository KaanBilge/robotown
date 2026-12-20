import type { Ray, Robot, Snapshot, Tile } from '../shared/contracts.ts'

// Sensing. Owner: sude.
//
// Each robot casts short rays along the lane grid in the four directions.
// A ray stops at the first robot it meets, or where the lane ends (a wall).
// The planner learns where other robots are only from these hits; it never
// reads other robots' positions from the snapshot.

// How many tiles a ray reaches.
export const rayRange = 3
const directions: Tile[] = [[1,0],[-1,0],[0,1],[0,-1]]

// Tiles a robot physically covers: where it is, and where it is coming from mid-move.
function body(r: Robot): string[] {
  const tiles = [`${r.at[0]},${r.at[1]}`]
  if (r.travelRemaining > 0) tiles.push(`${r.from[0]},${r.from[1]}`)
  return tiles
}

// The world's sensor model: what one robot's rays hit right now.
export function castRays(s: Snapshot, r: Robot): Ray[] {
  const lanes = new Set(s.map.lanes.map(t => `${t[0]},${t[1]}`))
  const others = new Map<string, number>()
  for (const o of s.robots) if (o.id !== r.id) for (const t of body(o)) others.set(t, o.id)
  return directions.map(dir => {
    for (let d = 1; d <= rayRange; d++) {
      const t: Tile = [r.at[0] + dir[0] * d, r.at[1] + dir[1] * d]
      const k = `${t[0]},${t[1]}`
      if (!lanes.has(k)) return { dir, range: d - 1, hit: null, robot: null }
      if (others.has(k)) return { dir, range: d, hit: t, robot: others.get(k)! }
    }
    return { dir, range: rayRange, hit: null, robot: null }
  })
}

// Every robot's rays, keyed by robot ID, for the snapshot and the 3D view.
export function sense(s: Snapshot): Record<number, Ray[]> {
  return Object.fromEntries(s.robots.map(r => [r.id, castRays(s, r)]))
}

// Tiles the fleet knows are taken: each robot's own body plus everything its
// rays hit. Robots share their hits, so a tile any robot can see is known.
export function seenOccupied(s: Snapshot): Set<string> {
  const seen = new Set<string>()
  for (const r of s.robots) {
    for (const t of body(r)) seen.add(t)
    for (const ray of castRays(s, r)) if (ray.hit) seen.add(`${ray.hit[0]},${ray.hit[1]}`)
  }
  return seen
}
