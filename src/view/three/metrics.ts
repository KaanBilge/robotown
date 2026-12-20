// Live figures for the metrics dashboard, without any DOM. It reads only the snapshot's
// shared metrics, so the preview driver and the real sim feed it the same way.
import { shift, type WarehouseSnapshot } from '../../shared/warehouse.ts'

/** Rates and recent averages look back this many simulated seconds. */
export const recent = 60

export interface Sample {
  time: number
  shipped: number
  /** Orders shipped per minute over the recent window. */
  rate: number
  /** Mean lead time of orders shipped in the recent window; null when none were. */
  lead: number | null
  backlog: number
  /** Robots charging, averaged over the recent window. */
  chargers: number
  /** Running totals, kept to measure later windows against. */
  leadTime: number
  charging: number
}

export interface Figures {
  shipped: number
  rate: number
  /** Mean lead time since the start; null before the first order ships. */
  lead: number | null
  recentLead: number | null
  backlog: number
  /** Change in backlog over the recent window. */
  backlogChange: number
  /** Robot-seconds spent charging since the start. */
  charging: number
  /** Share of all floor robot time spent charging, 0 to 1. */
  chargingShare: number
  chargingNow: number
  ports: number
}

export class MetricsHistory {
  samples: Sample[] = []

  /** Call after every sim step, or at least every frame. Keeps one sample a second for one shift. */
  record({ time, metrics: m }: WarehouseSnapshot) {
    const last = this.samples.at(-1)
    if (last && time < last.time) this.samples = []
    else if (last && time < last.time + 1) return
    const then = this.before(time)
    const span = then ? time - then.time : 0
    const shipped = then ? m.shipped - then.shipped : 0
    this.samples.push({
      time, shipped: m.shipped, backlog: m.backlog, leadTime: m.leadTime, charging: m.charging,
      rate: span ? shipped / span * 60 : 0,
      lead: then && shipped > 0 ? (m.leadTime - then.leadTime) / shipped : null,
      chargers: then && span ? (m.charging - then.charging) / span : 0
    })
    while (this.samples[0].time < time - shift) this.samples.shift()
  }

  /** The latest sample at least one window old, or the oldest while the window fills. */
  private before(time: number): Sample | undefined {
    for (let i = this.samples.length - 1; i >= 0; i--) if (this.samples[i].time <= time - recent) return this.samples[i]
    return this.samples[0]
  }

  figures(s: WarehouseSnapshot): Figures {
    const { metrics: m, time } = s
    const last = this.samples.at(-1), then = this.before(time)
    return {
      shipped: m.shipped,
      rate: last?.rate ?? 0,
      lead: m.shipped ? m.leadTime / m.shipped : null,
      recentLead: last?.lead ?? null,
      backlog: m.backlog,
      backlogChange: then ? m.backlog - then.backlog : 0,
      charging: m.charging,
      chargingShare: time && s.floor.length ? m.charging / (time * s.floor.length) : 0,
      // A robot holds its port from the moment it sets off, so count only those standing on it.
      chargingNow: s.floor.filter(r => r.port !== null && !r.travelRemaining &&
        r.at[0] === s.map.ports[r.port][0] && r.at[1] === s.map.ports[r.port][1]).length,
      ports: s.map.ports.length
    }
  }
}
