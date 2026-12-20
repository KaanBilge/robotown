import test from 'node:test'
import assert from 'node:assert/strict'
import { sample } from '../src/shared/fixture.ts'
import { apply, runShift, step } from '../src/factory/index.ts'

// Feeds one scripted event per tick to a single robot, waiting out its travel time.
function script(robot, events) {
  const queue = events.map(e => ({ robot, ...e }))
  return s => {
    const r = s.robots.find(r => r.id === robot)
    return queue.length && r.travelRemaining === 0 ? [queue.shift()] : []
  }
}
const moves = tiles => tiles.map(to => ({ type: 'move', to }))

test('a scripted claim, pickup and delivery restarts a stopped cell', () => {
  const s = sample('independent')
  s.cells[4].stock = 0
  const planner = script(3, [
    { type: 'claim', cell: 'E' },
    ...moves([[6,3],[6,2],[6,1],[6,0]]),
    { type: 'pickup' },
    ...moves([[6,1],[6,2],[6,3],[6,4],[5,4]]),
    { type: 'deliver' }
  ])
  const robot = s.robots[2], cell = s.cells[4]
  let rejected = 0

  rejected += step(s,planner).length
  assert.equal(robot.job,'E')
  assert.ok(!s.requests.includes('E'))

  while (cell.stock === 0 && s.time < 30) rejected += step(s,planner).length
  assert.equal(rejected,0)
  assert.equal(robot.job,null)
  assert.equal(robot.loaded,false)
  assert.deepEqual(robot.at,[5,4])
  assert.equal(robot.battery,100 - 4 - 2*5)
  assert.ok(s.requests.includes('E'))

  // Four empty tiles at 1 s each, then five loaded tiles at 1.5 s each on a 0.25 s tick.
  const stopped = s.metrics.shortage
  assert.ok(stopped > 11 && stopped < 13, `E was stopped for ${stopped}s`)
  for (let i=0;i<8;i++) step(s,planner)
  assert.equal(s.metrics.shortage,stopped)
  assert.ok(cell.progress > 0)
})

test('illegal events are rejected with a reason and change nothing', () => {
  const cases = [
    ['unknown robot', s => {}, { type: 'pickup', robot: 9 }],
    ['robot already has a job', s => { s.robots[0].job = 'A' }, { type: 'claim', robot: 1, cell: 'B' }],
    ['request is not open', s => { s.requests = ['A'] }, { type: 'claim', robot: 1, cell: 'B' }],
    ['still travelling', s => { s.robots[0].travelRemaining = 0.5 }, { type: 'move', robot: 1, to: [3,4] }],
    ['not an adjacent tile', s => {}, { type: 'move', robot: 1, to: [4,4] }],
    ['not an adjacent tile', s => {}, { type: 'move', robot: 1, to: [2,4] }],
    ['not a lane tile', s => {}, { type: 'move', robot: 1, to: [2,3] }],
    ['tile occupied', s => { s.robots[1].at = [3,4] }, { type: 'move', robot: 1, to: [3,4] }],
    ['battery too low', s => { Object.assign(s.robots[0],{ battery: 1, loaded: true }) }, { type: 'move', robot: 1, to: [3,4] }],
    ['no claimed job', s => { s.robots[0].at = [6,0] }, { type: 'pickup', robot: 1 }],
    ['not at the warehouse', s => { s.robots[0].job = 'A' }, { type: 'pickup', robot: 1 }],
    ['already loaded', s => { Object.assign(s.robots[0],{ job: 'A', loaded: true, at: [6,0] }) }, { type: 'pickup', robot: 1 }],
    ['no claimed job', s => { s.robots[0].loaded = true }, { type: 'deliver', robot: 1 }],
    ['not loaded', s => { Object.assign(s.robots[0],{ job: 'D' }) }, { type: 'deliver', robot: 1 }],
    ['not at the cell', s => { Object.assign(s.robots[0],{ job: 'A', loaded: true }) }, { type: 'deliver', robot: 1 }],
    ['cell has no free slot', s => { s.cells[3].stock = 5; Object.assign(s.robots[0],{ job: 'D', loaded: true }) }, { type: 'deliver', robot: 1 }],
    ['unknown dock', s => {}, { type: 'reserveDock', robot: 1, index: 2 }],
    ['dock taken', s => { s.robots[1].dock = 0 }, { type: 'reserveDock', robot: 1, index: 0 }],
    ['robot already holds a dock', s => { s.robots[0].dock = 1 }, { type: 'reserveDock', robot: 1, index: 0 }],
    ['no dock reserved', s => {}, { type: 'releaseDock', robot: 1 }],
    ['no dock reserved', s => {}, { type: 'charge', robot: 1 }],
    ['not at the reserved dock', s => { s.robots[0].dock = 0 }, { type: 'charge', robot: 1 }]
  ]
  for (const [reason, arrange, event] of cases) {
    const s = sample()
    arrange(s)
    const before = structuredClone(s)
    assert.deepEqual(apply(s,[event]),[{ event, reason }])
    assert.deepEqual(s,before,reason)
  }
})

test('robots cannot swap tiles but can follow into a tile vacated this tick', () => {
  const s = sample()
  s.robots[1].at = [3,4]
  const swap = apply(s,[{ type: 'move', robot: 1, to: [3,4] },{ type: 'move', robot: 2, to: [2,4] }])
  assert.deepEqual(swap.map(r => r.reason),['tile occupied','tile occupied'])
  // Events apply in order, so the follower is refused until the leader has moved.
  const early = apply(s,[{ type: 'move', robot: 1, to: [3,4] },{ type: 'move', robot: 2, to: [4,4] }])
  assert.deepEqual(early.map(r => r.reason),['tile occupied'])
  assert.deepEqual(apply(s,[{ type: 'move', robot: 1, to: [3,4] }]),[])
  assert.deepEqual(s.robots.map(r => r.at),[[3,4],[4,4],[6,4],[8,4]])
})

test('a robot reserves a dock, charges there and releases it', () => {
  const s = sample()
  Object.assign(s.robots[0],{ at: [2,8], battery: 40 })
  assert.deepEqual(apply(s,[
    { type: 'reserveDock', robot: 1, index: 0 },
    { type: 'charge', robot: 1 },
    { type: 'reserveDock', robot: 2, index: 0 },
    { type: 'reserveDock', robot: 2, index: 1 },
    { type: 'releaseDock', robot: 1 }
  ]).map(r => r.reason),['dock taken'])
  assert.equal(s.robots[0].battery,42.5)
  assert.equal(s.robots[0].dock,null)
  assert.equal(s.robots[1].dock,1)
  s.robots[0].battery = 99
  apply(s,[{ type: 'reserveDock', robot: 1, index: 0 },{ type: 'charge', robot: 1 }])
  assert.equal(s.robots[0].battery,100)
})

test('a headless shift runs all 720 ticks and repeats exactly', () => {
  const idle = { planner: () => [] }
  const first = runShift('independent',idle)
  assert.deepEqual(first,runShift('independent',idle))
  // Unsupplied cells finish their 24 starting crates, then stop at 20, 28, 36, 24, 32 and 40 s.
  assert.deepEqual(first,{ mode: 'independent', shortage: 900, units: 24, rejected: 0 })

  const starved = runShift('independent',{ ...idle, setup: s => { s.cells[5].stock = 0 } })
  assert.deepEqual(starved,{ mode: 'independent', shortage: 940, units: 20, rejected: 0 })

  for (const mode of ['independent','hive'])
    assert.deepEqual(runShift(mode),runShift(mode))
})
