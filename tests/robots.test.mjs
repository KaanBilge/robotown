import test from 'node:test'
import assert from 'node:assert/strict'
import { sample } from '../src/shared/fixture.ts'
import { duration, tick } from '../src/shared/contracts.ts'
import { step, command } from '../src/factory/index.ts'
import { priorities } from '../src/hive/index.ts'
import { plan, route, allowed } from '../src/robots/index.ts'

const ticks = Math.round(duration / tick)

// Runs a shift and checks floor safety after every tick.
function shift(s, each = () => {}) {
  let deliveries = 0
  for (let i = 0; i < ticks; i++) {
    const loaded = s.robots.map(r => r.loaded)
    each(s, i)
    step(s)
    s.robots.forEach((r, j) => { if (loaded[j] && !r.loaded) deliveries++ })
    const tiles = s.robots.map(r => r.at.join())
    assert.equal(new Set(tiles).size, s.robots.length, `two robots share a tile at ${s.time}s`)
    const docks = s.robots.map(r => r.dock).filter(d => d !== null)
    assert.equal(new Set(docks).size, docks.length, `a dock is assigned twice at ${s.time}s`)
    for (const r of s.robots) assert.ok(r.battery >= 0, `robot ${r.id} ran flat at ${s.time}s`)
  }
  return deliveries
}

test('routes follow the one-way lanes and reach every station', () => {
  const s = sample()
  const stations = [s.map.warehouse, ...s.map.docks, ...s.cells.map(c => c.at)]
  for (const a of stations) for (const b of stations) {
    const path = route(s, a, b)
    assert.ok(path, `no route from ${a} to ${b}`)
    let at = a
    for (const t of path) { assert.ok(allowed(at, t)); at = t }
  }
})

test('one robot supplies a starving cell and production resumes', () => {
  const s = sample('independent')
  s.robots = [s.robots[0]]
  for (const c of s.cells) c.stock = 8
  s.cells[0].stock = 0
  s.requests = ['A']
  step(s)
  assert.equal(s.robots[0].job, 'A')
  let picked = false
  for (let i = 0; i < 400 && s.robots[0].job; i++) {
    step(s)
    if (s.robots[0].loaded) picked = true
  }
  assert.ok(picked, 'robot never picked up a pallet')
  assert.equal(s.robots[0].job, null)
  assert.deepEqual(s.robots[0].at, s.cells[0].at)
  assert.ok(s.cells[0].stock > 0)
})

test('four robots run full shifts in both modes without collisions or flat batteries', () => {
  for (const mode of ['independent', 'hive']) {
    const s = sample(mode)
    const deliveries = shift(s)
    assert.ok(deliveries >= 10, `${mode}: only ${deliveries} deliveries`)
    const again = sample(mode)
    shift(again)
    assert.deepEqual(again.metrics, s.metrics, `${mode} is not repeatable`)
  }
})

test('plan never mutates the snapshot', () => {
  const s = sample()
  for (let i = 0; i < 200; i++) {
    const before = structuredClone(s)
    plan(s, priorities(s))
    assert.deepEqual(s, before)
    step(s)
  }
})

test('a low robot reserves a free dock, charges and releases it', () => {
  const s = sample('independent')
  s.robots[0].battery = 20
  let docked = false, charged = false
  for (let i = 0; i < ticks && !(charged && s.robots[0].dock === null); i++) {
    step(s)
    const r = s.robots[0]
    if (r.dock !== null && r.at.join() === s.map.docks[r.dock].join()) docked = true
    if (docked && r.battery >= 60) charged = true
  }
  assert.ok(docked, 'robot never reached a dock')
  assert.ok(charged, 'robot never charged')
  assert.equal(s.robots[0].dock, null)
})

test('robots keep delivering after the Hive disconnects mid-shift', () => {
  const s = sample('hive')
  const deliveries = shift(s, (s, i) => { if (i === 300) command(s, { type: 'disconnect' }) })
  assert.equal(s.mode, 'independent')
  assert.ok(deliveries >= 10)
})

test('random starts never jam, collide or run a battery flat', () => {
  let seed = 7
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  for (let trial = 0; trial < 40; trial++) {
    const s = sample(trial % 2 ? 'hive' : 'independent')
    for (const c of s.cells) c.stock = Math.floor(rnd() * 5)
    for (const r of s.robots) r.battery = 40 + Math.floor(rnd() * 61)
    assert.ok(shift(s) >= 8, `trial ${trial} stalled`)
  }
})

test('no robot drains its battery below the dock reserve in any standard shift', async () => {
  const { dockReserve } = await import('../src/robots/index.ts')
  const shifts = { hive: { mode: 'hive' }, 'hive ×2': { mode: 'hive', multiplier: 2 }, independent: { mode: 'independent' } }
  for (const [name, options] of Object.entries(shifts)) {
    const s = sample()
    command(s, { type: 'reset', ...options })
    let low = Infinity
    while (s.time < duration) { step(s); for (const r of s.robots) low = Math.min(low, r.battery) }
    assert.ok(low >= dockReserve, `${name}: battery fell to ${low}`)
  }
})
