import type { Event, Message, Snapshot } from '../shared/contracts.ts'

// Robot-to-robot communication. Owner: sude.
//
// plan() calls talk() after deciding this tick's events. Each returned 'say'
// event is broadcast: the factory copies it into snapshot.messages, so every
// robot (and the view) can read it on the next tick through heard().
//
// Message kinds are defined in src/shared/contracts.ts (Message).

// Messages robots should broadcast this tick, given what they just decided.
export function talk(s: Snapshot, events: Event[]): Event[] {
  const out: Event[] = []
  const say = (robot: number, message: Message) => out.push({ type: 'say', robot, message })

  // Working example: announce every claim.
  for (const e of events) if (e.type === 'claim') say(e.robot, { from: e.robot, kind: 'claim', cell: e.cell })

  // TODO(sude): 'path' — each moving robot shares its next 3 tiles.
  // TODO(sude): 'low' — a robot that needs a dock says so, with its battery.
  // TODO(sude): 'yield' — a robot blocked by another asks it to move along.
  // TODO(sude): 'seen' — when s.mode is 'independent' (Hive off), robots share
  //   cells they saw running low, and options() in index.ts uses them as bonuses.
  void s
  return out
}

// Messages from other robots during the last tick.
export function heard(s: Snapshot, robot: number): Message[] {
  return s.messages.filter(m => m.from !== robot)
}
