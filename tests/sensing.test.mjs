import test from 'node:test'
import assert from 'node:assert/strict'
import { sample } from '../src/shared/fixture.ts'
import { step } from '../src/factory/index.ts'
import { castRays, rayRange, seenOccupied } from '../src/robots/sensing.ts'

test('rays stop at the first robot or at the end of the lane', () => {
  const s = sample()
  s.robots = s.robots.slice(0, 2)
  Object.assign(s.robots[0], { at: [2,4], from: [2,4] })
  Object.assign(s.robots[1], { at: [4,4], from: [4,4] })
  const rays = castRays(s, s.robots[0])
  const east = rays.find(r => r.dir[0] === 1)
  assert.deepEqual([east.range, east.hit, east.robot], [2, [4,4], 2])
  const north = rays.find(r => r.dir[1] === -1)
  assert.deepEqual([north.range, north.hit], [0, null]) // (2,3) is not a lane
  const west = rays.find(r => r.dir[0] === -1)
  assert.deepEqual([west.range, west.hit], [2, null])  // lane ends at x = 0
  assert.ok(rayRange >= 1)
})

test('robots out of every ray are unknown to the planner', () => {
  const s = sample()
  s.robots = s.robots.slice(0, 2)
  Object.assign(s.robots[0], { at: [0,0], from: [0,0] })
  Object.assign(s.robots[1], { at: [12,8], from: [12,8] })
  assert.deepEqual([...seenOccupied(s)].sort(), ['0,0', '12,8'])
  Object.assign(s.robots[1], { at: [2,0], from: [2,0] })
  assert.ok(seenOccupied(s).has('2,0'))
})

test('every tick stores each robot\'s rays for the view', () => {
  const s = sample()
  step(s)
  assert.deepEqual(Object.keys(s.rays).map(Number), s.robots.map(r => r.id))
  for (const rays of Object.values(s.rays)) assert.equal(rays.length, 4)
})
