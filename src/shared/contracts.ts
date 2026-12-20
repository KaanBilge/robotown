export const ids = ['A','B','C','D','E','F'] as const
export type CellId = typeof ids[number]
export type Mode = 'independent' | 'hive'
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
  from: Tile
  busy: 'pickup' | 'deliver' | null
  busyFor: number
  battery: number
  job: CellId | null
  loaded: boolean
  dock: number | null
  travelRemaining: number
  // Seconds by which the last move finished before its tick ended. Spent by a move on the next tick.
  travelCredit: number
}
export interface Snapshot {
  time: number
  mode: Mode
  rushUntil: number
  map: { warehouse: Tile, docks: Tile[], lanes: Tile[] }
  cells: Cell[]
  robots: Robot[]
  requests: CellId[]
  metrics: { shortage: number, units: number, deliveries: number }
}
export type Command = { type: 'reset', mode: Mode } | { type: 'rush' | 'disconnect' }
export type Event = { robot: number } & (
  | { type: 'claim', cell: CellId }
  | { type: 'move', to: Tile }
  | { type: 'reserveDock', index: number }
  | { type: 'startPickup' | 'startDelivery' }
  | { type: 'pickup' | 'deliver' | 'charge' | 'releaseDock' }
)
// An event the factory refused, with the rule it broke. State is unchanged by it.
export interface Rejection { event: Event, reason: string }
// Totals of one finished shift. `rejected` counts refused events over the whole run.
export interface Result { mode: Mode, shortage: number, units: number, deliveries: number, rejected: number }
export const tick = 0.25
export const transferSeconds = 1
export const pallet = 4
export const duration = 180
export function cycleSeconds(s: Snapshot, c: Cell) {
  return c.id === 'F' && s.time < s.rushUntil ? c.cycle / 2 : c.cycle
}
