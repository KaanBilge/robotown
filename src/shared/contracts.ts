export const ids = ['A','B','C','D','E','F'] as const
export type CellId = typeof ids[number]
export type Mode = 'independent' | 'hive'
// Which Hive policy produced the bonuses. Label it honestly in the UI.
export type Policy = 'Rule-based' | 'Learned'
export type Tile = readonly [number, number]
export type Bonuses = Record<CellId, number>
export interface Cell {
  id: CellId
  part: 'red' | 'blue' | 'gold'
  at: Tile
  stock: number
  cycle: number
  progress: number
}
export interface Robot {
  id: number
  at: Tile
  battery: number
  job: CellId | null
  loaded: boolean
  dock: number | null
  travelRemaining: number
}
// A message one robot broadcasts to all others for one tick (owner: sude).
// claim: "I'm taking this cell"   path: "my next tiles"
// low: "battery low, need a dock" yield: "please move along" (tile = where)
// seen: "this cell is running low" (shared peer-to-peer when the Hive is off)
export type Message = { from: number } & (
  | { kind: 'claim', cell: CellId }
  | { kind: 'path', tiles: Tile[] }
  | { kind: 'low', battery: number }
  | { kind: 'yield', tile: Tile }
  | { kind: 'seen', cell: CellId, stock: number }
)
export interface Snapshot {
  time: number
  mode: Mode
  rushUntil: number
  map: { warehouse: Tile, docks: Tile[], lanes: Tile[] }
  cells: Cell[]
  robots: Robot[]
  requests: CellId[]
  metrics: { shortage: number, units: number }
  // Messages robots broadcast during the last tick. Factory clears and refills it each tick.
  messages: Message[]
  // Active Hive policy and its fleet-wide urgency multiplier (0, 1 or 2).
  policy: Policy
  multiplier: number
}
export type Command = { type: 'reset', mode: Mode, policy?: Policy, multiplier?: number } | { type: 'rush' | 'disconnect' }
export type Event = { robot: number } & (
  | { type: 'claim', cell: CellId }
  | { type: 'move', to: Tile }
  | { type: 'reserveDock', index: number }
  | { type: 'pickup' | 'deliver' | 'charge' | 'releaseDock' }
  | { type: 'say', message: Message }
)
export const tick = 0.25
export const pallet = 4
export const duration = 180
export function cycleSeconds(s: Snapshot, c: Cell) {
  return c.id === 'F' && s.time < s.rushUntil ? c.cycle / 2 : c.cycle
}
