# ViVaSim — Technical Architecture & Algorithms (`tech.md`)

This document describes the technology stack, data model, pathfinding, feasibility rules, optimization algorithms, conflict resolution engine, and rendering pipeline powering **ViVaSim**.

---

## 1. Tech Stack

| Layer | Technology | Purpose |
| --- | --- | --- |
| **Framework** | React 18 | Component state & declarative 3-column workspace |
| **Language** | TypeScript 5 (`strict: true`) | Exact schemas and compile-time safety |
| **Bundler** | Vite 6 | Fast dev server and production bundling |
| **Styling** | Tailwind CSS 3 | Utility-first dark-mode UI |
| **Icons** | `lucide-react` | Crisp toolbar, table, and status iconography |
| **Rendering** | HTML5 2D Canvas | HiDPI (`devicePixelRatio`) 50×50 grid, route overlays, and animated drones |
| **Architecture** | 100% Client-Side | Zero backend, API, database, authentication, or external routing libraries |

---

## 2. Module Layout

```
src/
├── types.ts                  # Exact data schemas & interfaces
├── data/presets.ts           # Default 50×50 terrain, 3 drones, 7 tasks
├── engine/
│   ├── constants.ts          # Grid, energy, SA, and conflict constants
│   ├── prng.ts               # Deterministic Mulberry32 PRNG
│   ├── pathfinding.ts        # Terrain- & altitude-aware A* + MinHeap + cache
│   ├── feasibility.ts        # 9 ordered hard feasibility checks + over-allocation check
│   ├── timeline.ts           # Discrete tick-by-tick timeline builder (subSteps)
│   ├── conflictResolver.ts   # Conflict detection & resolution cascade
│   ├── scoring.ts            # Normalized multi-objective cost function
│   └── deliveryPlanner.ts    # Greedy Baseline, Simulated Annealing, and Manual planners
└── components/
    ├── TablesPanel.tsx       # Drones, Tasks, Regions CRUD tables
    ├── GridCanvas.tsx        # 50×50 HiDPI canvas + toolbar + playback + telemetry
    └── ResultsPanel.tsx      # Controls, sliders, comparison table, logs
```

---

## 3. Pathfinding — Terrain- & Altitude-Aware A\* (`src/engine/pathfinding.ts`)

- **Movement:** 4-directional cardinal neighbors only (`N, E, S, W`) to prevent diagonal corner-cutting through No-Fly Zones.
- **Impassability:** Cell `v` is blocked if `v.isNoFlyZone === true` or `v.altitude > drone.peakAltitude`.
- **Edge Cost (`u -> v`):**
  ```
  stepCost = 1 + 0.5 * (max(0, v.altitude - u.altitude) / 100)
  ```
  Climbing `+100m` adds `+50%` energy cost to that transition. Energy used is `stepCost * drone.consumptionRate`.
- **Heuristic:** Admissible Manhattan distance `|v.x - goal.x| + |v.y - goal.y|`.
- **Tie-Breaking:** Lowest `f = g + h`, then lowest `h`, then lowest `y`, then lowest `x`.
- **Data Structure:** Custom binary **min-heap** (`MinHeap`) for `O(log n)` open-set operations.
- **Caching:** Keyed by `` `${gridVersion}|${peakAltitude}|${start.x},${start.y}|${goal.x},${goal.y}` `` so drones sharing `peakAltitude` share cached paths. Any terrain/region/NFZ change increments `gridVersion` to invalidate stale entries. Temporary single-cell detour blocks bypass the cache.

---

## 4. Feasibility & Efficiency Checks (`src/engine/feasibility.ts`)

When evaluating appending task `t` to a drone's route, 9 checks execute in exact order:

1. `TASK_IN_NFZ` — Destination is inside a No-Fly Zone.
2. `ALTITUDE_EXCEEDED` — Destination altitude exceeds `drone.peakAltitude`.
3. `PAYLOAD_EXCEEDED` — `task.weight > drone.payload`.
4. `SENSOR_MISMATCH` — Required sensor not installed on the drone.
5. `UNREACHABLE` — No A\* path from current position to destination.
6. `RETURN_PATH_BLOCKED` — No A\* path from destination back to depot.
7. Computes `serviceEnergy = task.serviceTime * 0.25 * drone.consumptionRate`.
8. `INSUFFICIENT_BATTERY` — Accumulated + leg + service + return energy exceeds available battery.
9. `RANGE_EXCEEDED` — Accumulated + leg + return distance exceeds remaining range.

**Delta-Based Efficiency Check (`checkOverAllocation`):**
Evaluates each drone's **actual** remaining battery, remaining range, and `startPos` (including live snapshots). Compares real energy cost and per-leg ceiling flight ticks (`ceil(legTo / speed) + ceil(legBack / speed)`). Emits an `EfficiencyWarning` only when another feasible drone saves `>= 15%` energy **or** `>= 2` ticks, and explicitly surfaces negative trade-offs (e.g., extra ticks or extra battery).

---

## 5. Multi-Objective Scoring (`src/engine/scoring.ts`)

