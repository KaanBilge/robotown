import test from 'node:test'
import assert from 'node:assert/strict'
import { sample } from '../src/shared/fixture.ts'
import { apply, command, step } from '../src/factory/index.ts'
import { runShift } from '../src/factory/run.ts'
import { cycleSeconds, schedules } from '../src/shared/contracts.ts'

// Feeds one scripted event per tick to a single robot, waiting out travel and transfers.
function script(robot, events) {
  const queue = events.map(e => ({ robot, ...e }))
  return s => {
    const r = s.robots.find(r => r.id === robot)
    return queue.length && r.travelRemaining === 0 && !r.busy ? [queue.shift()] : []
  }
}
const moves = tiles => tiles.map(to => ({ type: 'move', to }))

test('a scripted claim, pickup and delivery restarts a stopped cell', () => {
  const s = sample('independent')
  s.cells[0].stock = 0
  const planner = script(3, [
    { type: 'claim', cell: 'A' },
    ...moves([[6,3],[6,2],[6,1],[6,0]]),
    { type: 'startPickup' },
    ...moves([[5,0],[4,0],[3,0],[2,0]]),
    { type: 'startDelivery' }
  ])
  const robot = s.robots[2], cell = s.cells[0]
  robot.palletReadyAt = 0 // the rail robot already has the pallet down
  let rejected = 0

  rejected += step(s,planner).length
  assert.equal(robot.job,'A')
  assert.ok(!s.requests.includes('A'))

  while (cell.stock === 0 && s.time < 30) rejected += step(s,planner).length
  assert.equal(rejected,0)
  assert.equal(robot.job,null)
  assert.equal(robot.loaded,false)
  assert.deepEqual(robot.at,[2,0])
  assert.equal(robot.battery,100 - 4 - 2*4)
  assert.equal(s.metrics.deliveries,1)
  assert.ok(s.requests.includes('A'))

  // One tick to claim, 4 s empty, a tick to start the 1 s pickup, four loaded tiles at
  // 1.5 s each and a 1 s unload.
  const stopped = s.metrics.shortage
  assert.equal(stopped,0.25 + 4 + 1.25 + 6 + 1)
  for (let i=0;i<8;i++) step(s,planner)
  assert.equal(s.metrics.shortage,stopped)
  assert.ok(cell.progress > 0)
})

test('a loaded tile takes 1.5 s and an empty one 1 s', () => {
  for (const [loaded, seconds, battery] of [[true,4.5,94],[false,3,97]]) {
    const s = sample()
    const robot = s.robots[2]
    Object.assign(robot,{ at: [6,0], from: [6,0], loaded })
    const planner = script(3,moves([[5,0],[4,0],[3,0]]))
    do step(s,planner)
    while (robot.travelRemaining > 0 || String(robot.at) !== '3,0')
    assert.equal(s.time,seconds)
    assert.equal(robot.battery,battery)
  }
})

