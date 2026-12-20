import test from 'node:test'
import assert from 'node:assert/strict'
import { warehouseMap } from '../src/shared/warehouse-fixture.ts'
import { shelfHeight } from '../src/view/three/motion.ts'
import { holdSeconds, shots, tourPose, travelSeconds } from '../src/view/three/tour.ts'

test('every tour pose is smooth, above the floor and outside the racks', () => {
  const map = warehouseMap(), list = shots(map), leg = travelSeconds + holdSeconds
  const starts = list.flatMap(s => [list, ...list.map(o => [o])].map(l => [{ eye: s.eyeTo, target: s.target }, l]))
  for (const [from, l] of starts) {
    let last = from.eye
    for (let t = 0; t < leg * (l.length + 1); t += 0.05) {
      const { eye, target } = tourPose(from, l, t, l.length > 1)
      const d = eye.map((v, i) => v - target[i]), far = Math.hypot(...d)
      assert.ok(eye[1] > 1 && far > 3 && far < 60, `${eye} looking at ${target}`)
      assert.ok(Math.acos(d[1] / far) < Math.PI / 2.1, 'below the orbit limit')
      assert.ok(Math.hypot(...eye.map((v, i) => v - last[i])) < 1.2, `jump to ${eye} at ${t}`)
      for (const r of map.racks) assert.ok(eye[1] > shelfHeight(r.levels) || eye[0] < r.columns[0] - 0.8 || eye[0] > r.columns[1] + 0.8 ||
        eye[2] < r.rows[0] - 0.5 || eye[2] > r.rows[1] + 0.5, `inside rack ${r.id} at ${eye}`)
      last = eye
    }
  }
})

test('a single shot ends where it aims and a tour repeats', () => {
  const list = shots(warehouseMap()), from = { eye: [0, 9, 30], target: [8, 0, 10] }, leg = travelSeconds + holdSeconds
  const end = tourPose(from, [list[1]], leg * 2, false)
  assert.ok(end.done)
  assert.deepEqual(end.eye.map(v => +v.toFixed(6)), list[1].eyeTo.map(v => +v.toFixed(6)))
  assert.equal(tourPose(from, list, leg * list.length + 1, true).shot, 0)
})