Lower is better. Both Baseline and Optimized share the same `refMakespan` (Baseline's pre-resolution makespan) for apples-to-apples comparison:

```ts
score =
  wTime     * (makespan / max(1, refMakespan)) +
  wBattery  * (totalBatteryUsed / max(1, totalMaxBattery)) +
  wPriority * (missedPriority / max(1, totalPriority)) * 5 +
  wSafety   * (estimatedConflicts / max(1, totalTasks)) +
  0.6       * idleDroneRatio +
  0.4       * batteryImbalance +
  1000      * hardViolationCount
```

---

## 6. Planners (`src/engine/deliveryPlanner.ts`)

### A. Baseline — Greedy Nearest-Feasible
- Sorts tasks strictly by `tid` ascending (ignores priority).
- Repeatedly assigns the nearest feasible `(drone, task)` pair from each drone's current position. Ties break by `tid` ascending (numeric-aware).
- Builds tick timelines and runs conflict resolution.

### B. Optimized — Deterministic Simulated Annealing (SA)
- **PRNG:** `mulberry32(42)` (`src/engine/prng.ts`) ensures 100% reproducible outputs for identical inputs.
- **Hyperparameters:** `T_initial = 1.5`, `alpha = 0.99`, `T_min = 0.005`, `maxIterations = 600` (fixed iteration cap without wall-clock cutoff for reproducible deterministic runs with `mulberry32(42)`).
- **Seeding:** Evaluates both a priority-descending best-insertion seed and the Greedy Baseline seed; starts from the lower-cost state.
- **Mutation Operators:**
  - `REORDER_2OPT` (`[0.00, 0.25)`) — reverses a random sub-segment of a drone's route.
  - `RELOCATE` (`[0.25, 0.50)`) — moves a random task to another drone/position.
  - `SWAP_INTER` (`[0.50, 0.75)`) — swaps two tasks across two drones (or relocates into an idle drone / swaps with unassigned).
  - `SWAP_INTRA` (`[0.75, 0.90)`) — swaps two positions inside one drone's route.
  - `INSERT_UNASSIGNED` (`[0.90, 1.00)`) — inserts the highest-priority unassigned task into its lowest-cost feasible slot.
- **Acceptance:** Accepts if `Δcost <= 0` or `rng() < exp(-Δcost / T)`.
- **Post-Conflict Guarantee:** Compares the final SA best route against the Greedy seed **after** running full conflict resolution, keeping whichever achieves the strictly lower `objectiveScore`.

### C. Manual Evaluation
- Evaluates explicit `manualDroneId` overrides directly against all 9 feasibility rules, `checkOverAllocation`, timeline construction, and conflict resolution.

---

## 7. Timeline Builder & Conflict Resolution

### Timeline (`src/engine/timeline.ts`)
- Uses a floating-point **step accumulator** (`distBudget += drone.speed`) so fractional (`0.5`) and multi-cell (`2`, `3`) speeds advance cell-by-cell without skipping any grid cell.
- Intermediate cells crossed in a single tick are stored in `frame.subSteps`.
- Hovering during `SERVICING` or `WAIT_CONFLICT` drains `0.25 * drone.consumptionRate` per tick.
- After returning to Depot, drones pad to `makespan` with `IDLE_DEPOT` frames at `0` drain.

### Conflict Resolver (`src/engine/conflictResolver.ts`)
Scans all drone pairs `(dA, dB)` at ticks `1..maxTick` (skipping depot cells):
1. `CELL_OVERLAP` — same endpoint or overlapping intermediate `subSteps`.
2. `HEAD_ON_SWAP` — drones swap adjacent cells between `t-1` and `t`.
3. `SEPARATION_VIOLATION` — Euclidean distance `< minSafetyDistance` (when `> 0`).

**Right-of-Way:** Higher active task priority proceeds → tie-break 1: lower remaining battery `%` proceeds → tie-break 2: alphabetical drone name proceeds.

**Resolution Cascade** (bounded by `MAX_CONFLICT_PASSES = 100`):
1. **Delay Hold:** Inserts a 1-tick `WAIT_CONFLICT` frame at the previous cell, shifting subsequent frames `+1` tick and deducting hover energy. If remaining battery drops `< 0`, marks unresolved and emits `BATTERY_CONFLICT_UNRESOLVED`.
2. **Detour Fallback:** After `MAX_CONSECUTIVE_WAITS = 5` waits at the same cell, runs A\* with the contested cell temporarily blocked to splice a detour leg if within remaining battery and range.

---

## 8. Default Preset Verification (`src/data/presets.ts`)

Running both planners on the default preset produces:

| Metric | Baseline (Greedy) | Optimized (SA) |
| --- | ---: | ---: |
| Makespan (ticks) | 160 | 168 |
| Tasks Completed | 7 / 7 (100%) | 7 / 7 (100%) |
| Priority Captured | 100% | 100% |
| Battery Consumed | 445.8 | **285.7** (-35.9%) |
| Distance (cells) | 328 | **186** (-43.3%) |
| Constraint Violations | 0 | 0 |
| Conflicts (D/R/U) | 3 / 3 / 0 | **1 / 1 / 0** |
| Objective Score | 1.966 | **1.540** (-21.7%) |
