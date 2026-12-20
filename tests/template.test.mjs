import test from 'node:test'
import assert from 'node:assert/strict'
import { sample } from '../src/shared/fixture.ts'
import { step, apply, command } from '../src/factory/index.ts'
import { priorities } from '../src/hive/index.ts'
import { shiftLabel, shifts } from '../src/shared/contracts.ts'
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

test('the learned shift resets to the Learned policy and its label clears on disconnect', () => {
  const s = sample()
  assert.equal(shiftLabel(s), 'Rule-based Hive')
  command(s, { type: 'reset', ...shifts.learned })
  assert.deepEqual([s.mode, s.policy, s.multiplier], ['hive', 'Learned', 2])
  assert.equal(shiftLabel(s), 'Learned Hive')
  command(s, { type: 'disconnect' })
  assert.equal(shiftLabel(s), 'Independent')
  command(s, { type: 'reset', ...shifts.hive })
  assert.deepEqual([s.policy, s.multiplier], ['Rule-based', 1])
})

test('headless shifts are repeatable', () => {
  assert.deepEqual(runShift({ mode: 'hive' }), runShift({ mode: 'hive' }))
})
