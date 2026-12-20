import test from 'node:test'
import assert from 'node:assert/strict'
import { sample } from '../src/shared/fixture.ts'
import { step, command, apply } from '../src/factory/index.ts'
import { priorities, shortageDelta } from '../src/hive/index.ts'
import { plan } from '../src/robots/index.ts'
import { cycleSeconds } from '../src/shared/contracts.ts'

test('Hive changes the first claim without mutating the snapshot', () => {
  const s = sample()
  s.cells[5].stock = 0
  const original = structuredClone(s)
  assert.equal(plan(s,priorities(s))[0].cell,'F')
  assert.deepEqual(s,original)
  s.mode = 'independent'
  assert.equal(plan(s,priorities(s))[0].cell,'B')
})

test('claims are unique and disconnect preserves jobs', () => {
  const s = sample()
  step(s)
  const jobs = s.robots.map(r => r.job)
  assert.equal(new Set(jobs.filter(Boolean)).size,s.robots.length)
  assert.equal(s.requests.length,6 - s.robots.length)
  command(s,{type:'disconnect'})
  assert.deepEqual(s.robots.map(r => r.job),jobs)
  assert.ok(Object.values(priorities(s)).every(n => n === 0))
})

test('rush is deterministic and reset restores initial state', () => {
  const s = sample()
  for (let i=0;i<241;i++) step(s)
  assert.equal(cycleSeconds(s,s.cells[5]),s.cells[5].cycle/2)
  while (s.time < 105) step(s)
  assert.equal(cycleSeconds(s,s.cells[5]),s.cells[5].cycle)
  command(s,{type:'reset',mode:'independent'})
  assert.deepEqual(s,sample('independent'))
})

test('two stopped cells count twice and a delivery restores stock', () => {
  const s = sample()
  s.cells[0].stock = s.cells[1].stock = 0
  assert.equal(shortageDelta(s),0.5)
  Object.assign(s.robots[0],{job:'A',loaded:true,at:s.cells[0].at})
  apply(s,[{type:'deliver',robot:1}])
  assert.equal(s.cells[0].stock,4)
  assert.equal(s.robots[0].job,null)
  assert.equal(shortageDelta(s),0.25)
})
