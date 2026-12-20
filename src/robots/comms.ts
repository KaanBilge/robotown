import { cycleSeconds, ids, type Bonuses, type Event, type Message, type Snapshot, type Tile } from '../shared/contracts.ts'

// Robot-to-robot communication. Owner: sude.
//
// plan() calls talk() after deciding this tick's events. Each returned 'say'
// event is broadcast: the factory copies it into snapshot.messages, so every
// robot (and the view) can read it on the next tick through heard().
// Messages last one tick, so robots repeat anything that is still true.

// Switches for experiments. `peers`: when the Hive is silent (independent
// mode or disconnected), robots rank cells from each other's 'seen' reports.
// `claims`: announce claims, so the rail robot starts fetching early.
export const sharing = { peers: true, claims: true }

// How far a robot can see a cell's stock, in tiles.
export const sightRange = 2
// Cells at or below this many crates are reported as running low.
export const lowStock = 2

// What plan() decided this tick, for talk() to announce.
export interface Decisions {
  paths: Map<number, Tile[]>     // robot -> its next tiles
  low: Set<number>               // robots that need a dock and have no safe job
  yields: Map<number, Tile>      // robot -> tile it asked another robot to clear
}

export function talk(s: Snapshot, events: Event[], d: Decisions): Event[] {
  const out: Event[] = []
  const say = (robot: number, message: Message) => out.push({ type: 'say', robot, message })

  if (sharing.claims) for (const e of events) if (e.type === 'claim') say(e.robot, { from: e.robot, kind: 'claim', cell: e.cell })
  for (const [robot, tiles] of d.paths) if (tiles.length) say(robot, { from: robot, kind: 'path', tiles: tiles.slice(0, 3) })
  for (const robot of d.low) {
    const r = s.robots.find(r => r.id === robot)!
    say(robot, { from: robot, kind: 'low', battery: r.battery })
  }
  for (const [robot, tile] of d.yields) say(robot, { from: robot, kind: 'yield', tile })

  // Each robot reports low cells it can see.
  if (sharing.peers) for (const r of s.robots) for (const c of s.cells) {
    const distance = Math.abs(c.at[0] - r.at[0]) + Math.abs(c.at[1] - r.at[1])
    if (distance <= sightRange && c.stock <= lowStock) say(r.id, { from: r.id, kind: 'seen', cell: c.id, stock: c.stock })
  }
  return out
}

// Messages from other robots during the last tick.
export function heard(s: Snapshot, robot: number): Message[] {
  return s.messages.filter(m => m.from !== robot)
}

// How many robots said last tick that they are waiting for a dock.
export function waitingForDock(s: Snapshot) {
  return new Set(s.messages.filter(m => m.kind === 'low').map(m => m.from)).size
}

// Urgency built from peers' 'seen' reports, the same rule the Hive uses but
// only for cells some robot actually saw. Used while the Hive is silent.
export function peerBonuses(s: Snapshot): Bonuses {
  const result = Object.fromEntries(ids.map(id => [id, 0])) as Bonuses
  if (!sharing.peers) return result
  for (const m of s.messages) if (m.kind === 'seen') {
    const c = s.cells.find(c => c.id === m.cell)!
    result[m.cell] = Math.max(result[m.cell], Math.max(0, 30 - m.stock * cycleSeconds(s, c)))
  }
  return result
}
