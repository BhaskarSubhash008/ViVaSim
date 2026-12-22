# ViVaSim — Autonomous Drone Fleet Delivery Simulator

A strictly client-side web application built with **React (Vite)**, **TypeScript**, **Tailwind CSS**, **HTML5 Canvas**, and **lucide-react**. It simulates autonomous multi-drone fleet task allocation, terrain- & altitude-aware A\* pathfinding, inter-drone conflict resolution, and side-by-side comparison between a Greedy Baseline planner, a deterministic Simulated Annealing optimizer, and optional Manual assignments.

> **No backend, no API, no database, no auth.** Everything runs deterministically in the browser on a 50×50 grid.

---

## Features

- **3-Column Dark-Mode Delivery Workspace** — Opens directly into the live simulation with no landing page or filler screens.
- **Left Panel (Interactive Tables):**
  - **Drones** — Add, edit, delete, or drain `-25%` battery per drone. Configure payload, battery/max battery, peak altitude, energy drain per cell, speed (`0.5`, `1`, `2`, `3` cells/tick), max range, installed sensors (`RGB`, `Thermal`, `LiDAR`), and marker color.
  - **Tasks** — Add, edit, or delete delivery tasks with priority (`1–5`), destination `(x, y)` (editable inline or picked directly on the grid), payload weight, required sensor, service time, and manual drone assignment override (`Auto` or specific drone).
  - **Regions** — Add, recolor, adjust altitude, or delete custom terrain regions. Click any region row to paint it onto the grid. Includes a locked `No-Fly Zone` row.
- **Center Panel (50×50 HiDPI HTML5 Canvas):**
  - Interactive brush toolbar: `Paint Region`, `Set Start Depot`, `Pick Task Dest`, and `Erase`.
  - Hovered cell inspector showing `(x, y)`, region name, altitude in meters, and NFZ flag.
  - Guardrails: blocks painting NFZ on the depot; moving depot clears NFZ on the new cell; allows painting NFZ on a task cell to test disruption handling (`TASK_IN_NFZ`).
  - Playback bar with `Play`/`Pause`, `Reset`, speed (`1x / 2x / 4x`), tick scrubber, and route overlay toggle (`Optimized`, `Baseline`, `Both`, and `Manual` when active).
  - Live telemetry strip showing each drone's status (`EN ROUTE`, `SERVICING`, `WAITING - CONFLICT`, `RETURNING`, `IDLE`, `FAILED`) and live battery bar.
- **Right Panel (Controls, Comparison & Logs):**
  - `Re-Plan Now` (from tick 0), `Pause & Re-Plan Live` (locks already-completed tasks and re-plans from paused drone positions/battery/range), and `Reset Preset`.
  - Objective weights (`Time w1`, `Battery w2`, `Priority w3`, `Safety w4`) and `Min Safety Distance` (`0–3` cells).
  - Side-by-side comparison table highlighting winning metrics in emerald green (`Makespan`, `Tasks Completed`, `Priority Captured`, `Battery Consumed`, `Distance`, `Violations`, `Conflicts D/R/U`, `Objective Score`, and `Runtime ms`).
  - Violations & Over-Allocation Efficiency Warnings panel with exact `ViolationCode` reasons.
  - Conflict Detection & Resolution Log showing tick, coordinates, conflict type, involved drones, action taken, and `RESOLVED` / `UNRESOLVED` status.

---

## Architecture & Engine Modules

| File | Responsibility |
| --- | --- |
| `src/types.ts` | Exact TypeScript schemas for grid, regions, drones, tasks, violations, timelines, conflicts, metrics, and plans. |
| `src/data/presets.ts` | Default 50×50 terrain preset (`Low Valley`, `Hill Zone`, `High Ridge`, two locked `No-Fly Zone` blocks), 3 drones (`Scout-X1`, `Hauler-M2`, `Heavy-H3`), and 7 verified tasks (`T1`–`T7`). |
| `src/engine/constants.ts` | Grid dimensions, climb/hover energy constants, SA hyperparameters, PRNG seed, and conflict limits. |
| `src/engine/prng.ts` | Deterministic `mulberry32` PRNG so repeated runs on identical inputs produce identical Optimized results. |
| `src/engine/pathfinding.ts` | 4-directional terrain- & altitude-aware A\* with binary min-heap priority queue, Manhattan heuristic, tie-breaking, and `gridVersion|peakAltitude` path cache. Supports temporary single-cell blocking for conflict detours. |
| `src/engine/feasibility.ts` | Enforces all 9 hard feasibility rules in exact order (`TASK_IN_NFZ`, `ALTITUDE_EXCEEDED`, `PAYLOAD_EXCEEDED`, `SENSOR_MISMATCH`, `UNREACHABLE`, `RETURN_PATH_BLOCKED`, `INSUFFICIENT_BATTERY`, `RANGE_EXCEEDED`, plus `BATTERY_CONFLICT_UNRESOLVED` and `FLEET_CAPACITY_EXCEEDED` reported by the planner/conflict resolver) and delta-based `checkOverAllocation` efficiency tips. |
| `src/engine/timeline.ts` | Converts ordered task sequences into tick-by-tick `TimelineFrame[]` with exact step-accumulator speed handling and intermediate `subSteps` tracking. |
| `src/engine/conflictResolver.ts` | Detects `CELL_OVERLAP`, `SEPARATION_VIOLATION`, and `HEAD_ON_SWAP`. Resolves via priority/battery/name right-of-way using Delay Hold (`WAIT_CONFLICT`) and Space-Time Detour fallback after 5 consecutive waits. |
| `src/engine/scoring.ts` | Normalized multi-objective cost function using the Baseline pre-resolution makespan as `refMakespan`. |
| `src/engine/deliveryPlanner.ts` | Implements `runGreedyBaseline`, `runSimulatedAnnealing` (`REORDER_2OPT`, `RELOCATE`, `SWAP_INTER`, `SWAP_INTRA`, `INSERT_UNASSIGNED`), and `runManualPlan`. |
| `src/components/TablesPanel.tsx` | Collapsible Drones, Tasks, and Regions tables with validated inline add/edit forms. |
| `src/components/GridCanvas.tsx` | HiDPI 50×50 HTML5 Canvas, toolbar, playback bar, and live telemetry strip. |
| `src/components/ResultsPanel.tsx` | Action buttons, objective/safety sliders, comparison table, violations/warnings panel, and conflict log. |
| `src/App.tsx` | Root state management, `gridVersion` invalidation, live snapshot re-planning, and simulation playback loop. |

---

## Energy & Scoring Formulas

- **Climbing edge cost (`u -> v`):**
  `stepCost = 1 + 0.5 * (max(0, v.altitude - u.altitude) / 100)`
- **Hover / wait energy per tick:**
  `hoverEnergy = 0.25 * drone.consumptionRate`
- **Objective score (lower is better):**
  `wTime * (makespan / refMakespan) + wBattery * (totalBatteryUsed / totalMaxBattery) + wPriority * (missedPriority / totalPriority) * 5 + wSafety * (estimatedConflicts / totalTasks) + 0.6 * idleDroneRatio + 0.4 * batteryImbalance + 1000 * hardViolationCount`

---

## Running Locally

```bash
npm install
npm run dev
```

For a production build and type check:

```bash
npm run build
npm run preview
```

---

## Scope & Constraints

- Strictly client-side (no backend, API, database, auth, or routing libraries).
- Dependencies limited to `react`, `react-dom`, `lucide-react`, `tailwindcss`, `typescript`, and `vite`.
- Every metric, route, violation, and conflict is computed dynamically by the engine at runtime.
