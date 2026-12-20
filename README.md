# RoboTown — Hive-assisted factory logistics

## Start here

Use Node 22.18+ and npm. From a fresh checkout run

```sh
npm ci
npm run dev
```

Open the local URL printed by Vite. Run `npm test` and `npm run build` before merging.

**Run a shift** — Choose Hive or Independent, then press Run. Switching modes resets the floor. Select a robot to see its job and route, or a cell to see its request and cycle time. In 3D, drag to orbit, right-drag to pan, scroll to zoom and click the percentage to reset the camera. Choose 1× to inspect a transfer.

**Shift comparison** keeps the latest completed standard run for each mode until you reload. Manual rushes and Hive disconnects are separate demos. The scheduled rush at 01:00 runs in both modes.

**Stack** — Strict TypeScript, Vite, Three.js, cannon-es, HTML/CSS and Node's built-in test runner. The WebGL 2 view falls back to a pannable Canvas 2D floor if the browser cannot create a WebGL context. The factory, dispatch and crate tests run headlessly in Node.

**[Pick your role and first use case](docs/team.md)** · [Shared types](src/shared/contracts.ts) · [Sample factory](src/shared/fixture.ts) · [Executable examples](tests/contracts.test.mjs)

## Final sprint: who owns what (16:30–17:45)

Everyone starts from this branch. Search for `TODO(<name>)` to find your tasks. Shared types live in [contracts.ts](src/shared/contracts.ts): robot `Message`s, the `say` event, `snapshot.messages`, `snapshot.policy` and `snapshot.multiplier`. Change them only through Person 4.

| Who | Owns | Start here | Done when |
|---|---|---|---|
| Kaan · visuals | `src/view/`, `index.html` | [scene.ts](src/view/scene.ts) | 3D floor with one-way lanes, moving robots and crates, collision boxes, robot messages and policy label on screen. |
| sude · robot communication | `src/robots/` | [comms.ts](src/robots/comms.ts) | Robots broadcast claim, path, low-battery and yield messages, and share low cells peer to peer when the Hive is disconnected. |
| Person 3 · RL and evaluation | `src/hive/`, `scripts/` | [train.ts](src/hive/train.ts), `npm run train` | The bandit learns a multiplier on the training schedule; the table compares independent, rule-based and learned on the held-out one. |
| Person 4 · integration | `src/factory/`, `src/shared/`, `src/main.ts` | [run.ts](src/factory/run.ts) | Demand schedules for training and evaluation, saved results shown side by side, tests green, PRs merged. |

| Time | Checkpoint |
|---|---|
| 16:45 | Template merged; everyone branches from main. |
| 17:10 | Every part merged, even with placeholder visuals. |
| 17:25 | Feature freeze. Run matched shifts and record the numbers. |
| 17:35 | Rehearse: independent, rule-based Hive, learned Hive, then Disconnect Hive with robots talking. |

If RL isn't ready, demo the rule-based Hive.

## Experiment

**Four people · Three hours · One live experiment**

Can shared priorities help autonomous robots keep an automotive assembly floor supplied? Run the same shift twice, first with independent robots and then with Hive assistance. Compare how long workstations sit idle waiting for parts.

## The factory

A warehouse serves six assembly cells with changing demand. A fixed conveyor could feed one route. Here, the same four low-profile mobile robots can redirect pallets to whichever cells need them next.

- Place the warehouse along the north wall, cells A–F in two rows of three, and two charging docks along the south wall. Connect them with a loop and a central aisle.
- Use three crate colors for distinct part categories. Pair A/D, B/E and C/F by color. Each cell consumes one category. The warehouse always has loaded pallets ready.
- Give each cell two pallet slots. Start with one full pallet of four crates. Open one replenishment request whenever a slot is free and no delivery is reserved.
- Each production cycle consumes one crate and counts as one completed unit. Start with cycle times of 5, 7, 9, 6, 8 and 10 simulated seconds for A–F. Pause the production clock while empty. Resume on delivery.
- Remove empty pallets automatically. Skip return trips, finished-goods transport and detailed part models for this build.

These are starting values for the demo. Tune travel and consumption together before comparing modes, then freeze both.

## Who makes each decision?

**The Hive ranks requests.** It sees inventories, consumption rates, inbound loads, robot positions and batteries, and dock occupancy. It broadcasts an urgency bonus for each cell. It never steers a robot or assigns it a destination.

**Each robot chooses and executes its own job.** When idle, it filters out reserved jobs and trips that would leave too little energy to reach a dock. It scores the rest, claims one request, drives to the warehouse, lifts a pallet and delivers it. If no trip is safe, it heads to a free dock or queues. If there is no work, it waits.

| Mode | Local decision |
|---|---|
| Independent | Choose the shortest feasible pickup and delivery trip. |
| Hive-assisted | Maximize urgency bonus in seconds minus estimated trip time in seconds. |
| Hive disconnected | Set bonuses to zero. Finish claimed jobs and choose future trips independently. |

