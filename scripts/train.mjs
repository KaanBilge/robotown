// npm run train — trains the bandit headlessly and prints the comparison.
import { train, compare, training, heldOut } from '../src/hive/train.ts'

const round = n => Math.round(n * 100) / 100
const t = train()
console.log(`Trained on ${training.length} rush schedules (cell ${training[0].cell}); evaluated on ${heldOut.length} held-out ones (cell ${heldOut[0].cell}).`)
console.log('learned multiplier:', t.best)
console.table(Object.fromEntries(Object.keys(t.value).map(arm =>
  [`×${arm}`, { 'mean reward': round(t.value[arm]), pulls: t.pulls[arm] }])))

const labels = ['Independent', 'Rule-based Hive (×1)', `Learned Hive (×${t.best})`]
console.log('Held-out comparison (mean per shift):')
console.table(compare(t.best).map((r, i) => ({ policy: labels[i], shortage: round(r.shortage), units: round(r.units), deliveries: round(r.deliveries) })))
