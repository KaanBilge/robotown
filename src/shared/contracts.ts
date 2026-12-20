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
  from: Tile
  busy: 'pickup' | 'deliver' | null
  busyFor: number
  battery: number
  job: CellId | null
  loaded: boolean
  dock: number | null
  travelRemaining: number
  // When the rail robot will have this robot's pallet on the pickup slot; null until it starts fetching.
  palletReadyAt: number | null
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
// One sensor ray: direction, tiles it reached, and the robot it hit (if any).
// A ray with no hit stopped at a wall or at its full range.
export interface Ray { dir: Tile, range: number, hit: Tile | null, robot: number | null }
export interface Snapshot {
  time: number
  mode: Mode
  rushUntil: number
  map: { warehouse: Tile, docks: Tile[], lanes: Tile[] }
  cells: Cell[]
  robots: Robot[]
  requests: CellId[]
  metrics: { shortage: number, units: number, deliveries: number }
  // Messages robots broadcast during the last tick. Factory clears and refills it each tick.
  messages: Message[]
  // Active Hive policy and its fleet-wide urgency multiplier (0, 1 or 2).
  policy: Policy
  multiplier: number
  // The demand surge this shift runs. Reset installs it. Defaults to schedules.standard.
  schedule: Schedule
  // When the warehouse rail robot finishes its current fetch. It fetches one pallet at a time.
  railFreeAt: number
  // Each robot's sensor rays after the last tick, keyed by robot ID (for the 3D view).
  rays: Record<number, Ray[]>
}
// One demand surge per shift: `cell` consumes at double rate from `rushAt` for `rushFor` seconds.
export interface Schedule { rushAt: number, rushFor: number, cell: CellId }
// `standard` is the demo shift. Train on `training` and report results on `evaluation`,
// so a learned policy is never scored on the surge it was tuned on.
export const schedules = {
  standard: { rushAt: 60, rushFor: 45, cell: 'F' },
  training: { rushAt: 30, rushFor: 60, cell: 'D' },
  evaluation: { rushAt: 90, rushFor: 45, cell: 'B' }
} satisfies Record<string, Schedule>
export type Command =
  | { type: 'reset', mode: Mode, policy?: Policy, multiplier?: number, schedule?: Schedule }
  | { type: 'rush' | 'disconnect' }
export type Event = { robot: number } & (
  | { type: 'claim', cell: CellId }
  | { type: 'move', to: Tile }
  | { type: 'reserveDock', index: number }
  | { type: 'startPickup' | 'startDelivery' }
  | { type: 'pickup' | 'deliver' | 'charge' | 'releaseDock' }
  | { type: 'say', message: Message }
)
// An event the factory refused, with the rule it broke. State is unchanged by it.
export interface Rejection { event: Event, reason: string }
// Totals of one finished shift. `mode` is the mode it started in. `rejected` counts
// refused events over the whole run.
export interface Result {
  mode: Mode
  policy: Policy
  multiplier: number
  shortage: number
  units: number
  deliveries: number
  rejected: number
}
export const tick = 0.25
export const transferSeconds = 1
// Seconds the rail robot needs to bring a pallet down from the upper racks.
export const fetchSeconds = 3
export const pallet = 4
export const duration = 180
export function cycleSeconds(s: Snapshot, c: Cell) {
  return c.id === s.schedule.cell && s.time < s.rushUntil ? c.cycle / 2 : c.cycle
}

// The shifts the browser can start, as the options each one sends with reset.
// Learned uses the multiplier that `npm run train` picks.
export const shifts = {
  hive: { mode: 'hive', policy: 'Rule-based', multiplier: 1 },
  learned: { mode: 'hive', policy: 'Learned', multiplier: 2 },
  independent: { mode: 'independent' }
} as const
export type Shift = keyof typeof shifts

// The policy only counts while the Hive is guiding robots, so it drops off on disconnect.
export const shiftLabel = (s: Pick<Snapshot, 'mode' | 'policy'>) =>
  s.mode === 'hive' ? `${s.policy} Hive` : 'Independent'
