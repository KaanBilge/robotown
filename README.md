# RoboTown — Collective Intelligence for Robot Fleets

**Three hours · Four people · One fleet controller**

Can a central reinforcement learning (RL) agent deliver more products than a greedy scheduler with the same robots, machines, and energy constraints? RoboTown tests that question in two identical isometric 3D factories running side by side.

The key decision is where to send the next available robot. The nearest job might be another iron pickup. If assembly already has iron and needs copper, a longer trip could get the next product out sooner.

## Factory layout

Each arrow represents a robot trip. Assembly consumes both processed iron and processed copper.

```mermaid
flowchart LR
    I[Iron depot] --> IP[Iron processing]
    C[Copper depot] --> CP[Copper processing]
    IP --> A[Assembly]
    CP --> A
    A --> D[Delivery]
    R[Robot needing power] -.-> S[Shared charging station]
```

- Robots cannot share a position. They move more slowly when carrying cargo.
- Batteries have limited capacity. Robots must travel to the charger and queue when it is busy.
- Machines take time to process materials and have limited buffers.
- Use one robot type for the demo. Robots can specialize through their assignments. Fleet size is still open.

## Controller interface

Whenever a robot becomes available, the central agent chooses its next task. Mask impossible assignments before selecting an action.

| ID | Action | Route or behavior |
|---|---|---|
| 0 | Transport raw iron | Iron depot → iron processing |
| 1 | Transport raw copper | Copper depot → copper processing |
| 2 | Transport processed iron | Iron processing → assembly |
| 3 | Transport processed copper | Copper processing → assembly |
| 4 | Deliver finished product | Assembly → delivery |
| 5 | Recharge | Travel to the shared charger and recharge |
| 6 | Wait | Stay idle |

**Observations** include station inventories, machine availability, robot positions, battery levels, current assignments, distances to stations, and the charging queue.

**Reward** should reflect production across the whole factory. The team still needs to define the reward formula and weights.

## Live comparison

| Decision | Conventional factory | HIVE factory |
|---|---|---|
| Dispatch | Choose the nearest available task | Use the learned fleet policy |
| Charging | Use a fixed battery threshold | Learn when to recharge |
| Objective | Optimize the next local decision | Maximize collective productivity |

Show products manufactured, energy consumed, machine utilization, and average delivery time for each factory. Start both runs under identical conditions and apply each audience intervention to both factories at the same simulated time.

- **Disable Robot**
- **Double Processing Time**
- **Disable Charging Station Temporarily**

Watch for queues, idle machines, and how quickly deliveries resume. Report the observed results even if the greedy scheduler wins.

## Proposed three-hour build plan

Team assignments are open. Suggested parallel workstreams are factory simulation, scheduling and RL, 3D visualization, and demo controls and metrics.

| Elapsed time | Milestone |
|---|---|
| 0–15 min | Assign owners. Agree on fleet size, simulation state, reward, and action masks. |
| 15–75 min | Build the production loop, greedy scheduler, RL interface, factory view, and metrics in parallel. |
| 75–135 min | Train the policy, connect both views, and wire up the three disruptions. |
| 135–165 min | Run matched comparisons and check collisions, charging, buffers, and assembly inputs. |
| 165–180 min | Rehearse the demo and record the comparison. |

Keep the scope small. Skip economic systems, per-robot neural networks, heterogeneous robots, procedural generation, custom robot models, complex physics, and LLMs.

## Elevator pitch

RoboTown uses reinforcement learning to coordinate a fleet of autonomous robots. A single controller learns how to keep production moving as batteries drain, machines slow down, and robots go offline. The factory demonstrates how the controller makes those decisions.