Use the same navigation, battery rules and reservations in every mode. Resolve simultaneous claims in robot ID order and retry after a failed claim. Reserve the next tile before moving and yield when occupied. Use one-way aisles to limit deadlocks.

Robots head out from the warehouse, descend the outside aisles and return up the central aisle. The middle row runs west and the charging row leads inward. The planner allows short detours and budgets 15 extra battery units for each trip. A robot can leave a charger at 60% when work or another robot is waiting. An arriving robot can hand its reservation to a robot already at the dock.

### Intelligence milestone

Start with a rule that gives a larger bonus to cells closer to running out. For example, use `max(0, 30 - secondsOfStockLeft)`, with zero seconds of stock for a stopped cell.

Once the simulation runs without graphics, try a small reinforcement learning experiment. A single bandit agent chooses a fleet-wide urgency multiplier from 0, 1 or 2 for each training shift. Reward it with negative total shortage seconds. Evaluate the learned choice on a separate demand schedule. Label the active policy **Rule-based** or **Learned** accurately. If training misses the integration deadline, demo the rule and keep the same interface.

## Cargo and cell physics

The factory ticks every 0.25 seconds. A robot holds its service tile for a one-second transfer at each end of a trip. The factory credits four crates only when unloading finishes. Each cycle removes one crate from the oldest pallet. A stopped cell lights up red and resumes on delivery.

Each moving pallet supports four upright rigid bodies. Gravity and contacts determine their vertical motion at 90 Hz. Lateral guides keep the stack over the forks. Each pallet has its own contact simulation, while lane reservations keep robots apart. Factory inventory and production stay deterministic across frame rates. The [loose-crate preview](src/view/three/demo.html) uses a tipping deck and unrestrained boxes in a shared world.

Robots travel at one tile per second unloaded and a nominal 75% of that speed loaded. Travel times round up to the next simulation tick. Empty and loaded moves cost one and two battery units respectively. Robots start at 100 and recharge 10 units per second.

## Work delegation

Use one shared simulation and one browser view. These numbered roles can be claimed at kickoff. Each person owns a separate module.

| Owner | Owns | First handoff by minute 45 | Done when |
|---|---|---|---|
| 1 — Factory and integration | Simulation clock, layout, cell inventory, requests, reset and main loop | A running shift with a fixed map and six cells consuming crates | A delivery restarts a stopped cell and reset reproduces the initial state. |
| 2 — Robot autonomy | Job selection, reservations, routes, battery and docks | One robot completes a pickup and delivery using zero bonuses | Four robots share the floor without duplicate claims or overlapping tiles and can recharge. |
| 3 — Hive and evaluation | Priority function, independent baseline, shortage counters and optional training | A pure priority function and a test where a distant empty cell outranks a nearby stocked cell | Both modes produce comparable totals and the active policy is identified. |
| 4 — Visualization and demo | Isometric floor, robots, stacks, status lights, controls and results | Render the initial snapshot with placeholder shapes | The audience can see shortages, trigger a rush, disconnect the Hive and compare runs. |

### Agree on these handoffs in the first 15 minutes

- Person 1 publishes the map, tick duration and a sample snapshot containing time, cells, robots, requests and docks. Everyone uses the same IDs and tile coordinates.
- Person 3 provides `priorities(snapshot)` returning bonus seconds by cell ID. Person 2 can start with all zeros.
- Person 2 returns robot movement, claim, pickup and delivery events. Person 1 applies events to the shared state once per tick. Person 3 counts empty cells each tick.
- Person 4 renders snapshots and sends reset, rush and disconnect commands to Person 1. The renderer never advances production.

## Three-hour build plan

| Minutes | Team checkpoint |
|---|---|
| 0–15 | Claim roles, run the starter, and inspect the shared snapshot and map. |
| 15–45 | Build the first handoffs in parallel using the sample snapshot. |
| 45–90 | Person 1 integrates the first visible delivery. Scale to four robots and verify inventory, reservations and charging. |
| 90–135 | Connect priorities, rush demand, disconnect and metrics. Try training only once headless runs work. |
| 135–165 | Freeze features. Run matched shifts, fix stalls and verify counters. Keep the rule-based Hive if needed. |
| 165–180 | Rehearse the comparison and save results. |

## Demo and success criteria

1. Run a 180-second simulated shift at accelerated speed. At second 60, **Rush Order** doubles cell F's consumption rate for 45 seconds.
2. Reset and replay with Hive assistance using the same starting state and timed rush. Keep the first result visible.
3. Compare **shortage cell-seconds** and completed units. Two cells empty for five seconds count as ten cell-seconds. Report the measured outcome even if independent robots win.
4. In a separate live run, press **Disconnect Hive**. Verify robots keep moving, finish their current jobs and claim new work without guidance.

If time runs short, cut training, decorative models and animation polish first. Preserve the working delivery loop, both dispatch modes, the repeatable rush and the comparison.
