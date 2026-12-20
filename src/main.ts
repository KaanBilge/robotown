import { sample } from './shared/fixture.ts'
import { duration, tick, type Command, type Mode, type Result } from './shared/contracts.ts'
import { step, command } from './factory/index.ts'
import { mount } from './view/index.ts'

const state = sample()
let running = false
// A shift counts for the comparison only if nobody pressed Rush or Disconnect during it.
let started: Mode = state.mode, standard = true, rejected = 0
// The latest completed standard shift per mode, kept across resets so both stay on screen.
const results: Partial<Record<Mode, Result>> = {}
const board = document.createElement('p')
document.getElementById('view')!.after(board)

const render = mount((action: Command | 'toggle') => {
  if (action === 'toggle') running = !running
  else {
    if (action.type === 'reset') {
      running = false
      started = action.mode
      standard = true
      rejected = 0
    } else standard = false
    command(state,action)
  }
  refresh()
})
function refresh() {
  if (state.time >= duration) {
    running = false
    if (standard) results[started] = { mode: started, policy: state.policy,
      multiplier: state.multiplier, ...state.metrics, rejected }
  }
  render(state,running)
  const line = (mode: Mode, name: string) => {
    const r = results[mode]
    return `${name} ${r ? `${r.units} units, ${r.shortage} shortage cell-seconds` : 'not run yet'}`
  }
  board.textContent = `Completed shifts: ${line('hive','Hive')} / ${line('independent','Independent')}`
}
refresh()
setInterval(() => {
  if (running) {
    for (const { event, reason } of step(state)) {
      rejected++
      console.warn(`t=${state.time} rejected ${event.type} from robot ${event.robot}: ${reason}`)
    }
    refresh()
  }
}, tick * 1000 / 4)
