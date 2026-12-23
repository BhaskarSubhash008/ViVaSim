# ViVaSim — Technical Architecture & Algorithms (`tech.md`)

This document describes the technology stack, data model, pathfinding, real-world elevation import, wind physics, feasibility rules, optimization algorithms, conflict resolution engine, and rendering pipeline powering **ViVaSim**.

---

## 1. Tech Stack

| Layer | Technology | Purpose |
| --- | --- | --- |
| **Framework** | React 18 | Component state & zero-collision 3-row flex workspace |
| **Language** | TypeScript 5 (`strict: true`) | Exact schemas and compile-time safety |
| **Bundler** | Vite 6 | Fast dev server and production bundling |
| **Styling** | Tailwind CSS 3 | Utility-first dark-mode UI |
| **Icons** | `lucide-react` | Toolbar, sidebar, telemetry, and status icons |
| **Rendering** | HTML5 2D Canvas | HiDPI (`devicePixelRatio`) `50×50` grid with zoom/pan and click-to-focus |
| **External Data** | OpenStreetMap Nominatim + Open-Meteo Elevation (optional Google Maps JS SDK) | Free zero-key place search autocomplete & elevation terrain import |
| **Architecture** | 100% Client-Side | Zero backend, database, authentication, or external routing libraries |

---

## 2. Module Layout

```
src/
├── types.ts                  # Exact data schemas (incl. WindSettings, ViolationCode)
├── data/presets.ts           # Default 50×50 terrain, 3 drones, 7 tasks
├── engine/
│   ├── constants.ts          # Grid, energy, SA, conflict constants, OPTIMIZATION_PRESETS
│   ├── prng.ts               # Deterministic Mulberry32 PRNG
│   ├── pathfinding.ts        # Terrain- & altitude-aware A* + MinHeap + PathCache
│   ├── elevation.ts          # Nominatim autocomplete/geocoding + Open-Meteo/Google bilinear grid
│   ├── wind.ts               # Safe, bounded post-path wind energy multiplier
│   ├── feasibility.ts        # Ordered hard feasibility rules + delta-based checkOverAllocation
│   ├── timeline.ts           # Discrete tick-by-tick timeline builder (subSteps + wind)
│   ├── conflictResolver.ts   # Conflict detection & resolution cascade
│   ├── scoring.ts            # Normalized multi-objective cost function
│   └── deliveryPlanner.ts    # Greedy Baseline, Simulated Annealing, and Manual planners
└── components/
    ├── TablesPanel.tsx       # Tabbed left sidebar (Fleet, Tasks w/ Svc(t), Regions)
    ├── GridCanvas.tsx        # 50×50 HiDPI canvas, zoom/pan, hover tooltip, focus inspector
    └── ResultsPanel.tsx      # Right sidebar: presets, safety/wind, Advanced Tuning, tabs
```

---

## 3. Pathfinding — Terrain- & Altitude-Aware A\* (`src/engine/pathfinding.ts`)

- **Movement:** 4-directional cardinal neighbors only (`N, E, S, W`) to prevent diagonal corner-cutting through No-Fly Zones.
- **Impassability:** Both `startCell` and `goalCell` (and every traversed cell `v`) are blocked if `isNoFlyZone === true` or `altitude > drone.peakAltitude`.
- **Edge Cost (`u -> v`):**
  ```
  stepCost = 1 + 0.5 * (max(0, v.altitude - u.altitude) / 100)
  ```
  Energy used without wind is `stepCost * drone.consumptionRate`.
- **Heuristic:** Admissible Manhattan distance `|v.x - goal.x| + |v.y - goal.y|`.
- **Tie-Breaking:** Lowest `f = g + h`, then lowest `h`, then lowest `y`, then lowest `x`.
- **Data Structure:** Binary **min-heap** (`MinHeap`).
- **Caching:** Keyed strictly by `` `${gridVersion}|${peakAltitude}|${start.x},${start.y}|${goal.x},${goal.y}` ``. Terrain/region/NFZ changes increment `gridVersion` to invalidate stale entries. Temporary single-cell detour blocks bypass the cache.

