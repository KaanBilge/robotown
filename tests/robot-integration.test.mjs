import test from 'node:test'
import assert from 'node:assert/strict'
import { sample } from '../src/shared/fixture.ts'
import { duration, pallet } from '../src/shared/contracts.ts'
import { step, command } from '../src/factory/index.ts'
import { leaveDockAt, margin, plan } from '../src/robots/index.ts'
import { traffic } from '../src/robots/lanes.ts'
import { priorities } from '../src/hive/index.ts'

test('one robot picks up a pallet and restarts an empty cell', () => {
  const s = sample('independent')
  const cell = s.cells[0]
  // Approach the warehouse via the westbound middle row and central aisle.
  s.robots = [s.robots[3]]
  s.cells = [cell]
  cell.stock = 0
  s.requests = [cell.id]
  const robot = s.robots[0]
  step(s)
  assert.equal(robot.job, 'A')
  while (!robot.loaded && s.time < 15) step(s)
  assert.deepEqual(robot.at, s.map.warehouse)
  assert.ok(robot.loaded)
  while (!cell.stock && s.time < 30) step(s)
  assert.deepEqual(robot.at, cell.at)
  assert.equal(cell.stock, pallet)
  assert.ok(cell.progress > 0)
  assert.equal(robot.job, null)
  assert.equal(robot.loaded, false)
})

test('lane distances include the return loop and enough energy for a dock', () => {
  const s = sample('independent')
  const { route } = traffic(s.map)
  const b = s.cells[1]
  const robot = s.robots[0]
  s.robots = [robot]
  s.requests = ['B']
  assert.equal(route(b.at, s.map.warehouse).length, 27)
  const budget = route(robot.at, s.map.warehouse).length + 2 + margin +
    Math.min(...s.map.docks.map(d => route(b.at, d).length))
  robot.battery = budget - 1
  assert.ok(!plan(s, priorities(s)).some(e => e.type === 'claim'))
  robot.battery = budget
  // The planner also broadcasts its claim as a 'say' event (see comms.ts).
  assert.deepEqual(plan(s, priorities(s)).filter(e => e.type !== 'say'), [
    { type: 'claim', robot: 1, cell: 'B' },
    { type: 'move', robot: 1, to: [1,4] }
  ])
})

test('a robot yields to an occupied tile, retries and waits for travel to finish', () => {
  const s = sample()
  s.robots = s.robots.slice(0, 2)
  Object.assign(s.robots[0], { job: 'B', at: [8,4] })
  Object.assign(s.robots[1], { job: 'A', at: [7,4] })
  step(s)
  assert.deepEqual(s.robots[0].at, [8,4])
  while (s.robots[1].travelRemaining > 0) {
    assert.deepEqual(plan(s, priorities(s)).filter(e => e.type !== 'say'), [])
    step(s)
  }
  step(s)
  assert.deepEqual(s.robots[0].at, [7,4])
})

test('disconnect keeps a loaded job through delivery', () => {
  const s = sample()
  while (s.time < 20 && !s.robots.some(r => r.loaded)) step(s)
  const r = s.robots.find(r => r.loaded)
  const target = s.cells.find(c => c.id === r.job)
  command(s, { type: 'disconnect' })
  while (r.job && s.time < 60) step(s)
  assert.equal(r.job, null)
  assert.deepEqual(r.at, target.at)
  assert.ok(target.stock >= pallet)
})

for (const mode of ['hive', 'independent']) {
  test(mode + ' completes a repeatable shift with safe moves, charging and deliveries', () => {
    const s = sample(mode)
    const replay = sample(mode)
    const lanes = new Set(s.map.lanes.map(String))
    const recharged = new Set(), resumed = new Set()
    while (s.time < duration) {
      const before = structuredClone(s.robots)
      step(s)
      step(replay)
      for (const key of ['at', 'dock', 'job']) {
        const used = s.robots.map(r => r[key]).filter(v => v !== null).map(String)
        assert.equal(new Set(used).size, used.length)
      }
      for (const [i, r] of s.robots.entries()) {
        const prev = before[i]
        assert.ok(r.battery >= 0 && r.battery <= 100)
        if (String(r.at) !== String(prev.at)) {
          assert.ok(lanes.has(String(r.at)))
          assert.ok(!before.some(other => String(other.at) === String(r.at)))
          assert.equal(Math.abs(r.at[0]-prev.at[0]) + Math.abs(r.at[1]-prev.at[1]), 1)
          assert.equal(prev.travelRemaining, 0)
          assert.equal(prev.battery - r.battery, r.loaded ? 2 : 1)
        }
        if (prev.battery < r.battery) assert.deepEqual(r.at, s.map.docks[r.dock])
        if (prev.dock !== null && r.dock !== prev.dock) {
          const dock = s.map.docks[prev.dock]
          if (String(prev.at) === String(dock)) {
            // A robot can leave the charger and move on the same tick.
            assert.ok(prev.battery >= leaveDockAt)
            recharged.add(r.id)
          } else {
            // An en-route reservation may only pass to the robot at the dock.
            const replacement = s.robots.find(other => other.dock === prev.dock)
            assert.deepEqual(replacement?.at, dock)
          }
        }
        if (prev.loaded && !r.loaded && recharged.has(r.id)) resumed.add(r.id)
      }
    }
    assert.equal(resumed.size, s.robots.length)
    assert.deepEqual(s, replay)
  })
}
