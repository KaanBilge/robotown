// Warehouse contracts, following Sude's reference layout. Hive dispatch only.
// The original cell contracts in contracts.ts stay until the app switches over.
//
// Coordinates are integer [x, y] tiles from the top left, y growing toward the
// south wall. One tile is one metre in the 3D view. Time is simulated seconds.

export type Tile = readonly [number, number]
export type Kind = 'parts' | 'electronics' | 'consumables' | 'tools'
export const kinds: readonly Kind[] = ['parts', 'electronics', 'consumables', 'tools']
export type RackId = 'A' | 'B' | 'C' | 'D'
export const racks: readonly RackId[] = ['A', 'B', 'C', 'D']

export const tick = 0.25
/** Every hand-off (pile, PAD, slot, ship, truck) takes one second, as today. */
export const transferSeconds = 1
export const shift = 300

/** Floor robot speed in tiles per second; carrying a box slows it to 75%. */
export const floorSpeed = 1
export const loadedFactor = 0.75
/** Rack robot: rail rows per second, and lift levels per second. */
export const railSpeed = 2
export const liftSpeed = 1

/**
 * Battery units. Costs per tile are set so that any job started at goCharge can
 * still be finished with enough left to reach a port.
 */
export const battery = { full: 100, goCharge: 20, leaveCharge: 90, chargePerSecond: 10, perTile: 0.2, perLoadedTile: 0.4 } as const

// ---------------------------------------------------------------- layout

/** A rack: 2 columns x `rows` rows x `levels` levels, with its own rail and PAD. */
export interface Rack {
  id: RackId
  /** x of the two slot columns, west to east. */
  columns: readonly [number, number]
  /** y of row 0 (north end) to the last row (south end, nearest the PAD). */
  rows: readonly [number, number]
  levels: number
  /** x of the blue robot's rail, east of the rack. */
  rail: number
  /** Hand-off PAD tile at the south end of the rail. */
  pad: Tile
  /** Spur tile where a red robot stands to use the PAD. */
  padService: Tile
}

export interface Zone {
  /** Spur tile a red robot stands on to be served. */
  service: Tile
  /** Footprint for drawing: top-left tile and size in tiles. */
  area: { at: Tile, size: Tile }
}

export interface WarehouseMap {
  width: number
  height: number
  /**
   * Every drivable tile. Lanes are two-way, keep right. Two robots may share a
   * lane tile only when they travel in opposite directions and both go straight
   * on. A robot that turns, or enters or leaves a spur, needs the tile to itself.
   * Spurs (PAD, pile and ship service tiles, ports, parking) hold one robot and
   * are destinations only: never route through them.
   */
  lanes: Tile[]
  racks: Rack[]
  /** Truck door: inbound boxes move straight to the pile, with no robot. */
  delivery: Pick<Zone, 'area'>
  /** Inventory pile: boxes waiting for a red robot. */
  pile: Zone
  /** Four charging ports, one robot each. */
  ports: Tile[]
  /** Bays for robots without a job, one each, so they never block a lane. */
  parking: Tile[]
  /**
   * Pack / ship: outbound boxes leave here. It has several conveyors, each with
   * its own service tile, because one spot cannot keep up with four racks.
   */
  ship: Pick<Zone, 'area'> & { services: Tile[] }
}

// ---------------------------------------------------------------- boxes

export interface Slot { rack: RackId, column: 0 | 1, row: number, level: number }

/** Where a box is right now. Exactly one place per box. */
export type Place =
  | { at: 'truck' }
  | { at: 'pile' }
  | { at: 'floor', robot: number }
  | { at: 'pad', rack: RackId }
  | { at: 'lift', rack: RackId }
  | { at: 'slot', slot: Slot }
  | { at: 'shipped', time: number }
  /** Fell somewhere it should not be. `point` is in metres, `since` in simulated seconds. */
  | { at: 'dropped', point: readonly [number, number], since: number }

export interface Box { id: number, kind: Kind, place: Place }

// ---------------------------------------------------------------- sensors

/** The yard cranes reach the truck, the pile and the floor around them, so they tidy up there. */
export function inYard(map: WarehouseMap, x: number, y: number) {
  const { at, size } = map.pile.area
  return x < at[0] + size[0] - 0.1 && y > at[1] - 0.7
}

/** Anything with a gripper: a pile crane, a rack robot by rack, or a floor robot's arm by ID. */
export type Machine = 'load' | 'unload' | RackId | number

/** What a box is physically resting on. */
export type Support =
  | { type: 'robot', id: number, centred: boolean }
  | { type: 'pad', rack: RackId, centred: boolean }
  | { type: 'slot', slot: Slot }
  | { type: 'held', by: Machine }
  | { type: 'pile' | 'truck' | 'ship' | 'floor' }

