# RoboTown robot capability spec

Matches `main` (robot planner and Kaan's 3D scene), PR #3 (factory, transfers and schedules) and the six-robot change.

Legend: ✅ in code · 🟡 visual only in the 3D scene · ⬜ proposed, not built

## 1. Robot types

| | Floor robot ("red" in the concept, yellow in 3D) | Rail robot ("blue" in the concept) |
|---|---|---|
| Role | Carries one pallet from the warehouse to a cell | Brings pallets down from upper rack levels to the warehouse pickup tile |
| Count | 6 ✅ | 1 shared gantry over the pickup tile 🟡; concept has one per rack ⬜ |
| Moves on | Lane tiles of the 13 × 9 grid, one tile at a time ✅ | Fixed rail above the racks (x along the rack, z lift) 🟡 |
| Decides | Its own job, route and charging ✅ | Nothing: it fetches pallets one at a time, in the order it hears claims ✅ |

**Recommendation:** keep the rail robot as a timed service in the factory, not a separate planner. Section 6 describes it.

## 2. Sensing: grid pathfinding only, no camera or raycast

- **Localization:** perfect. A robot knows its own tile and battery. ✅
- **Map:** full lane map, stations and one-way directions are known in advance. ✅
- **Obstacles:** a robot only checks whether a tile is free before entering it, like a 1-tile bumper or short-range lidar. It is not a raycast. ✅
- **World state:** cell stock and requests come from the shared snapshot. That is the "Hive view". ✅
- **Peer state:** other robots' intentions arrive only as messages (section 4). ✅ types, ⬜ most senders
- **No cameras or raycasts in the simulation.** They add nothing to grid decisions and would cost the time we don't have. The 3D view can draw a sensor cone in front of each robot as a visual cue. ⬜ optional for Kaan

## 3. Motion, load and battery

| Parameter | Value | Status |
|---|---|---|
| Simulation tick | 0.25 s | ✅ |
| Speed, empty | 1 tile/s | ✅ |
| Speed, loaded | 0.75 tile/s (1.33 s per tile) | ✅ |
| Tile size in 3D | 1 m, so 1 m/s empty and 0.75 m/s loaded | 🟡 |
| Pickup or drop transfer | 1 s; the deck lifts about 6 cm (pickup) or tips toward the bin (drop) | ✅ in PR #3, 🟡 animation |
| Capacity | 1 pallet = 4 crates of one colour | ✅ |
| Cell buffer | 8 crates (2 pallet slots) | ✅ |
| Battery | 100 units; 1 per empty tile, 2 per loaded tile; 0 while waiting | ✅ |
| Charging | 10 units/s at a dock (0 to 100 in 10 s) | ✅ |
| Charging ports | 4 on the south wall at (2,8), (4,8), (8,8) and (10,8) | ✅ |
| Job safety rule | Take a job only if trip + 2 × loaded leg + nearest dock + 15 spare ≤ battery | ✅ |
| Move guard | Never make a move after which the robot can't reach a dock | ✅ |
| Leave the dock early | At 60 or more, if work is waiting or another robot needs the dock | ✅ |

## 4. Communication

**Two channels:**

1. **Hive → all robots:** each tick it broadcasts an urgency bonus per cell, scaled by the policy multiplier (0, 1 or 2). It never steers a robot. ✅
2. **Robot → all robots (peer):** a `say` event, which the factory stores in `snapshot.messages`. ✅ plumbing (PR #3)

**Timing:** a message sent at tick *t* is read by the others at tick *t+1* (0.25 s latency). Robots can talk while driving or transferring. ✅ (PR #3)

**Range:** unlimited broadcast by default. ⬜ Optional: 4-tile radio range in peer mode, so the Hive's value shows more clearly.

| Message | Sent when | Receivers use it to | Status |
|---|---|---|---|
| `claim {cell}` | A robot takes a job | Skip that cell; the rail robot starts fetching that pallet early | ✅ |
| `path {next 3 tiles}` | Every move | Shown in the view; not yet used for planning | ✅ sent |
| `low {battery}` | No safe job is left | Charging robots release a dock at 60 or more | ✅ |
| `yield {tile}` | Blocked by a robot in front | That robot moves along its lane | ✅ sent |
| `seen {cell, stock}` | A cell within 2 tiles has 2 crates or fewer | Peer urgency bonus while the Hive is silent | ✅ (no measurable effect yet) |

## 5. Collision and right-of-way ✅

- **One-way lanes:** each aisle segment has one direction, so robots never meet head-on (`src/robots/lanes.ts`).
- **One robot per tile:** a robot enters a tile only if it is free now and nobody claimed it this tick. Swaps are impossible.
- **Priority when robots conflict:** heading to a dock > carrying a pallet > driving to the warehouse > idle. Ties go to the lower robot ID. Claims are resolved in ID order.
- **Blocked:** take a detour if it is at most 4 tiles longer; otherwise wait and ask the robot ahead to move along.
- **Docks:** one robot per dock. A robot with low battery that is already on a dock takes it over from a robot that reserved it but hasn't arrived.
- **Idle robots** step off stations so they don't block work.
- **3D collision boxes:** visual and selection only; the grid rules above are the real collision model. 🟡

## 6. Handoff protocol

**Rail robot → floor robot (warehouse pickup tile)**
1. The floor robot broadcasts `claim {cell}`. The rail robot starts fetching that pallet from the upper rack: 3 s each, one at a time (`fetchSeconds`). ✅
2. The floor robot arrives at the pickup tile and sends `startPickup`. ✅
3. If the pallet is ready, the 1 s transfer starts. Otherwise the robot waits for the remaining fetch time. ✅
4. `pickup` completes, and the robot is loaded. ✅

Announcing claims early hides the fetch time. That gives communication a measurable effect.

**Floor robot → cell**
`startDelivery` at the cell tile, a 1 s tip-off, then `deliver`. Stock goes up by 4, and production restarts if the cell was stopped. ✅

## 7. Failure handling

| Failure | Behaviour | Status |
|---|---|---|
| Hive disconnect | Bonuses go to 0; robots finish their jobs and choose by distance (later from peer `seen` messages) | ✅ / ⬜ peer |
| Lost claim or tile | The factory rejects the event with a reason; the robot retries next tick | ✅ PR #3 |
| Battery low | Move guard plus queueing for a dock; batteries never reach 0 (200 random shifts tested) | ✅ |
| All docks busy | Wait before the dock; a charger at 60 or more leaves | ✅ |
| Rail robot busy or slow | The floor robot waits at the pickup tile | ✅ |
| Robot breakdown (demo button) | Robot stops and broadcasts `low 0`; its job reopens; others route around it | ⬜ optional |

## 8. Other parameters to freeze before the final comparison

- Shift 180 s; cycle times 5, 7, 9, 6, 8 and 10 s for A–F. With six robots, the slower 1.5× times meet all demand and the Hive changes nothing. ✅
- Standard shift with 6 robots: independent 329 shortage cell-seconds and 105 units; Hive 309.5 and 106. ✅
- Demand schedules: standard (F rush at 60 s for 45 s), training (D at 30 s for 60 s), evaluation (B at 90 s for 45 s). ✅ PR #3
- RL: bandit over multiplier 0, 1 or 2; train on `training`, report on `evaluation`; label the policy Rule-based or Learned. ✅ skeleton
- Metrics: shortage cell-seconds, units, deliveries, rejected events. ✅
- Freeze the speeds, battery and cycle times by 17:25 so the comparison is fair.

## 9. Measured effect of communication (standard shift, 6 robots)

| Messages | Independent (shortage cell-s / units) | Hive |
|---|---|---|
| No claim broadcasts (rail starts fetching when the robot arrives) | 395.75 / 93 | 429.75 / 92 |
| Claim broadcasts (rail prefetches) | 330.75 / 104 | 301.25 / 107 |
| Plus peer `seen` reports | 330.75 / 104 | 301.25 / 107 |

Broadcasting claims cuts shortage by 16% for independent robots and 30% with the Hive. Peer `seen` reports don't change any result yet: robots rarely choose between several open jobs at once.
