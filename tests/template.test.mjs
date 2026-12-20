import test from 'node:test'
import assert from 'node:assert/strict'
import { sample } from '../src/shared/fixture.ts'
import { step, apply, command } from '../src/factory/index.ts'
import { priorities } from '../src/hive/index.ts'
import { runShift } from '../src/factory/run.ts'

test('say events become messages for one tick', () => {
  const s = sample()
  step(s)
  assert.ok(s.messages.some(m => m.kind === 'claim'))
  apply(s, [{ type: 'say', robot: 2, message: { from: 2, kind: 'low', battery: 10 } }])
  assert.deepEqual(s.messages.at(-1), { from: 2, kind: 'low', battery: 10 })
})

test('multiplier scales Hive bonuses and reset can set the policy', () => {
  const s = sample()
  s.cells[5].stock = 0
  assert.equal(priorities(s).F, 30)
  s.multiplier = 2
  assert.equal(priorities(s).F, 60)
  command(s, { type: 'reset', mode: 'hive', policy: 'Learned', multiplier: 0 })
  assert.equal(s.policy, 'Learned')
  assert.ok(Object.values(priorities(s)).every(n => n === 0))
})

test('headless shifts are repeatable', () => {
  assert.deepEqual(runShift({ mode: 'hive' }), runShift({ mode: 'hive' }))
})
