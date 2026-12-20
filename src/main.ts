// App entry: drives the 3D floor with the factory step. Mirrors src/view/three/demo.ts
// and adds the completed-shifts line and a console log of refused events.
import { sample } from './shared/fixture.ts'
import { duration, shiftLabel, shifts, tick, type Result, type Shift } from './shared/contracts.ts'
import { command, step } from './factory/index.ts'
import { createScene, type Selection } from './view/three/index.ts'

const state = sample()
let running = true, speed = 4, elapsed = 0, last = performance.now(), selected: Selection = null
// A shift counts for the comparison only if nobody pressed Rush or Disconnect during it.
let started: Shift = 'hive', standard = true, rejected = 0
// The latest completed standard shift of each kind, kept across resets so all stay on screen.
const results: Partial<Record<Shift, Result>> = {}
const $ = (id: string) => document.getElementById(id)!
const scene = createScene($('floor') as HTMLCanvasElement, value => { selected = value === selected ? null : value })

$('play').onclick = () => { running = !running; $('play').textContent = running ? 'Pause' : 'Run'; $('play').classList.toggle('on', running) }
document.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach(b => b.onclick = () => {
  speed = Number(b.dataset.speed)
  document.querySelectorAll('[data-speed]').forEach(o => o.classList.toggle('on', o === b))
})
for (const shift of ['hive', 'learned', 'independent'] as const) $(shift).onclick = () => {
  command(state, { type: 'reset', ...shifts[shift] })
  elapsed = 0
  started = shift
  standard = true
  rejected = 0
}
$('rush').onclick = () => { command(state, { type: 'rush' }); standard = false }
$('disconnect').onclick = () => { command(state, { type: 'disconnect' }); standard = false }
$('in').onclick = () => scene.zoom(0.25)
$('out').onclick = () => scene.zoom(-0.25)
$('home').onclick = () => scene.zoom(0)

function advance() {
  while (elapsed >= tick && state.time < duration) {
    for (const { event, reason } of step(state)) {
      rejected++
      console.warn(`t=${state.time} rejected ${event.type} from robot ${event.robot}: ${reason}`)
    }
    elapsed -= tick
  }
  if (state.time >= duration && standard) results[started] = { mode: shifts[started].mode, policy: state.policy,
    multiplier: state.multiplier, ...state.metrics, rejected }
}

function frame(now: number) {
  if (running && state.time < duration) {
    elapsed += Math.min(0.25, (now - last) / 1000) * speed
    advance()
  }
  last = now
  scene.update(state, selected, elapsed)
  const m = state.metrics
  $('hud').textContent = `${shiftLabel(state)} · ${state.time.toFixed(0)}s · ${m.deliveries} loads · ${m.units} units · ${m.shortage} shortage s` +
    (selected !== null ? ` · selected ${typeof selected === 'number' ? 'R' + selected : selected}` : '')
  const line = (shift: Shift) => {
    const r = results[shift]
    return `${shift} ${r ? `${r.deliveries} loads · ${r.units} units · ${r.shortage} shortage s` : 'not run yet'}`
  }
  $('results').textContent = `completed shifts: ${line('hive')} / ${line('learned')} / ${line('independent')}`
  requestAnimationFrame(frame)
}
requestAnimationFrame(frame)
;(window as unknown as { robotown: unknown }).robotown = {
  state, scene, results,
  /** Fast-forward in 1/60 s frames, for QA in a background tab. */
  advance(seconds: number) {
    for (let t = 0; t < seconds; t += 1 / 60) {
      elapsed += 1 / 60
      advance()
      scene.update(state, selected, elapsed)
    }
    return state.time
  }
}
