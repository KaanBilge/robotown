// Standalone preview of the warehouse scene, moved by the preview driver. Not part of the app entry.
import { type WarehouseSnapshot } from '../../shared/warehouse.ts'
import { createHivePanel } from './hive-panel.ts'
import { createHud } from './hud.ts'
import { play, Replay } from './replay.ts'
import { createWarehouse, type WarehouseSelection } from './warehouse.ts'

let sim = new Replay()
let running = true, speed = 1, elapsed = 0, last = performance.now(), selected: WarehouseSelection = null
const $ = (id: string) => document.getElementById(id)!
const scene = createWarehouse($('floor') as HTMLCanvasElement, value => { selected = value })
const hud = createHud($('metrics'))
const hive = createHivePanel($('hive'))
let hiveAt = -1

$('play').onclick = () => {
  running = !running
  $('play').textContent = running ? 'Pause' : 'Run'
  $('play').classList.toggle('on', running)
}
const speeds = document.querySelectorAll<HTMLButtonElement>('[data-speed]')
speeds.forEach(b => b.onclick = () => {
  speed = Number(b.dataset.speed)
  speeds.forEach(o => o.classList.toggle('on', o === b))
})
$('reset').onclick = () => { sim = new Replay(); elapsed = 0; selected = null }
$('metrics-toggle').onclick = () => {
  const open = $('metrics').toggleAttribute('hidden') === false
  $('metrics-toggle').classList.toggle('on', open)
  $('metrics-toggle').setAttribute('aria-expanded', String(open))
}
$('hive-toggle').onclick = () => {
  const open = $('hive').toggleAttribute('hidden') === false
  $('hive-toggle').classList.toggle('on', open)
  $('hive-toggle').setAttribute('aria-expanded', String(open))
}
$('in').onclick = () => scene.zoom(0.25)
$('out').onclick = () => scene.zoom(-0.25)
$('home').onclick = () => scene.zoom(0)

function describe(s: WarehouseSnapshot, value: WarehouseSelection) {
  if (value?.type === 'floor') {
    const r = s.floor.find(r => r.id === value.id)!
    const task = r.port !== null ? `charging at port ${r.port + 1}` : !r.job ? 'waiting for a job' :
      `${r.job.type}, rack ${r.job.rack}${r.carrying !== null ? `, carrying box ${r.carrying}` : ''}`
    return `R${r.id} · ${r.battery.toFixed(0)}% · ${task}`
  }
  if (value?.type === 'lift') {
    const l = s.lifts.find(l => l.rack === value.rack)!
    return `B${l.id} · rack ${l.rack} · ${l.task ? `${l.task.type} box ${l.task.box}` : 'waiting at the PAD'}`
  }
  if (value?.type === 'box') {
    const b = s.boxes.find(b => b.id === value.id)
    if (!b) return ''
    const p = b.place
    const where = p.at === 'slot' ? `rack ${p.slot.rack}, column ${p.slot.column + 1}, row ${p.slot.row + 1}, level ${p.slot.level + 1}` :
      p.at === 'floor' ? `on R${p.robot}` : p.at === 'pad' ? `on PAD ${p.rack}` : p.at === 'lift' ? `on the rack ${p.rack} robot` : p.at === 'dropped' ? 'dropped on the floor' : p.at
    return `Box ${b.id} · ${b.kind} · ${where}`
  }
  return 'Click a robot or a box'
}

function advance(seconds: number) {
  elapsed = play(sim, scene.motion, elapsed, seconds, s => hud.record(s))
}
function show() {
  scene.update(sim.s, selected, elapsed)
  const { metrics: m, time } = sim.s
  hud.show(sim.s)
  // The Hive panel redraws a few times a second, which is plenty to read and keeps frames smooth.
  if (Math.abs(sim.s.time - hiveAt) >= 0.25) { hive.show(sim.s); hiveAt = sim.s.time }
  $('hud').textContent = `${time.toFixed(0)} s · received ${m.received} · stored ${m.stored}\n${describe(sim.s, selected)}`
}
function frame(now: number) {
  if (running) advance(Math.min(0.1, (now - last) / 1000) * speed)
  last = now
  show()
  requestAnimationFrame(frame)
}
requestAnimationFrame(frame)

;(window as unknown as { warehouse: unknown }).warehouse = {
  scene,
  get state() { return sim.s },
  /** Pause and fast-forward in 1/60 s frames, for QA in a background tab. */
  advance(seconds: number) {
    if (running) $('play').click()
    for (let t = 0; t < seconds; t += 1 / 60) { advance(1 / 60); scene.update(sim.s, selected, elapsed) }
    show()
    return sim.s.time
  }
}
