import { duration, tick, type Mode, type Policy, type Snapshot } from '../shared/contracts.ts'
import { sample } from '../shared/fixture.ts'
import { step, command } from './index.ts'

// Headless shifts and saved results. Owner: Person 4 (integration).

export interface RunOptions {
  mode: Mode
  policy?: Policy
  multiplier?: number
  // Called before every tick, e.g. to press Disconnect at a given second.
  each?: (s: Snapshot) => void
}

export interface Result {
  mode: Mode
  policy: Policy
  multiplier: number
  shortage: number
  units: number
}

// Runs one full shift without a browser and returns its totals.
export function runShift(options: RunOptions): Result {
  const s = sample(options.mode)
  command(s, { type: 'reset', mode: options.mode, policy: options.policy, multiplier: options.multiplier })
  for (let i = 0; i < Math.round(duration / tick); i++) {
    options.each?.(s)
    step(s)
  }
  return { mode: s.mode, policy: s.policy, multiplier: s.multiplier, ...s.metrics }
}

// TODO(Person 4): demand schedules (rush second, length and cell) passed in
//   RunOptions, one for training and a different one for evaluation.
// TODO(Person 4): keep finished browser runs in a results list so the view can
//   show two runs side by side after reset.