test('illegal events are rejected with a reason and change nothing', () => {
  const set = (robot, values) => s => { Object.assign(s.robots[robot-1],values) }
  const cases = [
    ['unknown robot', s => {}, { type: 'pickup', robot: 9 }],
    ['still travelling', set(1,{ travelRemaining: 0.5 }), { type: 'claim', robot: 1, cell: 'B' }],
    ['transfer in progress', set(1,{ busy: 'pickup', busyFor: 0.5 }), { type: 'move', robot: 1, to: [1,4] }],
    ['transfer in progress', set(1,{ busy: 'pickup', busyFor: 0.5 }), { type: 'pickup', robot: 1 }],
    ['robot already has a job', set(1,{ job: 'A' }), { type: 'claim', robot: 1, cell: 'B' }],
    ['robot holds a dock', set(1,{ dock: 0 }), { type: 'claim', robot: 1, cell: 'B' }],
    ['request is not open', s => { s.requests = ['A'] }, { type: 'claim', robot: 1, cell: 'B' }],
    ['not the next tile along a lane', s => {}, { type: 'move', robot: 1, to: [4,4] }],
    ['not the next tile along a lane', s => {}, { type: 'move', robot: 1, to: [2,4] }],
    ['not the next tile along a lane', s => {}, { type: 'move', robot: 1, to: [2,3] }],
    ['not the next tile along a lane', s => {}, { type: 'move', robot: 1, to: [3,4] }],
    ['tile occupied', set(2,{ at: [1,4] }), { type: 'move', robot: 1, to: [1,4] }],
    ['tile occupied', set(2,{ at: [0,4], from: [1,4], travelRemaining: 0.5 }), { type: 'move', robot: 1, to: [1,4] }],
    ['battery too low', set(1,{ battery: 1, loaded: true }), { type: 'move', robot: 1, to: [1,4] }],
    ['no claimed job', set(1,{ at: [6,0] }), { type: 'pickup', robot: 1 }],
    ['not at the warehouse', set(1,{ job: 'A' }), { type: 'pickup', robot: 1 }],
    ['not at the warehouse', set(1,{ job: 'A' }), { type: 'startPickup', robot: 1 }],
    ['already loaded', set(1,{ job: 'A', loaded: true, at: [6,0] }), { type: 'pickup', robot: 1 }],
    ['no claimed job', set(1,{ loaded: true }), { type: 'deliver', robot: 1 }],
    ['not loaded', set(1,{ job: 'D' }), { type: 'deliver', robot: 1 }],
    ['not at the cell', set(1,{ job: 'A', loaded: true }), { type: 'deliver', robot: 1 }],
    ['not at the cell', set(1,{ job: 'A', loaded: true }), { type: 'startDelivery', robot: 1 }],
    ['cell has no free slot', s => { s.cells[3].stock = 5; set(1,{ job: 'D', loaded: true })(s) }, { type: 'deliver', robot: 1 }],
    ['robot has a job', set(1,{ job: 'A' }), { type: 'reserveDock', robot: 1, index: 0 }],
    ['unknown dock', s => {}, { type: 'reserveDock', robot: 1, index: 9 }],
    ['dock taken', set(2,{ dock: 0 }), { type: 'reserveDock', robot: 1, index: 0 }],
    ['robot already holds a dock', set(1,{ dock: 1 }), { type: 'reserveDock', robot: 1, index: 0 }],
    ['no dock reserved', s => {}, { type: 'releaseDock', robot: 1 }],
    ['not at the reserved dock', set(1,{ dock: 0 }), { type: 'releaseDock', robot: 1 }],
    ['not charged enough to leave', set(1,{ dock: 0, at: [2,8], battery: 50 }), { type: 'releaseDock', robot: 1 }],
    ['no dock reserved', s => {}, { type: 'charge', robot: 1 }],
    ['not at the reserved dock', set(1,{ dock: 0 }), { type: 'charge', robot: 1 }]
  ]
  for (const [reason, arrange, event] of cases) {
    const s = sample()
    arrange(s)
    const before = structuredClone(s)
    assert.deepEqual(apply(s,[event]),[{ event, reason }])
    assert.deepEqual(s,before,reason)
  }
})

test('a tile stays occupied until the robot on it has finished leaving', () => {
  const s = sample()
  const [first, second] = s.robots
  // The middle row runs west, so robot 2 leads from [1,4] and robot 1 follows from [2,4].
  second.at = second.from = [1,4]
  const follow = { type: 'move', robot: 1, to: [1,4] }
  const reasons = events => apply(s,events).map(r => r.reason)
  assert.deepEqual(reasons([follow,{ type: 'move', robot: 2, to: [2,4] }]),
    ['tile occupied','not the next tile along a lane'])
  assert.deepEqual(reasons([{ type: 'move', robot: 2, to: [0,4] },follow]),['tile occupied'])
  assert.deepEqual(reasons([follow]),['tile occupied'])
  second.travelRemaining = 0
  assert.deepEqual(reasons([follow]),[])
  assert.deepEqual(first.at,[1,4])
  assert.deepEqual(first.from,[2,4])
})

test('a robot reserves a dock, charges there and releases it once charged enough', () => {
  const s = sample()
  Object.assign(s.robots[0],{ at: [2,8], battery: 40 })
  assert.deepEqual(apply(s,[
    { type: 'reserveDock', robot: 1, index: 0 },
    { type: 'charge', robot: 1 },
    { type: 'reserveDock', robot: 2, index: 0 },
    { type: 'reserveDock', robot: 2, index: 1 },
    { type: 'releaseDock', robot: 1 }
  ]).map(r => r.reason),['dock taken','not charged enough to leave'])
  assert.equal(s.robots[0].battery,42.5)
  assert.equal(s.robots[1].dock,1)
  s.robots[0].battery = 99
  assert.deepEqual(apply(s,[{ type: 'charge', robot: 1 },{ type: 'releaseDock', robot: 1 }]),[])
  assert.equal(s.robots[0].battery,100)
  assert.equal(s.robots[0].dock,null)
})

