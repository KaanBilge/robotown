import { cycleSeconds, tick, type Snapshot, type Bonuses } from '../shared/contracts.ts'

export function priorities(s: Snapshot): Bonuses {
  const result = { A:0, B:0, C:0, D:0, E:0, F:0 }
  if (s.mode === 'hive') {
    for (const c of s.cells) {
      const seconds = (c.stock - c.progress) * cycleSeconds(s,c)
      result[c.id] = s.multiplier * Math.max(0, 30 - seconds)
    }
  }
  return result
}

export function shortageDelta(s: Snapshot) {
  return s.cells.filter(c => !c.stock).length * tick
}
