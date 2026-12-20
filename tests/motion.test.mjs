import test from 'node:test'
import assert from 'node:assert/strict'
import { play, Replay } from '../src/view/three/replay.ts'
import { Motion, size } from '../src/view/three/motion.ts'

/** Play sim and physics together, checking every frame. */
function run(seed, seconds, frame = 1 / 60) {
  const sim = new Replay(), motion = new Motion(seed), drops = []
  const was = new Map()
  let elapsed = 0, slip = 0
  while (sim.s.time < seconds) {
    elapsed = play(sim, motion, elapsed, frame, s => {
      for (const b of s.boxes) {
        if (b.place.at === 'dropped' && was.get(b.id) !== 'dropped') drops.push(`${s.time} box ${b.id} from ${was.get(b.id)}`)
        if (b.place.at === 'dropped') assert.ok(s.time - b.place.since < 60, `box ${b.id} was left on the floor`)
        was.set(b.id, b.place.at)
      }
    })
    for (const b of motion.boxes) {
      assert.ok([...b.at, ...b.q].every(Number.isFinite), `box ${b.id} has no valid position`)
      if (b.id > 0) assert.ok(b.at[1] > 0.1, `box ${b.id} sank into the floor at ${sim.s.time}`)
    }
    const robots = [...motion.robots.values()]
    robots.forEach((a, i) => robots.slice(i + 1).forEach(b =>
      assert.ok(Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z)) > size.robot - 0.01, `robots touch at ${sim.s.time}`)))
    for (const r of sim.s.floor) if (r.carrying !== null && !r.busy) {
      const p = motion.robots.get(r.id), at = motion.where(r.carrying)
      slip = Math.max(slip, Math.hypot(at[0] - p.x, at[2] - p.z))
    }
  }
  motion.dispose()
  return { metrics: sim.s.metrics, drops, slip }
}

test('boxes slip, get dropped and are picked up again, and orders still ship', t => {
  const { metrics, drops, slip } = run(3, 300)
  t.diagnostic(JSON.stringify(metrics))
  assert.ok(drops.length > 0, 'nothing was ever dropped')
  assert.ok(drops.length < 30, `too many drops: ${drops.length}`)
  assert.ok(metrics.recovered > 0, 'no box was recovered')
  assert.ok(metrics.recovered + metrics.returned >= metrics.dropped - 2, 'drops were not dealt with')
  assert.ok(metrics.shipped > 10, 'orders stopped shipping')
  assert.ok(slip > 0.05, 'boxes never moved on a deck')
})

test('a seed gives the same 90 seconds of events at 60 and 24 frames a second, and another seed differs', () => {
  const a = run(1, 90), b = run(1, 90, 1 / 24), c = run(2, 90)
  assert.deepEqual([a.metrics, a.drops], [b.metrics, b.drops])
  assert.notDeepEqual([a.metrics, a.drops], [c.metrics, c.drops])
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
