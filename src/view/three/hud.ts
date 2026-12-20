// The metrics dashboard over the 3D warehouse: four tiles, each with its recent history.
import type { WarehouseSnapshot } from '../../shared/warehouse.ts'
import { MetricsHistory, type Figures, type Sample } from './metrics.ts'

export interface Hud {
  /** Call after every sim step so no history is lost at high speed. */
  record(s: WarehouseSnapshot): void
  /** Call every frame. It redraws only when something changed. */
  show(s: WarehouseSnapshot): void
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`
const duration = (seconds: number) => seconds < 100 ? `${Math.round(seconds)} s` : `${Math.floor(Math.round(seconds) / 60)} min ${Math.round(seconds) % 60} s`
const orders = (n: number) => `${n} order${n === 1 ? '' : 's'}`

interface Tile {
  label: string
  value(f: Figures): string
  note(f: Figures): string
  /** What the line shows, also the tooltip's caption. */
  trend: string
  point(s: Sample): number | null
  format(v: number): string
}

const tiles: Tile[] = [
  {
    label: 'Shipped orders', value: f => String(f.shipped), note: f => `${f.rate.toFixed(1)} per min, last minute`,
    trend: 'shipped per min', point: s => s.rate, format: v => v.toFixed(1)
  },
  {
    label: 'Mean lead time', value: f => f.lead === null ? '–' : duration(f.lead),
    note: f => f.recentLead === null ? 'None shipped in the last minute' : `${duration(f.recentLead)} in the last minute`,
    trend: 'lead time', point: s => s.lead, format: duration
  },
  {
    label: 'Backlog', value: f => orders(f.backlog),
    note: f => f.backlogChange ? `${f.backlogChange > 0 ? '▲' : '▼'} ${Math.abs(f.backlogChange)} in the last minute` : 'Steady over the last minute',
    trend: 'open orders', point: s => s.backlog, format: v => String(v)
  },
  {
    label: 'Charging time', value: f => duration(f.charging),
    note: f => `${f.chargingNow} of ${f.ports} ports busy · ${(f.chargingShare * 100).toFixed(0)}% of robot time`,
    trend: 'robots charging', point: s => s.chargers, format: v => v.toFixed(1)
  }
]

const width = 220, height = 34, pad = 3
const svg = <K extends keyof SVGElementTagNameMap>(name: K, parent: Element, className: string) => {
  const e = document.createElementNS('http://www.w3.org/2000/svg', name)
  e.setAttribute('class', className)
  parent.append(e)
  return e
}
const html = (name: string, parent: Element, className: string) => {
  const e = document.createElement(name)
  e.className = className
  parent.append(e)
  return e
}

function createTile(root: HTMLElement, spec: Tile) {
  const box = html('section', root, 'tile')
  html('h2', box, '').textContent = spec.label
  const value = html('strong', box, ''), note = html('p', box, '')
  const plot = html('div', box, 'plot')
  const chart = svg('svg', plot, '')
  chart.setAttribute('viewBox', `0 0 ${width} ${height}`)
  chart.setAttribute('preserveAspectRatio', 'none')
  chart.setAttribute('aria-hidden', 'true')
  const line = svg('path', chart, 'line'), cross = svg('path', chart, 'cross')
  const tip = html('span', plot, 'tip')
  let samples: Sample[] = [], pointer: number | null = null

  const x = (time: number) => {
    const from = samples[0].time, to = samples[samples.length - 1].time
    return to > from ? (time - from) / (to - from) * width : width
  }
  function hover() {
    const hit = pointer !== null && samples.length > 1
    cross.setAttribute('d', '')
    tip.hidden = !hit
    if (!hit) return
    const near = samples.reduce((a, b) => Math.abs(x(b.time) - pointer! * width) < Math.abs(x(a.time) - pointer! * width) ? b : a)
    const v = spec.point(near), at = x(near.time)
    cross.setAttribute('d', `M${at} 0V${height}`)
    tip.textContent = `${v === null ? 'none shipped' : `${spec.format(v)} ${spec.trend}`} at ${clock(near.time)}`
  }
  plot.addEventListener('pointermove', e => {
    const r = plot.getBoundingClientRect()
    pointer = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width))
    hover()
  })
  plot.addEventListener('pointerleave', () => { pointer = null; hover() })

  return (f: Figures, history: Sample[]) => {
    samples = history
    value.textContent = spec.value(f)
    note.textContent = spec.note(f)
    const points = samples.map(s => spec.point(s))
    const top = Math.max(1, ...points.map(v => v ?? 0))
    let d = '', drawing = false
    points.forEach((v, i) => {
      if (v !== null) d += `${drawing ? 'L' : 'M'}${x(samples[i].time).toFixed(1)} ${(height - pad - v / top * (height - 2 * pad)).toFixed(1)}`
      drawing = v !== null
    })
    line.setAttribute('d', d)
    hover()
  }
}

/** Fill `root` with the dashboard. Styles are in hud.css. */
export function createHud(root: HTMLElement): Hud {
  const history = new MetricsHistory()
  const draw = tiles.map(t => createTile(root, t))
  let drawn = ''
  return {
    record(s) { history.record(s) },
    show(s) {
      history.record(s)
      const f = history.figures(s), state = JSON.stringify([f, history.samples.at(-1)?.time, history.samples.length])
      if (state === drawn) return
      drawn = state
      for (const d of draw) d(f, history.samples)
    }
  }
}
