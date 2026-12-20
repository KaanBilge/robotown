import { ids, pallet, schedules, type Mode, type Snapshot, type Tile } from './contracts.ts'

// Cycle times are 1.5 times the original 5, 7, 9, 6, 8 and 10 s. Four robots then meet
// roughly 70% of demand, where the Hive reduced shortage most in matched runs. At the
// original times independent dispatch did better. Re-run the comparison after any
// change to the planner or to travel speed, because the best point moves with both.
export function sample(mode: Mode = 'hive'): Snapshot {
  const lanes: Tile[] = []
  for (let y = 0; y <= 8; y++)
    for (let x = 0; x <= 12; x++)
      if (x === 0 || x === 12 || x === 6 || y % 4 === 0) lanes.push([x,y])
  return {
    mode, time: 0, rushUntil: 0,
    map: { warehouse: [6,0], docks: [[2,8],[10,8]], lanes },
    cells: ids.map((id,i) => ({
      id, part: (['red','blue','gold'] as const)[i%3],
      at: [[2,5,10][i%3], i < 3 ? 0 : 4],
      stock: pallet, cycle: [7.5,10.5,13.5,9,12,15][i], progress: 0
    })),
    robots: [1,2,3,4].map(id => ({
      id, at: [id*2,4], from: [id*2,4], busy: null, busyFor: 0,
      battery: 100, job: null, loaded: false,
      dock: null, travelRemaining: 0
    })),
    requests: [...ids], metrics: { shortage: 0, units: 0, deliveries: 0 },
    messages: [], policy: 'Rule-based', multiplier: 1, schedule: { ...schedules.standard }
  }
}
