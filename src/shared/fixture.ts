import { ids, pallet, schedules, type Mode, type Snapshot, type Tile } from './contracts.ts'

// Six robots and four charging docks, with the original cycle times of 5, 7, 9, 6, 8
// and 10 s. At the slower 1.5x times six robots meet all demand and the Hive changes
// nothing; at these times the Hive cuts shortage (309.5 vs 329 cell-seconds). Re-run
// the comparison after any change to the planner, robots or travel speed.
export function sample(mode: Mode = 'hive'): Snapshot {
  const lanes: Tile[] = []
  for (let y = 0; y <= 8; y++)
    for (let x = 0; x <= 12; x++)
      if (x === 0 || x === 12 || x === 6 || y % 4 === 0) lanes.push([x,y])
  return {
    mode, time: 0, rushUntil: 0,
    map: { warehouse: [6,0], docks: [[2,8],[4,8],[8,8],[10,8]], lanes },
    cells: ids.map((id,i) => ({
      id, part: (['red','blue','gold'] as const)[i%3],
      at: [[2,5,10][i%3], i < 3 ? 0 : 4],
      stock: pallet, cycle: [5,7,9,6,8,10][i], progress: 0
    })),
    robots: [1,2,3,4,5,6].map(id => ({
      id, at: [id*2,4], from: [id*2,4], busy: null, busyFor: 0,
      battery: 100, job: null, loaded: false,
      dock: null, travelRemaining: 0, palletReadyAt: null
    })),
    requests: [...ids], metrics: { shortage: 0, units: 0, deliveries: 0 },
    messages: [], policy: 'Rule-based', multiplier: 1, schedule: { ...schedules.standard }, railFreeAt: 0, rays: {}
  }
}
