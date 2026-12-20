import { runShift, type Result } from '../factory/run.ts'

// Reinforcement learning: a bandit picks the Hive's fleet-wide urgency
// multiplier. Owner: Person 3. Run it with `npm run train`.

export const arms = [0, 1, 2] as const

export interface Training {
  best: number
  // Average reward (negative shortage cell-seconds) per multiplier.
  value: Record<number, number>
  pulls: Record<number, number>
}

// Epsilon-greedy bandit. One pull = one headless Hive shift with that multiplier.
export function train(shifts = 30, epsilon = 0.2, seed = 1): Training {
  let state = seed
  const random = () => (state = (state * 16807) % 2147483647) / 2147483647
  const value: Record<number, number> = { 0: 0, 1: 0, 2: 0 }
  const pulls: Record<number, number> = { 0: 0, 1: 0, 2: 0 }
  const greedy = () => arms.reduce((a, b) => value[b] > value[a] ? b : a)
  for (let i = 0; i < shifts; i++) {
    const arm = i < arms.length ? arms[i] : random() < epsilon ? arms[Math.floor(random() * arms.length)] : greedy()
    // TODO(Person 3): train on the training demand schedule once Person 4 adds it.
    //   Shifts are deterministic today, so each arm returns the same reward.
    const reward = -runShift({ mode: 'hive', multiplier: arm }).shortage
    pulls[arm]++
    value[arm] += (reward - value[arm]) / pulls[arm]
  }
  return { best: greedy(), value, pulls }
}

// Independent vs rule-based Hive vs learned Hive, for the results table.
export function compare(learned: number): Result[] {
  // TODO(Person 3): evaluate on the held-out demand schedule, not the training one.
  return [
    runShift({ mode: 'independent' }),
    runShift({ mode: 'hive', policy: 'Rule-based', multiplier: 1 }),
    runShift({ mode: 'hive', policy: 'Learned', multiplier: learned }),
  ]
}
