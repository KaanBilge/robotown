// npm run train — trains the bandit headlessly and prints the comparison.
import { train, compare } from '../src/hive/train.ts'

const t = train()
console.log('learned multiplier:', t.best, t.value, t.pulls)
console.table(compare(t.best))
