import { runShift, type Result, type RunOptions } from '../factory/run.ts'
import { schedules, type Schedule } from '../shared/contracts.ts'

// Reinforcement learning: a bandit picks the Hive's fleet-wide urgency
// multiplier. Owner: Person 3. Run it with `npm run train`.

export const arms = [0, 1, 2] as const

// Park-Miller generator, so every run is repeatable from its seed.
export function rng(seed: number) {
  let state = seed % 2147483647 || 1
  return () => (state = (state * 16807) % 2147483647) / 2147483647
}

// A family of surges around one base schedule. Only the timing varies: the
// rush starts on a whole second in [10, 150] and lasts 20–70 s; the surging
// cell stays the base schedule's. The base schedule itself comes first.
function family(base: Schedule, count: number, seed: number): Schedule[] {
  const random = rng(seed)
  const key = (s: Schedule) => `${s.rushAt}/${s.rushFor}`
  const seen = new Set([key(base)])
  const out: Schedule[] = [base]
  while (out.length < count) {
    const s = { ...base, rushAt: 10 + Math.floor(random() * 141), rushFor: 20 + Math.floor(random() * 51) }
    if (seen.has(key(s))) continue
    seen.add(key(s))
    out.push(s)
  }
  return out
}

// The bandit only ever sees the training family (surges on the training
// cell). The held-out family surges on the evaluation cell, so no held-out
// shift was seen during training. It is used only for the final comparison.
export const training = family(schedules.training, 20, 1)
export const heldOut = family(schedules.evaluation, 10, 2)

export interface Training {
  best: number
  // Average reward (negative shortage cell-seconds) per multiplier.
  value: Record<number, number>
  pulls: Record<number, number>
}

// Epsilon-greedy bandit. One pull = one headless Hive shift with that
// multiplier on a training schedule drawn at random.
export function train(shifts = 60, epsilon = 0.2, seed = 1): Training {
  const random = rng(seed)
  const value: Record<number, number> = { 0: 0, 1: 0, 2: 0 }
  const pulls: Record<number, number> = { 0: 0, 1: 0, 2: 0 }
  const greedy = () => arms.reduce((a, b) => value[b] > value[a] ? b : a)
  for (let i = 0; i < shifts; i++) {
    const arm = i < arms.length ? arms[i] : random() < epsilon ? arms[Math.floor(random() * arms.length)] : greedy()
    const schedule = training[Math.floor(random() * training.length)]
    const reward = -runShift({ mode: 'hive', multiplier: arm, schedule }).shortage
    pulls[arm]++
    value[arm] += (reward - value[arm]) / pulls[arm]
  }
  return { best: greedy(), value, pulls }
}

// Mean totals of one setup over a set of schedules.
export function evaluate(options: Omit<RunOptions, 'schedule'>, on: Schedule[] = heldOut): Result {
  const runs = on.map(schedule => runShift({ ...options, schedule }))
  const mean = (f: (r: Result) => number) => runs.reduce((sum, r) => sum + f(r), 0) / runs.length
  return { ...runs[0], shortage: mean(r => r.shortage), units: mean(r => r.units), deliveries: mean(r => r.deliveries), rejected: mean(r => r.rejected) }
}

// Independent vs rule-based Hive vs learned Hive on the held-out schedules,
// for the results table. Each row is the mean over every held-out schedule.
export function compare(learned: number, on: Schedule[] = heldOut): Result[] {
  return [
    evaluate({ mode: 'independent' }, on),
    evaluate({ mode: 'hive', policy: 'Rule-based', multiplier: 1 }, on),
    evaluate({ mode: 'hive', policy: 'Learned', multiplier: learned }, on),
  ]
}