test('a robot may leave its dock at 60, or hand it to a robot already waiting there', () => {
  const s = sample()
  const [holder,, sitter] = s.robots
  Object.assign(holder,{ at: [2,8], dock: 0, battery: 59.5 })
  const release = { type: 'releaseDock', robot: 1 }
  assert.deepEqual(apply(s,[release]).map(r => r.reason),['not charged enough to leave'])
  holder.battery = 60
  assert.deepEqual(apply(s,[release]),[])

  // The holder is still far away while another low robot already sits on the dock.
  Object.assign(holder,{ at: [2,4], dock: 0, battery: 30 })
  assert.deepEqual(apply(s,[release]).map(r => r.reason),['not at the reserved dock'])
  Object.assign(sitter,{ at: [2,8], battery: 50 })
  assert.deepEqual(apply(s,[release,{ type: 'reserveDock', robot: 3, index: 0 }]),[])
  assert.equal(holder.dock,null)
  assert.equal(sitter.dock,0)
})

test('a headless shift runs all 720 ticks and repeats exactly', () => {
  const idle = { mode: 'independent', planner: () => [] }
  const totals = { mode: 'independent', policy: 'Rule-based', multiplier: 1, deliveries: 0, rejected: 0 }
  const first = runShift(idle)
  assert.deepEqual(first,runShift(idle))
  // Unsupplied cells finish their 24 starting crates, then stop at 20, 28, 36, 24, 32 and 40 s.
  assert.deepEqual(first,{ ...totals, shortage: 900, units: 24 })

  const starved = runShift({ ...idle, setup: s => { s.cells[5].stock = 0 } })
  assert.deepEqual(starved,{ ...totals, shortage: 940, units: 20 })

  for (const mode of ['independent','hive']) {
    const result = runShift({ mode })
    assert.deepEqual(result,runShift({ mode }))
    assert.equal(result.rejected,0)
    assert.ok(result.deliveries > 0)
    assert.ok(result.shortage < first.shortage)
  }
})

test('a demand schedule moves the rush to another cell and time', () => {
  const idle = () => []
  const s = sample()
  command(s,{ type: 'reset', mode: 'hive', schedule: schedules.evaluation })
  assert.deepEqual(s.schedule,schedules.evaluation)
  while (s.time < 60.25) step(s,idle)
  assert.equal(s.rushUntil,0)
  while (s.time < 90.25) step(s,idle)
  assert.equal(s.rushUntil,135)
  const [a, b] = s.cells
  assert.equal(cycleSeconds(s,b),b.cycle/2)
  assert.equal(cycleSeconds(s,a),a.cycle)

  // A reset without a schedule returns to the standard one.
  command(s,{ type: 'reset', mode: 'hive' })
  assert.deepEqual(s.schedule,schedules.standard)

  // With full cells and no deliveries, only the surge changes when a cell runs dry.
  const full = schedule => runShift({ mode: 'independent', planner: idle, schedule,
    setup: s => { for (const c of s.cells) c.stock = 8 } })
  const [standard, training, evaluation] = [schedules.standard, schedules.training, schedules.evaluation].map(full)
  assert.deepEqual([standard.shortage, training.shortage, evaluation.shortage],[730,729,720])
  assert.deepEqual(full(schedules.training),training)
})

test('say events reach every listener for one tick, even from a moving robot', () => {
  const s = sample()
  s.robots[1].travelRemaining = 0.5
  const low = { type: 'say', robot: 2, message: { from: 9, kind: 'low', battery: 10 } }
  assert.deepEqual(apply(s,[low]),[])
  // The factory stamps the real sender, whatever the message claims.
  assert.deepEqual(s.messages,[{ from: 2, kind: 'low', battery: 10 }])
  assert.deepEqual(apply(s,[{ ...low, robot: 9 }]).map(r => r.reason),['unknown robot'])

  // A planner hears last tick's messages, and they are gone the tick after.
  const heard = []
  const listen = s => { heard.push(s.messages.length); return [] }
  step(s,listen)
  step(s,listen)
  assert.deepEqual(heard,[1,0])
})
