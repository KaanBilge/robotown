import { duration, type Mode, type Policy, type Result, type Schedule, type Snapshot } from '../shared/contracts.ts'
import { sample } from '../shared/fixture.ts'
import { command, step, type Planner } from './index.ts'

export type { Result }

export interface RunOptions {
  mode: Mode
  policy?: Policy
  multiplier?: number
  // The demand surge to run. Defaults to schedules.standard, the demo shift.
  schedule?: Schedule
  // Edits the fresh state before the first tick, e.g. to vary starting stock.
  setup?: (s: Snapshot) => void
  // Called before every tick, e.g. to press Disconnect at a given second.
  each?: (s: Snapshot) => void
  // Replaces dispatch, e.g. with scripted events.
  planner?: Planner
}

// Runs one full shift without a browser and returns its totals.
export function runShift(options: RunOptions): Result {
  const s = sample(options.mode)
  command(s, { type: 'reset', mode: options.mode, policy: options.policy,
    multiplier: options.multiplier, schedule: options.schedule })
  options.setup?.(s)
  let rejected = 0
  while (s.time < duration) {
    options.each?.(s)
    rejected += step(s, options.planner).length
  }
  return { mode: options.mode, policy: s.policy, multiplier: s.multiplier, ...s.metrics, rejected }
}
