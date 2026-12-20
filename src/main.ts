import { sample } from './shared/fixture.ts'
import { duration, tick, type Command } from './shared/contracts.ts'
import { step, command } from './factory/index.ts'
import { mount } from './view/index.ts'

const state = sample()
let running = false
let speed = 4
let elapsed = 0
let last = performance.now()
const render = mount((action: Command | 'toggle') => {
  if (action === 'toggle') running = !running
  else {
    if (action.type === 'reset') {
      running = false
      elapsed = 0
    }
    command(state,action)
  }
  last = performance.now()
  refresh()
}, value => { speed = value })
function refresh() {
  if (state.time >= duration) running = false
  render(state, running, elapsed)
}
refresh()
function frame(now: number) {
  if (running) {
    elapsed += Math.max(0, Math.min(0.25, (now - last) / 1000)) * speed
    while (elapsed >= tick && state.time < duration) {
      for (const { event, reason } of step(state))
        console.warn(`t=${state.time} rejected ${event.type} from robot ${event.robot}: ${reason}`)
      elapsed -= tick
    }
    refresh()
  }
  last = now
  requestAnimationFrame(frame)
}
requestAnimationFrame(frame)
