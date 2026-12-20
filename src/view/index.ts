import './style.css'
import { cycleSeconds, duration, pallet, type Command, type Mode, type Robot, type Snapshot } from '../shared/contracts.ts'
import { priorities } from '../hive/index.ts'
import { sameTile } from '../robots/lanes.ts'
import { crate, icon, type Icon } from './icons.ts'
import { portrait } from './models.ts'
import { scene, type Selection } from './scene.ts'
import { spatial } from './spatial.ts'

const el = (id: string) => document.getElementById(id)!
const button = (id: string) => el(id) as HTMLButtonElement
const clock = (seconds: number) => [Math.floor(seconds/60), Math.floor(seconds%60)]
  .map(n => String(n).padStart(2,'0')).join(':')
const seconds = (n: number) => Number(n.toFixed(2))+' s'

function task(r: Robot, s: Snapshot) {
  if (r.busy) return r.busy==='pickup' ? 'Loading' : 'Unloading'
  if (r.dock!==null) return sameTile(r.at,s.map.docks[r.dock]) && !r.travelRemaining
    ? 'Charging' : 'To dock '+(r.dock+1)
  if (r.job) return r.loaded ? 'To cell '+r.job : 'Pickup · '+r.job
  return r.travelRemaining || (r.battery<100 && s.requests.length) ? 'Queuing' : 'Idle'
}

