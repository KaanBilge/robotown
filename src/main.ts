import { sample } from './shared/fixture.ts'
import { duration, tick, type Command } from './shared/contracts.ts'
import { step, command } from './factory/index.ts'
import { mount } from './view/index.ts'

const state = sample()
let running = false
const render = mount((action: Command | 'toggle') => {
  if (action === 'toggle') running = !running
  else {
    if (action.type === 'reset') running = false
    command(state,action)
  }
  refresh()
})
function refresh() {
  if (state.time >= duration) running = false
  render(state,running)
}
refresh()
setInterval(() => {
  if (running) {
    for (const { event, reason } of step(state))
      console.warn(`t=${state.time} rejected ${event.type} from robot ${event.robot}: ${reason}`)
    refresh()
  }
}, tick * 1000 / 4)
