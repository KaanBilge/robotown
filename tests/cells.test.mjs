import test from 'node:test'
import assert from 'node:assert/strict'
import { apply, step, command } from '../src/factory/index.ts'
import { sample } from '../src/shared/fixture.ts'
import { duration, pallet, tick, transferSeconds } from '../src/shared/contracts.ts'

test('reject remote, duplicate, over-capacity and premature handoffs', () => {
  const s = sample()
  const r = s.robots[0], a = s.cells[0]
  const act = type => apply(s,[{ type, robot: r.id }])
  r.job = 'A'
  act('pickup')
  assert.equal(r.loaded,false)
  r.at = s.map.warehouse
  r.palletReadyAt = 0 // the rail robot already has the pallet down
  act('startPickup')
  act('pickup')
  assert.equal(r.loaded,false)
  assert.equal(r.busyFor,transferSeconds)
  while (r.busy && s.time < 3) step(s)
  assert.equal(r.loaded,true)
  act('deliver')
  assert.equal(a.stock,pallet)
  r.at = a.at
  a.stock = pallet + 1
  act('deliver')
  assert.equal(a.stock,pallet+1)
  a.stock = pallet
  act('deliver')
  act('deliver')
  assert.equal(a.stock,2*pallet)
  assert.equal(s.metrics.deliveries,1)
})

test('an empty cell waits through unloading, then resumes production after disconnect', () => {
  const s = sample()
  const r = s.robots[0], c = s.cells[0]
  s.robots = [r]
  c.stock = 0
  Object.assign(r,{ at:c.at, from:c.at, job:c.id, loaded:true })
  step(s)
  command(s,{type:'disconnect'})
  for (let i=0;i<transferSeconds/tick;i++) {
    assert.equal(r.busy,'deliver')
    assert.equal(r.loaded,true)
    assert.equal(c.stock,0)
    assert.equal(c.progress,0)
    assert.ok(!s.requests.includes(c.id))
    step(s)
  }
  assert.equal(c.stock,pallet)
  assert.ok(c.progress>0)
  assert.equal(r.loaded,false)
  assert.equal(s.metrics.deliveries,1)
  assert.ok(s.requests.includes(c.id))
})

test('inventory balances on every tick, including transfers during a rush', () => {
  for (const mode of ['hive','independent']) {
    const s = sample(mode)
    const initial = s.cells.reduce((n,c)=>n+c.stock,0)
    let pickups = 0
    while (s.time < duration) {
      const before = s.robots.map(r=>r.loaded)
      step(s)
      pickups += s.robots.filter((r,i)=>!before[i] && r.loaded).length
      const carried = s.robots.filter(r=>r.loaded).length
      assert.equal(pickups,carried+s.metrics.deliveries)
      assert.equal(s.cells.reduce((n,c)=>n+c.stock,0)+s.metrics.units,initial+s.metrics.deliveries*pallet)
      for (const c of s.cells) {
        assert.ok(c.stock>=0 && c.stock<=pallet*2)
        assert.equal(s.requests.includes(c.id), c.stock<=pallet && !s.robots.some(r=>r.job===c.id))
      }
    }
  }
})
