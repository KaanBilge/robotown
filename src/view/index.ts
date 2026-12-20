import './style.css'
import type { Command, Snapshot } from '../shared/contracts.ts'
import { priorities } from '../hive/index.ts'

export function mount(send: (action: Command | 'toggle') => void) {
  const el = (id: string) => document.getElementById(id)!
  for (const mode of ['hive','independent'] as const)
    el(mode).onclick = () => send({type:'reset',mode})
  el('play').onclick = () => send('toggle')
  el('rush').onclick = () => send({type:'rush'})
  el('disconnect').onclick = () => send({type:'disconnect'})
  return (s: Snapshot, running: boolean) => {
    const bonus = priorities(s)
    el('play').textContent = running ? 'Pause' : 'Run 4×'
    el('view').innerHTML = `
      <p>${s.mode === 'hive' ? 'Hive · Rule-based' : 'Independent'} &nbsp; / &nbsp; ${s.time}s
      ${s.time < s.rushUntil ? ' · Rush F' : ''}</p>
      <div>${s.cells.map(c => `<article>
        <b>Cell ${c.id}</b> · ${s.robots.find(r => r.job === c.id)?.id ? 'R' + s.robots.find(r => r.job === c.id)!.id : 'Open'}
        <aside style="color:var(--${c.part})">${'■'.repeat(c.stock) || 'STOP'}</aside>
        ${c.stock}/8 crates · +${bonus[c.id].toFixed(1)}s
      </article>`).join('')}</div>
      <p>${s.metrics.units} units &nbsp; / &nbsp; ${s.metrics.shortage} shortage cell-seconds</p>`
  }
}
