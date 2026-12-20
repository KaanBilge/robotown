import test from 'node:test'
import assert from 'node:assert/strict'
import { allSlots, inconsistencies, warehouse } from '../src/shared/warehouse-fixture.ts'
import { slotKey } from '../src/shared/warehouse.ts'

const key = String
const near = ([x, y]) => [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]

test('the sample matches the agreed layout', () => {
  const s = warehouse()
  assert.deepEqual(s.map.racks.map(r => r.id), ['A', 'B', 'C', 'D'])
  for (const r of s.map.racks) {
    assert.equal(r.columns.length, 2)
    assert.equal(r.rows[1] - r.rows[0] + 1, 13)
    assert.equal(r.levels, 4)
    assert.deepEqual(r.pad, [r.rail, r.rows[1] + 1])
  }
  assert.equal(new Set(allSlots(s.map).map(slotKey)).size, 4 * 2 * 13 * 4)
  assert.equal(s.floor.length, 10)
  assert.equal(s.lifts.length, 4)
  assert.equal(s.map.ports.length, 4)
})

test('every box has one place and samples are independent', () => {
  const s = warehouse()
  assert.deepEqual(inconsistencies(s), [])
  s.boxes[0].place = s.boxes[1].place
  assert.equal(inconsistencies(s).length, 1)
  assert.deepEqual(inconsistencies(warehouse()), [])
})

test('every lane tile is reachable without driving through a spur', () => {
  const { map } = warehouse()
  const lanes = new Set(map.lanes.map(key))
  assert.equal(lanes.size, map.lanes.length)
  const spurs = [...map.racks.map(r => r.padService), map.pile.service, ...map.ship.services, ...map.ports, ...map.parking]
  const isSpur = new Set(spurs.map(key))
  assert.equal(isSpur.size, spurs.length)
  const start = map.lanes.find(t => !isSpur.has(key(t)))
  const seen = new Set([key(start)]), queue = [start]
  while (queue.length) {
    const t = queue.shift()
    if (isSpur.has(key(t))) continue
    for (const n of near(t)) if (lanes.has(key(n)) && !seen.has(key(n))) { seen.add(key(n)); queue.push(n) }
  }
  assert.equal(seen.size, lanes.size)
})

test('PADs, racks and zones sit beside the lanes, never on them', () => {
  const { map } = warehouse()
  const lanes = new Set(map.lanes.map(key))
  const solid = []
  for (const r of map.racks) {
    assert.ok(near(r.pad).some(t => key(t) === key(r.padService)))
    solid.push(r.pad)
    for (let y = r.rows[0]; y <= r.rows[1]; y++) solid.push([r.columns[0], y], [r.columns[1], y], [r.rail, y])
  }
  const footprint = ({ at, size }) => Array.from({ length: size[0] * size[1] }, (_, i) => [at[0] + i % size[0], at[1] + Math.floor(i / size[0])])
  for (const [services, area] of [[[map.pile.service], map.pile.area], [map.ship.services, map.ship.area]]) {
    const tiles = footprint(area)
    for (const s of services) assert.ok(near(s).some(t => tiles.map(key).includes(key(t))))
    solid.push(...tiles)
  }
  solid.push(...footprint(map.delivery.area))
  assert.equal(new Set(solid.map(key)).size, solid.length)
  for (const t of solid) {
    assert.ok(!lanes.has(key(t)), `${t} is on a lane`)
    assert.ok(t[0] >= 0 && t[0] < map.width && t[1] >= 0 && t[1] < map.height)
  }
})