---

## 4. Real-World Elevation & Geocoding (`src/engine/elevation.ts`)

- **Autocomplete (`searchLocations`):** Queries OpenStreetMap Nominatim (`https://nominatim.openstreetmap.org/search?format=json&limit=5&q=<QUERY>`) with a `400ms` debounce and `AbortController` cleanup. Triggers only when `query.trim().length >= 2` and skips raw `"lat, lng"` coordinate strings.
- **Geocoding (`geocodeLocation`):** Parses raw `"lat, lng"` strings directly; otherwise queries Nominatim (`limit=1`).
- **Elevation Sampling (`fetchTerrainGrid`):**
  - Builds a bounding box around `(centerLat, centerLng)` for `rangeKm` (`1`, `2`, or `5 km`) using `111.32 km/deg` adjusted by `cos(lat)`.
  - Requests a **`10×10` sample matrix (100 points)** in a single Open-Meteo HTTP call (`https://api.open-meteo.com/v1/elevation`). Supports optional Google Maps JS `ElevationService` when `VITE_GOOGLE_MAPS_API_KEY` is provided, with graceful fallback to Open-Meteo.
  - Normalizes heights relative to `minElev` (`0 m` AGL) and applies **bilinear interpolation** (`bilinearSample`) onto the `50×50` `GridCell[][]` grid, bucketing cells into 5 elevation `Region` bands (`elev-1`..`elev-5`) while preserving `NFZ_REGION_ID`.

---

## 5. Safe Post-Path Wind Physics (`src/engine/wind.ts`)

Geometric A\* routing and `PathCache` are **never** modified by wind. Wind (`WindSettings`: `speed: 0..20 m/s`, `direction: 0..359°` blowing *from*) is applied strictly as a post-path step energy multiplier:

- Computes vector alignment between step direction `(dx, dy)` and wind-blows-toward vector `(sin(dir+180°), -cos(dir+180°))`.
- Headwinds increase step energy up to **`+80%`** (`1.80×`); tailwinds save up to **`-25%`** (`0.75×`).
- Always finite, NaN-proof, and strictly clamped to `[0.75, 1.80]`. Returns `1.0` when `speed <= 0`.

---

## 6. Feasibility & Delta-Based Efficiency Checks (`src/engine/feasibility.ts`)

9 ordered checks execute when appending task `t` to a drone's route:

1. `TASK_IN_NFZ` — Destination is inside a No-Fly Zone.
2. `ALTITUDE_EXCEEDED` — `minDroneAltitude > 0 && drone.peakAltitude < minDroneAltitude`, or destination altitude exceeds `drone.peakAltitude`.
3. `PAYLOAD_EXCEEDED` — `task.weight > drone.payload`.
4. `SENSOR_MISMATCH` — Required sensor not installed on the drone.
5. `UNREACHABLE` — No A\* path from current position to destination.
6. `RETURN_PATH_BLOCKED` — No A\* path from destination back to depot.
7. Computes `serviceEnergy = task.serviceTime * 0.25 * drone.consumptionRate`.
8. `INSUFFICIENT_BATTERY` — Accumulated + wind-adjusted leg + service + return energy exceeds available battery.
9. `RANGE_EXCEEDED` — Accumulated + leg + return distance exceeds remaining range.

Additional planner/resolver codes: `BATTERY_CONFLICT_UNRESOLVED` (ran out of battery during conflict hold/detour) and `FLEET_CAPACITY_EXCEEDED` (drones can handle the task individually, but none have remaining capacity alongside other tasks).

