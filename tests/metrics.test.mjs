import test from 'node:test'
import assert from 'node:assert/strict'
import { warehouse } from '../src/shared/warehouse-fixture.ts'
import { MetricsHistory, recent } from '../src/view/three/metrics.ts'
import { Replay } from '../src/view/three/replay.ts'

const at = (time, metrics = {}) => {
  const s = warehouse()
  s.time = time
  Object.assign(s.metrics, metrics)
  return s
}

test('figures agree with the orders and robots behind the shared metrics', () => {
  const sim = new Replay(), history = new MetricsHistory()
  history.record(sim.s)
  const charged = []
  while (sim.s.time < 400) {
    sim.step()
    history.record(sim.s)
    charged.push(sim.s.metrics.charging)
  }
  const f = history.figures(sim.s), done = sim.s.orders.filter(o => o.status === 'shipped')
  assert.ok(done.length > 0)
  assert.equal(f.shipped, done.length)
  assert.ok(Math.abs(f.lead - done.reduce((n, o) => n + o.shipped - o.created, 0) / done.length) < 1e-9)
  assert.equal(f.backlog, sim.s.orders.length - done.length)
  assert.equal(f.charging, charged.at(-1))
  assert.ok(f.charging > 0 && f.chargingShare < 0.4 + 1e-9 && f.chargingNow <= f.ports)
  assert.ok(history.samples.every((s, i, all) => !i || s.time >= all[i - 1].time + 1))
  assert.ok(history.samples[0].time >= 400 - 301, 'old samples are dropped')
})

test('recent figures look back one minute', () => {
  const history = new MetricsHistory()
  history.record(at(0))
  history.record(at(100, { shipped: 10, leadTime: 500, backlog: 9, charging: 40 }))
  const now = at(100 + recent, { shipped: 14, leadTime: 900, backlog: 4, charging: 160 })
  history.record(now)
  const f = history.figures(now)
  assert.equal(f.rate, 4)
  assert.equal(f.recentLead, 100)
  assert.equal(f.lead, 900 / 14)
  assert.equal(f.backlogChange, -5)
  assert.equal(history.samples.at(-1).chargers, 2)
})

test('nothing shipped gives no lead time, and a reset starts a new history', () => {
  const history = new MetricsHistory()
  const start = at(0)
  history.record(start)
  assert.equal(history.figures(start).lead, null)
  assert.equal(history.figures(start).chargingShare, 0)
  history.record(at(50, { shipped: 5, leadTime: 100 }))
  history.record(start)
  assert.equal(history.samples.length, 1)
  assert.equal(history.figures(start).rate, 0)
})
