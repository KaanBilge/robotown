import test from 'node:test'
import assert from 'node:assert/strict'
import { inconsistencies } from '../src/shared/warehouse-fixture.ts'
import { Replay } from '../src/view/three/replay.ts'
import { Motion, size } from '../src/view/three/motion.ts'

/** Distance between two yawed squares of width w; negative when they overlap. */
function gap(a, b, w) {
  let best = -Infinity
  for (const yaw of [a.yaw, b.yaw]) for (const t of [yaw, yaw + Math.PI / 2]) {
    const radius = o => w / 2 * (Math.abs(Math.cos(o.yaw - t)) + Math.abs(Math.sin(o.yaw - t)))
    best = Math.max(best, Math.abs((a.x - b.x) * Math.cos(t) - (a.z - b.z) * Math.sin(t)) - radius(a) - radius(b))
  }
  return best
}

/** Play the preview at a given speed and frame rate, checking every frame. `rate` may vary by frame. */
function run(speed, seconds, rate = () => 60, before = () => {}) {
  const sim = new Replay(), view = new Motion()
  const last = new Map(), seen = new Set(), problems = new Map()
  const note = (what, detail) => { if (!problems.has(what)) problems.set(what, `${what}: ${detail} at ${sim.s.time}`) }
  let elapsed = 0, frame = 0
  while (sim.s.time < seconds) {
    const fps = rate(frame++)
    elapsed += speed / fps
    while (elapsed >= 0.25) {
      before(sim)
      sim.step()
      elapsed -= 0.25
      for (const p of inconsistencies(sim.s)) note('state', p)
    }
    view.update(sim.s, elapsed)
    const robots = [...view.robots]
    robots.forEach(([id, a], i) => {
      for (const [other, b] of robots.slice(i + 1)) {
        const g = gap(a, b, size.robot)
        if (g < -0.01) note('robots clip', `R${id} and R${other} by ${(-g).toFixed(3)}`)
      }
    })
    const places = new Map(sim.s.boxes.map(b => [b.id, b.place]))
    const boxes = view.boxes.filter(b => b.at[1] > -5)
    const where = b => `${b.id} (${JSON.stringify(places.get(b.id))}) at ${b.at.map(v => v.toFixed(2))}`
    for (const a of boxes) {
      assert.ok(a.at.every(Number.isFinite))
      seen.add(places.get(a.id)?.at)
      const before = last.get(a.id)
      const moved = before ? Math.hypot(...a.at.map((v, i) => v - before[i])) : 0
      if (places.get(a.id)?.at === 'slot' && !moved) continue
      if (a.at[1] < size.pileFloor + size.boxHeight / 2 - 0.02) note('box sinks', where(a))
      // The cranes peak near 12 m/s. Anything faster is a jump.
      if (moved > 12 * speed / fps + 0.05) note('box jumps', `${where(a)} from ${before}`)
      for (const b of boxes) {
        if (b.id === a.id) continue
        const d = a.at.map((v, i) => Math.abs(v - b.at[i]))
        if (d[1] > size.boxHeight - 0.015 || d[0] > 0.6 || d[2] > 0.6) continue
        if (gap({ x: a.at[0], z: a.at[2], yaw: a.yaw }, { x: b.at[0], z: b.at[2], yaw: b.yaw }, size.box) < -0.015)
          note('boxes clip', `${where(a)} / ${where(b)}`)
      }
    }
    last.clear()
    for (const b of boxes) last.set(b.id, b.at)
    for (const r of sim.s.floor) if (r.carrying !== null && !r.busy) {
      const p = view.robots.get(r.id), b = boxes.find(b => b.id === r.carrying)
      if (!b || Math.hypot(b.at[0] - p.x, b.at[2] - p.z) > 0.03 || Math.abs(b.at[1] - size.deck - size.boxHeight / 2) > 0.03)
        note('box off its deck', `R${r.id} at ${p.x},${p.z} with ${b && where(b)}`)
    }
  }
  return { sim, seen, problems: [...problems.values()] }
}

for (const [speed, seconds] of [[1, 120], [8, 300]]) {
  test(`boxes and robots never clip, jump or fall at ${speed}x`, () => {
    const { seen, problems } = run(speed, seconds)
    assert.deepEqual(problems, [])
    for (const place of ['truck', 'pile', 'floor', 'pad', 'lift', 'slot', 'shipped']) assert.ok(seen.has(place), `never saw a box at ${place}`)
  })
}

for (const [name, rate] of [['30', () => 30], ['10', () => 10], ['uneven', i => [60, 60, 12, 60, 25, 10, 60][i % 7]],
  ['jittery', i => 1000 / (16 + (i * 7919 % 101) / 70) / (i * 31 % 9 ? 1 : 2)]]) {
  test(`boxes stay on their robots at 8x and ${name} frames a second`, () => {
    assert.deepEqual(run(8, 300, rate).problems, [])
  })
}

test('without the Hive robots finish their jobs, keep shipping more slowly, and recover', () => {
  const cut = sim => {
    if (sim.s.time === 60) sim.setHive(false)
    if (sim.s.time === 420) sim.setHive(true)
  }
  const { problems } = run(8, 480, () => 60, cut)
  assert.deepEqual(problems, [])

  const guided = new Replay(), alone = new Replay()
  const step = () => { for (const sim of [guided, alone]) sim.step() }
  while (alone.s.time < 60) step()
  alone.setHive(false)
  const claimed = alone.s.floor.filter(r => r.job).map(r => [r.id, JSON.stringify(r.job)])
  assert.ok(claimed.length > 0)
  step()
  for (const [id, job] of claimed) {
    const now = alone.s.floor.find(r => r.id === id).job
    assert.ok(now === null || JSON.stringify(now) === job, `R${id} dropped its job`)
  }
  while (alone.s.time < 420) step()
  assert.ok(alone.s.metrics.shipped > 20)
  assert.ok(alone.s.metrics.shipped < guided.s.metrics.shipped)
  assert.ok(alone.s.metrics.backlog > guided.s.metrics.backlog)
  alone.setHive(true)
  while (alone.s.time < 780) step()
  assert.ok(alone.s.metrics.backlog <= guided.s.metrics.backlog + 2)
})

test('the preview driver keeps shipping and never strands a robot', t => {
  const sim = new Replay()
  let shipped = 0
  for (let i = 0; i < 4 * 600; i++) {
    sim.step()
    assert.ok(sim.s.floor.filter(r => r.port !== null).length <= 4)
    assert.ok(sim.s.floor.every(r => r.battery > 0))
    if (i % 480 === 479) {
      const robots = sim.s.floor.map(r => `R${r.id} ${r.at} ${r.battery.toFixed(0)}% ${r.job?.type ?? 'idle'} ${r.carrying ?? ''}`)
      t.diagnostic(JSON.stringify(sim.s.metrics))
      assert.ok(sim.s.metrics.shipped > shipped, `nothing shipped in the two minutes before ${sim.s.time}\n${robots.join('\n')}`)
      shipped = sim.s.metrics.shipped
    }
  }
})