**Delta-Based Efficiency Check (`checkOverAllocation`):**
Evaluates each drone's **actual** `startPos`, `batteryLimit`, and `rangeLimit` (including live snapshots). Compares real energy cost and per-leg ceiling flight ticks (`ceil(legTo / speed) + ceil(legBack / speed)`). Emits an `EfficiencyWarning` only when another feasible drone saves `>= 15%` energy **or** `>= 2` ticks, and always reports negative trade-offs explicitly.

---

## 7. Multi-Objective Scoring & Presets (`src/engine/scoring.ts`, `src/engine/constants.ts`)

Lower score is better. Baseline and Optimized share the same `refMakespan` (Baseline's pre-resolution makespan):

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

| Preset (`OPTIMIZATION_PRESETS`) | `wTime` | `wBattery` | `wPriority` | `wSafety` |
| --- | :---: | :---: | :---: | :---: |
| **Balanced** *(default)* | `1.0` | `1.0` | `2.0` | `1.0` |
| **Fastest** | `4.0` | `0.5` | `2.0` | `0.5` |
| **Max Safety** | `0.5` | `3.0` | `2.0` | `4.0` |

---

## 8. Planners (`src/engine/deliveryPlanner.ts`)

- **Baseline (Greedy):** Sorts tasks by `tid` ascending (ignores priority) and assigns the nearest feasible `(drone, task)` pair iteratively.
- **Optimized (Simulated Annealing):** Deterministic `mulberry32(42)` PRNG, `T_initial = 1.5`, `alpha = 0.99`, `T_min = 0.005`, fixed `maxIterations = 600` (no wall-clock cutoff). Seeded with the lower-cost candidate of priority-descending best-insertion vs. Greedy Baseline. Operators: `REORDER_2OPT`, `RELOCATE`, `SWAP_INTER` (symmetric idle-drone handling), `SWAP_INTRA`, and `INSERT_UNASSIGNED` (samples across all unassigned tasks). Compares final SA solution against the Greedy seed post-conflict-resolution.
- **Manual:** Evaluates explicit `manualDroneId` overrides directly; untouched `Auto` tasks are tracked in `autoSkippedTaskIds` so they never trigger false hard violations.

---

## 9. Timeline Builder & Conflict Resolution

- **Timeline (`src/engine/timeline.ts`):** Exact floating-point step accumulator (`distBudget += drone.speed`) storing intermediate `subSteps`, deducting wind-adjusted movement energy and `0.25 * consumptionRate` hover drain. Pads drones at depot with `IDLE_DEPOT`, or away from depot with `STRANDED`.
- **Conflict Resolver (`src/engine/conflictResolver.ts`):** Scans all drone pairs at ticks `1..maxTick` (skipping depot cells) for `CELL_OVERLAP`, `HEAD_ON_SWAP`, and `SEPARATION_VIOLATION` (`distance <= minSafetyDistance`) using proportional sub-step interpolation. Right-of-way: higher task priority → lower battery `%` → alphabetical drone name. Delay holds at the depot deduct **`0` energy**; after `MAX_CONSECUTIVE_WAITS = 5`, attempts a Space-Time A\* detour blocking the non-yielding drone's contested cell. Tracks actual old-leg cell counts and rebuilds `pathCells` after detours.

---

## 10. UI Layout & Zoom/Pan (`src/App.tsx`, `src/components/GridCanvas.tsx`)

- **Zero-Collision 3-Row Flex Shell (`h-screen w-screen flex flex-col overflow-hidden`):**
  - Header (`z-30 shrink-0`), Workspace (`flex-1 min-h-0 flex overflow-hidden` with push-aside `w-80` sidebars at `z-20` and canvas at `z-0`), Footer (`h-11 z-30 shrink-0`).
- **Canvas Zoom & Pan:** `zoom` clamped to `[0.5, 3.0]` (step `0.25`), non-passive wheel zoom listener, drag panning when zoomed in, and CSS transform keeping `getBoundingClientRect()` coordinate math exact for hovering/painting/clicking at any zoom level.
