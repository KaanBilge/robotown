// Camera shots for the demo. Pure geometry from the map, so tests can check every pose.
import type { WarehouseMap } from '../../shared/warehouse.ts'
import { shelfHeight, type Point } from './motion.ts'

export interface Shot {
  name: string
  /** The camera drifts from `eye` to `eyeTo` while it holds the shot. */
  eye: Point
  eyeTo: Point
  target: Point
}
export interface Pose { eye: Point, target: Point }

export const travelSeconds = 3, holdSeconds = 6

export function shots(map: WarehouseMap): Shot[] {
  const { width: w, height: h, delivery, pile, ship, ports, racks } = map
  const mid = (w - 1) / 2, top = shelfHeight(racks[0].levels)
  const [px, pz] = pile.area.at, dock = delivery.area.at
  const aisle = racks[1].rail, [north, south] = racks[1].rows
  const charge = (ports[0][0] + ports[ports.length - 1][0]) / 2
  const out = ship.area.at[0] + ship.area.size[0] / 2 - 0.5
  return [
    { name: 'Overview', eye: [mid + 3, 27, h / 2 + 21], eyeTo: [mid - 3, 25, h / 2 + 20], target: [mid, 0, h / 2 + 1.2] },
    { name: 'Delivery', eye: [px + 6, 6.5, h + 5], eyeTo: [px + 3, 5.5, h + 6], target: [(dock[0] + px + 1) / 2, 0.6, pz] },
    { name: 'Racks', eye: [aisle + 4, top + 3.5, south + 7], eyeTo: [aisle + 2.5, top + 2.5, south + 5.5], target: [aisle, 1.4, (north + south) / 2 + 2] },
    { name: 'Charging', eye: [charge - 4, 4.2, h + 4.5], eyeTo: [charge + 3, 3.8, h + 4.5], target: [charge, 0.3, ports[0][1] - 1] },
    { name: 'Shipping', eye: [out + 5, 5.5, h + 5], eyeTo: [out + 4, 4.5, h + 3], target: [out - 1, 0.3, ship.area.at[1] - 1] }
  ]
}

const smooth = (k: number) => k * k * (3 - 2 * k)
const blend = (a: Point, b: Point, k: number): Point => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]

/** Fly from `from` through `list`, holding each shot. Past the end it repeats, or stays on the last shot. */
export function tourPose(from: Pose, list: Shot[], seconds: number, loop: boolean): Pose & { shot: number, done: boolean } {
  const leg = travelSeconds + holdSeconds, index = Math.floor(seconds / leg)
  const done = !loop && index >= list.length
  const shot = done ? list.length - 1 : index % list.length
  const t = done ? leg : seconds - index * leg
  const to = list[shot], previous = list[(shot + list.length - 1) % list.length]
  const start = index === 0 ? from : { eye: previous.eyeTo, target: previous.target }
  if (t >= travelSeconds) return { shot, done, target: to.target, eye: blend(to.eye, to.eyeTo, (t - travelSeconds) / holdSeconds) }
  const k = smooth(t / travelSeconds)
  return { shot, done, eye: blend(start.eye, to.eye, k), target: blend(start.target, to.target, k) }
}
