// Standalone preview of the 3D scene driven by the real factory step. Not part of the app entry.
import { sample } from '../../shared/fixture.ts'
import { duration, shiftLabel, shifts, tick } from '../../shared/contracts.ts'
import { command, step } from '../../factory/index.ts'
import { createScene, type Selection } from './index.ts'

const state = sample()
let running = true, speed = 4, elapsed = 0, last = performance.now(), selected: Selection = null
const $ = (id: string) => document.getElementById(id)!
const scene = createScene($('floor') as HTMLCanvasElement, value => { selected = value === selected ? null : value })

$('play').onclick = () => { running = !running; $('play').textContent = running ? 'Pause' : 'Run'; $('play').classList.toggle('on', running) }
document.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach(b => b.onclick = () => {
  speed = Number(b.dataset.speed)
  document.querySelectorAll('[data-speed]').forEach(o => o.classList.toggle('on', o === b))
})
for (const shift of ['hive', 'learned', 'independent'] as const) $(shift).onclick = () => { command(state, { type: 'reset', ...shifts[shift] }); elapsed = 0 }
$('rush').onclick = () => command(state, { type: 'rush' })
$('disconnect').onclick = () => command(state, { type: 'disconnect' })
$('in').onclick = () => scene.zoom(0.25)
$('out').onclick = () => scene.zoom(-0.25)
$('home').onclick = () => scene.zoom(0)

function frame(now: number) {
  if (running && state.time < duration) {
    elapsed += Math.min(0.25, (now - last) / 1000) * speed
    while (elapsed >= tick && state.time < duration) { step(state); elapsed -= tick }
  }
  last = now
  scene.update(state, selected, elapsed)
  const m = state.metrics
  $('hud').textContent = `${shiftLabel(state)} · ${state.time.toFixed(0)}s · ${m.deliveries} loads · ${m.units} units · ${m.shortage} shortage s` +
    (selected !== null ? ` · selected ${typeof selected === 'number' ? 'R' + selected : selected}` : '')
  requestAnimationFrame(frame)
}
requestAnimationFrame(frame)
;(window as unknown as { robotown: unknown }).robotown = {
  state, scene,
  /** Fast-forward in 1/60 s frames, for QA in a background tab. */
  advance(seconds: number) {
    for (let t = 0; t < seconds; t += 1 / 60) {
      elapsed += 1 / 60
      while (elapsed >= tick && state.time < duration) { step(state); elapsed -= tick }
      scene.update(state, selected, elapsed)
    }
    return state.time
  }
}