/**
 * What the sim can see of the physical world. Boxes slip and fall, so a transfer is
 * finished only when the sensors say so, and a box that is not where it should be
 * has been dropped. Without sensors the sim assumes every transfer works.
 */
export interface Sensors {
  /** Null while a box is moving through the air. */
  on(box: number): Support | null
  /** x, height and y (south) in metres. */
  where(box: number): readonly [number, number, number] | null
  /** The machine's gripper is empty-handed or holding still, back in its travel position. */
  ready(machine: Machine): boolean
}

// ---------------------------------------------------------------- orders

export type OrderStatus = 'open' | 'fetching' | 'onPad' | 'toShip' | 'shipped'
export interface Order {
  id: number
  kind: Kind
  created: number
  /** Box the Hive picked for this order, once one is chosen. */
  box: number | null
  status: OrderStatus
  shipped: number | null
}

// ---------------------------------------------------------------- robots

/** Hive jobs for red robots. Inbound: pile -> rack PAD. Outbound: rack PAD -> ship. */
export type FloorJob =
  | { type: 'inbound', box: number, rack: RackId }
  | { type: 'outbound', order: number, rack: RackId }
  /** Pick a dropped box up off the floor, then carry on with `then`. */
  | { type: 'recover', box: number, rack: RackId, then: Exclude<FloorJob, { type: 'recover' }> }

export interface FloorRobot {
  id: number
  at: Tile
  /** Tile left on the last move; equals `at` when not travelling. */
  from: Tile
  travelRemaining: number
  battery: number
  job: FloorJob | null
  /** Box id on the deck. */
  carrying: number | null
  /** Reserved charging port index. */
  port: number | null
  /** Service in progress; `carrying` changes only when it ends. */
  busy: 'pickup' | 'drop' | null
  /** Seconds the current service still needs at least. At 0 it ends once the sensors confirm it. */
  busyFor: number
}

/** Hive tasks for blue robots. Store: PAD -> slot. Fetch: slot -> PAD. */
export type RackTask =
  | { type: 'store', box: number, slot: Slot }
  | { type: 'fetch', box: number, order: number }

export interface RackRobot {
  /** One per rack, same letter: B1 serves rack A, and so on. */
  id: number
  rack: RackId
  /** Rail position as a row index; rows.length means parked at the PAD. */
  row: number
  fromRow: number
  /** Carriage height as a level index, 0 = floor. */
  level: number
  fromLevel: number
  travelRemaining: number
  task: RackTask | null
  carrying: number | null
  busy: 'take' | 'give' | null
  busyFor: number
  battery: number
}

// ---------------------------------------------------------------- snapshot

export interface WarehouseSnapshot {
  time: number
  map: WarehouseMap
  boxes: Box[]
  orders: Order[]
  floor: FloorRobot[]
  lifts: RackRobot[]
  /** Next truck arrival time and how many boxes it brings. */
  trucks: { at: number, boxes: Kind[] }[]
  metrics: {
    received: number
    stored: number
    shipped: number
    /** Sum of (shipped - created) over shipped orders; divide by shipped for the mean. */
    leadTime: number
    /** Orders not yet shipped. */
    backlog: number
    /** Seconds robots spent charging, summed. */
    charging: number
    /** Boxes dropped, boxes robots put back on track, and boxes staff had to return to the pile. */
    dropped: number
    recovered: number
    returned: number
  }
}

export type WarehouseCommand =
  | { type: 'reset' }
  /** Add a burst of orders now (the demo's "rush"). */
  | { type: 'surge', orders: number }
  /** Bring the next truck forward to now. */
  | { type: 'truck' }

// ---------------------------------------------------------------- planning

/**
 * Hive decisions for one tick. The Hive picks the rack and slot for every new
 * box, chooses which stored box fills each order (orders first), assigns jobs to
 * free robots and schedules charging so at most four robots charge at once.
 * It never moves a robot: the robots module turns jobs into events.
 */
export interface HivePlan {
  floor: { robot: number, job: FloorJob }[]
  lifts: { robot: number, task: RackTask }[]
  charge: { robot: number, port: number }[]
  /** Orders whose box was chosen this tick. */
  picks: { order: number, box: number }[]
}

/** Events the robots module emits; the factory validates and applies them in order. */
export type WarehouseEvent =
  | { robot: number, type: 'move', to: Tile }
  | { robot: number, type: 'startPickup' | 'startDrop' | 'pickup' | 'drop' }
  | { robot: number, type: 'charge' | 'releasePort' }
  | { lift: number, type: 'rail', to: number }
  | { lift: number, type: 'raise', to: number }
  | { lift: number, type: 'startTake' | 'startGive' | 'take' | 'give' }

export const sameTile = (a: Tile, b: Tile) => a[0] === b[0] && a[1] === b[1]
export const slotKey = (s: Slot) => `${s.rack}${s.column}:${s.row}:${s.level}`
