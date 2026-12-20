# Parallel build guide

Start each branch from the latest main with `git switch -c <branch>`. Branch names below are suggestions. Each person can start immediately with `sample()` from [fixture.ts](../src/shared/fixture.ts). It returns a fresh state every call.

| Person and branch | Own these files | First 45 minutes |
|---|---|---|
| 1 · codex/factory | src/factory/, src/main.ts, src/shared/ | Replay a scripted claim, pickup and delivery. Check location, capacity and battery before accepting events. Add a headless shift runner. |
| 2 · codex/robots | src/robots/ | Replace Manhattan estimates with lane paths. Run one robot through warehouse pickup and delivery using zero bonuses. |
| 3 · codex/hive | src/hive/ | Evaluate urgent versus nearby jobs on fixture variants. Record per-mode results and write a matched-shift comparison using step. |
| 4 · codex/view | src/view/, index.html | Draw lanes, warehouse, docks, colored stacks and yellow robots on Canvas from a static sample. Preserve controls. |

Add tests in separate `tests/<role>.test.mjs` files. Person 1 coordinates changes to shared types and dependencies. Merge small changes at minutes 45, 90 and 135. Keep exported signatures stable so the other branches still build.

## Common priorities and acceptance cases

P0 is the first integrated demo. Complete it before P1. At minute 135 stop adding features and verify a repeatable run.

| Priority | Use case | Acceptance check | Owner |
|---|---|---|---|
| P0 | Supply a starving cell | One robot claims an empty cell, visits the warehouse, picks up four crates and unloads at the requested tile. Production resumes and the job clears. | 2 + 1 |
| P0 | Avoid conflicts | Four robots choose in ID order. No two claim the same cell, occupy the same tile or swap through one another. A waiting robot retries next tick. | 2 |
| P0 | Choose between distance and need | Set F stock to zero on a fresh sample. Robot 1 picks B independently and F with Hive. | 3 + 2 |
| P0 | See a shortage | Each finished cycle removes one visible crate. A stopped cell turns red. Two empty cells for five seconds add ten shortage cell-seconds. | 4 + 3 |
| P0 | Compare shifts | Start each mode from reset, run 720 ticks, double F demand during [60,105) and retain both totals. Repeating a mode reproduces its totals. | 1 + 3 + 4 |
| P0 | Lose Hive connectivity | Disconnect during a delivery. Existing jobs survive, all bonuses become zero and the next claim uses distance. | 2 + 4 |
| P1 | Recharge safely | Reject jobs without enough battery to finish and reach a dock. Reserve a free dock, charge to 100 and release. Never assign one dock twice. | 2 + 1 |
| P1 | Show cargo movement | Animate pickup, slower loaded travel and unloading without changing simulation time. | 4 |
| P2 | Learn a bonus multiplier | Train only after matched runs work. Report held-out results separately and identify the policy in the UI. | 3 |

If charging is unfinished, use the same generous battery budget for both demo runs and disclose it. Avoid claiming a performance gain until both modes complete real deliveries.

## Integration contract

[contracts.ts](../src/shared/contracts.ts) defines the data. The factory owns mutable state. Planners, scoring and rendering read the snapshot without mutating it.

1. The browser sends reset, rush or disconnect through `command`. Play/pause belongs to the browser. Reset creates a clean shift. Manual disruptions belong in a separate demo run.
2. Each `step` starts a scheduled rush at second 60, calls `priorities(s)` for per-cell bonuses in seconds, then calls `plan(s, bonuses)` for ordered events. The robots module owns all route and reservation decisions. The starter planner emits claims only.
3. Person 1 applies events, counts empty cells, advances production, updates travel timers and requests, then advances time by 0.25 seconds. A request is keyed by cell ID and stays suppressed while a robot has that job.
4. The view receives the updated state through the render function returned by `mount(send)`. Save completed results before reset.

### Event rules

The factory checks every event and applies them in the order given. An illegal event changes nothing. `apply` and `step` return each one as `{ event, reason }`, and the browser logs them to the console. Retry on a later tick.

Every event is refused while the robot is travelling or in the middle of a transfer.

| Event | Accepted when |
|---|---|
| claim | The robot has no job and no dock, and the cell's request is open. |
| move | The target is the next tile along a one-way lane, no robot occupies it, and the battery covers the cost of 1 empty or 2 loaded. |
| startPickup | The robot has a job, is unloaded and stands on the warehouse tile. The load arrives after `transferSeconds`. |
| startDelivery | The robot is loaded, stands on its job's cell tile and the cell holds at most four crates. The stock arrives after `transferSeconds`. |
| pickup, deliver | Same conditions as the start events, applied at once. The factory emits these itself when a transfer finishes. Scripts may use them directly. |
| reserveDock | The robot has no job and no dock, the index exists and no robot holds that dock. |
| charge | The robot stands on the dock it reserved. |
| releaseDock | The robot stands on the dock it reserved with at least 60 battery. A robot that has not arrived may also release, when another robot with no job, no dock and less than 100 battery is already standing on that dock. |
| say | Always, even while travelling or transferring. The factory stamps the sender's ID on the message and puts it in `snapshot.messages`. |

A tile is occupied for the whole tick by any robot that starts the tick on it, and stays occupied until a robot leaving it has finished travelling. A follower can therefore enter only after the leader arrives at its next tile.

### Messages, policy and schedules

- **Messages.** Each tick the planner reads `snapshot.messages`, which holds what robots said on the previous tick. The factory then clears the list and refills it from this tick's `say` events, so the view sees the current tick's messages.
- **Policy and multiplier.** `snapshot.policy` is `Rule-based` or `Learned` and `snapshot.multiplier` scales the Hive bonuses. A fresh sample has `Rule-based` and 1. `reset` can set both.
- **Demand schedules.** `snapshot.schedule` is `{ rushAt, rushFor, cell }`: that cell consumes at double rate for `rushFor` seconds from `rushAt`. `schedules` in [contracts.ts](../src/shared/contracts.ts) has `standard` (F at 60 s for 45 s, the demo shift), `training` (D at 30 s for 60 s) and `evaluation` (B at 90 s for 45 s). `reset` installs one and defaults to `standard`. The Rush button still doubles the schedule's cell for 45 seconds.

### Headless runs

`step(s, planner?)` advances one tick. `runShift(options)` from [run.ts](../src/factory/run.ts) runs all 720 ticks on a fresh sample and returns `{ mode, policy, multiplier, shortage, units, deliveries, rejected }`.

| Option | Use |
|---|---|
| `mode` | Required. `hive` or `independent`. |
| `policy`, `multiplier` | The Hive policy label and bonus multiplier for the shift. |
| `schedule` | The demand surge. Train on `schedules.training` and report on `schedules.evaluation`. |
| `setup(s)` | Edit the fresh state before the first tick, for example to vary starting stock. |
| `each(s)` | Runs before every tick, for example to disconnect the Hive at a given second. |
| `planner(s)` | Replace dispatch, for example with scripted events. |

Shifts are deterministic, so one schedule gives one result per multiplier. Use `setup` to vary the start if training needs more than one sample per arm.

Coordinates are integer [x,y] tiles from the top left. Station positions are service tiles on the lanes. Draw buildings beside those tiles. Move one cardinal tile when travelRemaining is zero and wait for it to expire before another move or service event. Robot IDs start at 1. Dock indices start at 0. Cell progress is the fraction of one cycle completed. Stock counts crates. A pallet holds four crates and capacity is eight per cell.