export function mount(send: (action: Command | 'toggle') => void, setSpeed?: (speed: number)=>void) {
  document.querySelectorAll<HTMLElement>('[data-icon]').forEach(i=>i.innerHTML=icon(i.dataset.icon as Icon))
  const dialog = el('dialog') as HTMLDialogElement
  const results: Partial<Record<Mode,Snapshot['metrics']>> = {}
  let state: Snapshot, running = false, fraction = 0, selected: Selection = null
  let manual = false, disconnected = false, lastTick = -1
  let lastMode: Mode | undefined, lastRush = 0
  const canvas = el('floor') as HTMLCanvasElement
  const is3D = !!canvas.getContext('webgl2',{alpha:true,antialias:true})
  const draw = is3D ? spatial(canvas,select) : scene(canvas,select)
  canvas.setAttribute('aria-label', is3D ? '3D factory. Drag to orbit, right-drag to pan, and scroll to zoom.' : 'Isometric factory overview')
  button('zoom').title = 'Reset camera'

  function select(key: Selection) {
    selected = key === selected ? null : key
    refresh()
    draw(state,selected,fraction)
  }
  function reset(mode: Mode) {
    manual = disconnected = false
    selected = null
    send({type:'reset',mode})
  }
  function modal(title: string, body: string) {
    if (running) send('toggle')
    el('title').textContent = title
    el('content').innerHTML = body
    if (!dialog.open) dialog.showModal()
  }
  function compare() {
    const row = (mode: Mode, name: string) => {
      const score = results[mode]
      return `<tr><td>${name}</td><td>${score?.deliveries ?? '—'}</td><td>${score?.units ?? '—'}</td><td>${score ? seconds(score.shortage) : '—'}</td></tr>`
    }
    const next = state.mode === 'hive' ? 'independent' : 'hive'
    modal('Shift comparison', `
      <p>Each standard shift lasts three minutes. Cell F doubles its demand from 01:00 to 01:45.</p>
      <table><thead><tr><th>Dispatch</th><th>Loads</th><th>Units</th><th>Shortage</th></tr></thead>
      <tbody>${row('hive','Hive')}${row('independent','Independent')}</tbody></table>
      <p>Shortage adds up the seconds each cell spends empty. Lower is better.</p>
      <p>${manual ? 'This shift has manual changes and is excluded.' : 'The latest completed standard shift for each mode stays here until you reload.'}</p>
      ${state.time >= duration ? '<button class="primary" id="next">Start '+(next==='hive'?'Hive':'independent')+' shift</button>' : ''}`)
    if (el('next')) el('next').onclick = () => {
      dialog.close()
      reset(next)
      send('toggle')
    }
  }
  el('compare').onclick = compare
  el('help').onclick = () => modal('Simulator guide', `
    <p>Keep six assembly cells supplied. Each yellow robot collects four crates at the warehouse and delivers them to one cell. Empty cells stop and turn red.</p>
    <p><strong>Hive</strong> gives priority to cells close to running out. <strong>Independent</strong> robots choose the fastest feasible trip. Switching modes resets the shift.</p>
    <p><strong>Run</strong> starts the clock. Select a robot to see its route or a cell to check its request. ${is3D?'Drag to orbit, right-drag to pan, and scroll to zoom.':'Drag to pan.'} Click the percentage to reset the view.</p>
    <p><strong>Rush order</strong> doubles demand at F for 45 seconds. <strong>Disconnect</strong> turns off Hive guidance while robots finish their jobs. Both actions exclude the shift from comparisons.</p>
    ${is3D ? '<p><a href="./src/view/three/demo.html" target="_blank" rel="noopener">Open the loose-crate physics demo</a> to see a tipping deck instead of the pallet forks.</p>' : ''}`)
  dialog.querySelector('button')!.onclick = () => dialog.close()
  dialog.onclick = e => { if (e.target === dialog && !dialog.matches(':hover')) dialog.close() }
  el('hive').onclick = () => reset('hive')
  el('independent').onclick = () => reset('independent')
  el('play').onclick = () => {
    if (state.time >= duration) reset(state.mode)
    send('toggle')
  }
  el('reset').onclick = () => reset(state.mode)
  el('speed').onchange = e => setSpeed?.(Number((e.target as HTMLSelectElement).value))
  el('rush').onclick = () => {
    manual = true
    send({type:'rush'})
  }
  el('disconnect').onclick = () => {
    manual = disconnected = true
    send({type:'disconnect'})
  }
  el('focus').querySelector('button')!.onclick = () => select(null)
  const expand = button('expand')
  expand.onclick = () => {
    const large = document.body.classList.toggle('expanded')
    expand.innerHTML = icon(large ? 'shrink' : 'expand')
    expand.title = large ? 'Restore layout' : 'Expand floor'
    expand.setAttribute('aria-label',expand.title)
  }
  document.addEventListener('keydown',e=>{
    if (e.key !== 'Escape' || dialog.open) return
    if (document.body.classList.contains('expanded')) expand.click()
    else select(null)
  })

  function init(s: Snapshot) {
    for (const r of s.robots) {
      const b = document.createElement('button')
      b.className = 'row'
      b.id = 'robot-'+r.id
      b.innerHTML = `<canvas aria-hidden="true"></canvas><strong>R${r.id}</strong><span class="task"></span>
        <span class="power"><span class="battery"><i></i></span><span></span></span>`
      b.onclick = () => select(r.id)
      el('robots').appendChild(b)
      portrait(b.querySelector('canvas')!)
    }
    for (const cell of s.cells) {
      const b = document.createElement('button')
      b.className = 'row'
      b.id = 'cell-'+cell.id
      b.innerHTML = `${crate(cell.part)}<strong>Cell ${cell.id}</strong>
        <span class="slots" style="--part:var(--${cell.part})">${'<i></i>'.repeat(2*pallet)}</span>
        <span class="quantity"><b></b> / ${pallet*2}</span>`
      b.onclick = () => select(cell.id)
      el('cells').appendChild(b)
    }
  }

  function refresh() {
    const s = state
    const done = s.time >= duration, hive = s.mode === 'hive'
    const rush = s.time < s.rushUntil
    const bonus = priorities(s)
    el('play').innerHTML = icon(running?'pause':'play')+(running ? 'Pause' : done ? 'Replay' : 'Run')
    el('status').textContent = done ? 'Complete' : running ? 'Running' : 'Paused'
    el('status').classList.toggle('active',running)
    el('units').textContent = String(s.metrics.units)
    el('shortage').textContent = seconds(s.metrics.shortage)
    el('clock').textContent = clock(s.time)
    el('progress').style.width = (s.time/duration*100)+'%'
    el('progress').parentElement!.setAttribute('aria-valuenow',String(s.time))
    el('hive').setAttribute('aria-pressed',String(hive))
    el('independent').setAttribute('aria-pressed',String(!hive))
    el('policy').textContent = hive ? 'Rule-based Hive' : disconnected ? 'Hive disconnected' : 'Shortest trip'
    el('policy').classList.toggle('off',!hive)
    button('disconnect').hidden = !hive
    button('disconnect').disabled = done
    button('rush').disabled = done || rush
    el('rush').classList.toggle('done',done)
    el('rush').querySelector('span')!.textContent = rush && !done ? 'Rush F · '+Math.ceil(s.rushUntil-s.time)+'s' : 'Rush order'
    const stopped = s.cells.filter(c=>!c.stock).length
    el('stopped').textContent = stopped ? stopped+' stopped' : ''
    el('focus').hidden = !selected
    const details = el('focus').querySelector('span')!
    for (const r of s.robots) {
      const row = el('robot-'+r.id)
      row.setAttribute('aria-pressed', String(selected===r.id))
      row.querySelector('.task')!.textContent = task(r,s)
      const level = row.querySelector<HTMLElement>('.battery i')!
      level.style.width = r.battery+'%'
      level.style.background = r.battery<15 ? 'var(--red)' : r.battery<35 ? 'var(--gold)' : ''
      row.querySelector('.power span:last-child')!.textContent = Math.round(r.battery)+'%'
      if (selected===r.id) details.textContent = 'R'+r.id+' · '+task(r,s)+' · '+(r.loaded?'4 crates':'Unloaded')+' · '+Math.round(r.battery)+'%'
    }
    for (const cell of s.cells) {
      const row = el('cell-'+cell.id)
      row.setAttribute('aria-pressed', String(selected===cell.id))
      row.classList.toggle('halt',!cell.stock)
      row.querySelector('b')!.textContent = String(cell.stock)
      row.querySelectorAll('.slots i').forEach((slot,i)=>slot.classList.toggle('empty',i>=cell.stock))
      const bot = s.robots.find(r=>r.job===cell.id)
      const status = bot ? 'R'+bot.id+' assigned' : s.requests.includes(cell.id) ? 'Requested' : 'Stocked'
      row.title = status+' · '+cycleSeconds(s,cell)+' s per unit'+(hive?' · +'+bonus[cell.id].toFixed(1)+' s priority':'')
      if (selected===cell.id) details.textContent = 'Cell '+cell.id+' · '+row.title
    }
  }

  return (s: Snapshot, playing: boolean, elapsed = 0) => {
    if (!state) init(s)
    const done = s.time>=duration && lastTick<duration
    const changed = lastTick!==s.time || running!==playing || lastMode!==s.mode ||
      lastRush!==s.rushUntil || s.time===0
    state = s
    running = playing
    fraction = elapsed
    lastTick = s.time
    lastMode = s.mode
    lastRush = s.rushUntil
    if (changed) refresh()
    draw(s,selected,fraction)
    if (done) {
      if (!manual) results[s.mode] = {...s.metrics}
      compare()
    }
  }
}
