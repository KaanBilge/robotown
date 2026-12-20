import test from 'node:test'
import assert from 'node:assert/strict'
import { schedules } from '../src/shared/contracts.ts'
import { train, training, heldOut, rng, evaluate } from '../src/hive/train.ts'

test('training and held-out families vary only the timing of their own surge', () => {
  assert.deepEqual(training[0], schedules.training)
  assert.deepEqual(heldOut[0], schedules.evaluation)
  assert.ok(training.every(s => s.cell === schedules.training.cell))
  assert.ok(heldOut.every(s => s.cell === schedules.evaluation.cell))
  for (const family of [training, heldOut]) {
    assert.equal(new Set(family.map(s => `${s.rushAt}/${s.rushFor}`)).size, family.length)
    for (const s of family.slice(1)) {
      assert.ok(Number.isInteger(s.rushAt) && s.rushAt >= 10 && s.rushAt <= 150)
      assert.ok(Number.isInteger(s.rushFor) && s.rushFor >= 20 && s.rushFor <= 70)
    }
  }
})

test('no held-out schedule is seen in training', () => {
  const seen = new Set(training.map(s => JSON.stringify(s)))
  assert.ok(heldOut.every(s => !seen.has(JSON.stringify(s))))
})

test('rng is repeatable from its seed', () => {
  const a = rng(7), b = rng(7)
  for (let i = 0; i < 5; i++) assert.equal(a(), b())
})

test('a zero multiplier gives the same shift as independent robots', () => {
  const on = heldOut.slice(0, 2)
  const hive = evaluate({ mode: 'hive', multiplier: 0 }, on)
  const independent = evaluate({ mode: 'independent' }, on)
  assert.equal(hive.shortage, independent.shortage)
  assert.equal(hive.units, independent.units)
})

test('training is repeatable and picks the arm with the best mean reward', () => {
  const a = train(6, 0.2, 3)
  assert.deepEqual(a, train(6, 0.2, 3))
  assert.equal(Object.values(a.pulls).reduce((x, y) => x + y), 6)
  assert.ok(Object.values(a.pulls).every(n => n >= 1))
  assert.equal(a.value[a.best], Math.max(...Object.values(a.value)))
})
