# ViVaSim — Autonomous Drone Fleet Delivery Simulator

A strictly client-side web application built with **React (Vite)**, **TypeScript**, **Tailwind CSS**, **HTML5 Canvas**, and **lucide-react**. It simulates autonomous multi-drone fleet task allocation, terrain- & altitude-aware A\* pathfinding, real-world elevation import, safe post-path wind physics, inter-drone conflict resolution, and side-by-side comparison between a Greedy Baseline planner, a deterministic Simulated Annealing optimizer, and optional Manual assignments.

> **No backend, no API server, no database, no auth.** Everything runs in the browser on a `50×50` grid.

---

## Key Features

- **Zero-Collision 3-Row Map-First Layout:**
  - Dedicated **Top Header** with ViVaSim brand, live **Nominatim location search autocomplete** (`400ms` debounce, triggers after `>= 2` characters), coverage range (`1 km / 2 km / 5 km`), status chips (`Coverage`, `Conflicts`, `Runtime`), **`Re-Plan`** button, and sidebar toggles (`Fleet`, `Tasks`, `Regions`, `Analytics`).
  - **Push-Aside Sidebars** (`Fleet / Tasks / Regions` on the left, `Analytics & Settings` on the right) that resize the map cleanly instead of overlapping it.
  - Dedicated **Bottom Footer** with quick map tools (`Select`, `+ Task`, `NFZ`, `Erase`, `Set Depot`), playback controls (`Play/Pause`, `Reset`, tick scrubber, `1x / 2x / 4x`), and route overlay selector (`Optimized`, `Baseline`, `Both`, `Manual`).
- **Interactive `50×50` HiDPI Canvas:**
  - **Zoom In / Out / Reset** toolbar (`50%`–`300%`, step `25%`), mouse-wheel zoom, and drag panning when zoomed in.
  - Cursor-following glass tooltip showing `(x, y)`, region name, `Elev: XXm AGL`, optional `Floor: XXm`, and failure codes on blocked tasks.
  - **Click-to-Focus:** Clicking a drone or task highlights only its route, dims other routes to `25%`, and shows a compact floating inspector card.
  - Bottom-left spatial overlay with compass (`N`), dynamic scale bar, loaded place/coordinates, and active wind badge.
- **Real-World Terrain & Elevation Import:**
  - Search any place name or raw `"lat, lng"` string via **OpenStreetMap Nominatim** autocomplete (free, zero key).
  - Fetches a `10×10` elevation sample matrix in a single **Open-Meteo** request (with optional `VITE_GOOGLE_MAPS_API_KEY` Google Maps JS `ElevationService` fallback), normalizes heights relative to `0 m` AGL, and bilinearly interpolates into `50×50` cells + 5 auto-generated elevation `Region` bands.
- **Optimization Presets & Safe Environment Controls:**
  - **Optimization Mode** segmented presets: **`Balanced`**, **`Fastest`**, and **`Max Safety`** (plus a **`Custom`** indicator when raw sliders are changed inside the collapsed-by-default **`Advanced Tuning`** accordion).
  - **Physical Safety & Environment:** `Min Drone Altitude (m AGL)`, `Min Cell Gap (≤ cells)`, and safe post-path **`Wind Speed (0–20 m/s)` & `Direction (0–355°)`**.
- **Interactive Tables (`Fleet`, `Tasks`, `Regions`):**
  - **Drones:** Add, edit, delete, or drain `-25%` battery. Configure payload, battery, peak altitude, drain/cell, speed (`0.5/1/2/3`), range, sensors (`RGB`, `Thermal`, `LiDAR`), and color.
  - **Tasks:** Add, edit, delete, inline **`Svc(t)`** editing, priority (`1–5`), coordinates (`0..49` or crosshair map pick), weight, required sensor, manual drone override (`Auto` or drone), and live status badges.
  - **Regions:** Add, recolor, adjust altitude, delete custom regions, or select any region (including locked `No-Fly Zone`) as the canvas paint brush.
- **Diagnostics & Conflict Logs:**
  - **Hard Violations** (rose/red) and **Efficiency Tips** (sky/cyan) are separated with plain-English titles, exact code tags, collapsible per-drone breakdowns, and explicit energy/time trade-offs.
  - Full **Conflict Resolution Log** covering `CELL_OVERLAP`, `HEAD_ON_SWAP`, and `SEPARATION_VIOLATION` with `RESOLVED` / `UNRESOLVED` badges.

---

## Architecture & Engine Modules

| File | Responsibility |
| --- | --- |
| `src/types.ts` | Exact TypeScript schemas including `WindSettings`, `ViolationCode`, `PlanResult`, and `TimelineFrame`. |
| `src/data/presets.ts` | Default `50×50` terrain preset (`Low Valley`, `Hill Zone`, `High Ridge`, two locked `No-Fly Zone` blocks), 3 drones, and 7 verified tasks (`T1`–`T7`). |
| `src/engine/constants.ts` | Grid dimensions, climb/hover energy constants, SA hyperparameters, `OPTIMIZATION_PRESETS`, and conflict limits. |
| `src/engine/prng.ts` | Deterministic `mulberry32(42)` PRNG for reproducible Simulated Annealing runs. |
| `src/engine/pathfinding.ts` | 4-directional terrain- & altitude-aware A\* with binary min-heap, `startCell`/`goalCell` validation, and `gridVersion\|peakAltitude` cache. |
| `src/engine/elevation.ts` | Nominatim autocomplete (`searchLocations`) & geocoding (`geocodeLocation`), bilinear interpolation (`bilinearSample`), and Open-Meteo/Google terrain builder (`fetchTerrainGrid`). |
| `src/engine/wind.ts` | Bounded, NaN-proof post-path wind energy multiplier (`[0.75, 1.80]`) and cardinal direction label helper. |
| `src/engine/feasibility.ts` | Enforces all hard feasibility rules (`TASK_IN_NFZ`, `ALTITUDE_EXCEEDED`, `PAYLOAD_EXCEEDED`, `SENSOR_MISMATCH`, `UNREACHABLE`, `RETURN_PATH_BLOCKED`, `INSUFFICIENT_BATTERY`, `RANGE_EXCEEDED`, plus `BATTERY_CONFLICT_UNRESOLVED` / `FLEET_CAPACITY_EXCEEDED` and `minDroneAltitude` floor) and delta-based `checkOverAllocation` tips. |
| `src/engine/timeline.ts` | Exact step-accumulator tick-by-tick `TimelineFrame[]` builder with `subSteps`, wind energy adjustment, and `IDLE_DEPOT`/`STRANDED` padding. |
| `src/engine/conflictResolver.ts` | Detects `CELL_OVERLAP`, `SEPARATION_VIOLATION`, and `HEAD_ON_SWAP` (including sub-step checks). Resolves via right-of-way Delay Hold (`0` drain at depot) and Space-Time Detour fallback. |
| `src/engine/scoring.ts` | Normalized multi-objective cost function with `idleDroneRatio` and `batteryImbalance` fleet-balancing terms. |
| `src/engine/deliveryPlanner.ts` | `runGreedyBaseline`, `runSimulatedAnnealing`, and `runManualPlan` (separates untouched `Auto` tasks from hard violations). |
| `src/components/TablesPanel.tsx` | Tabbed left sidebar (`Fleet`, `Tasks`, `Regions`) with inline `Svc(t)` editing and validation. |
| `src/components/GridCanvas.tsx` | HiDPI `50×50` canvas, zoom/pan toolbar, cursor-following tooltip, and click-to-focus inspector. |
| `src/components/ResultsPanel.tsx` | Right sidebar with Optimization Mode presets, physical safety/wind sliders, hidden `Advanced Tuning`, comparison table, diagnostics, and conflict log. |
| `src/App.tsx` | Zero-collision 3-row flex shell, Nominatim autocomplete, live snapshot re-planning, and playback loop. |

---

## Energy & Scoring Formulas

- **Climbing edge cost (`u -> v`):**
  `stepCost = 1 + 0.5 * (max(0, v.altitude - u.altitude) / 100)`
- **Wind energy multiplier (post-path only, clamped to `[0.75, 1.80]`):**
  Headwind up to `+80%` energy at `20 m/s`; tailwind down to `-25%` energy.
- **Hover / wait energy per tick (in air; `0` at depot):**
  `hoverEnergy = 0.25 * drone.consumptionRate`
- **Objective score (lower is better):**
  `wTime * (makespan / refMakespan) + wBattery * (totalBatteryUsed / totalMaxBattery) + wPriority * (missedPriority / totalPriority) * 5 + wSafety * (estimatedConflicts / totalTasks) + 0.6 * idleDroneRatio + 0.4 * batteryImbalance + 1000 * hardViolationCount`

---

## Running Locally

```bash
npm install
npm run dev
```

Production build and type check:

```bash
npm run build
npm run preview
```

---

## Optional Environment Variable

- `VITE_GOOGLE_MAPS_API_KEY` — Optional key if using the Google Maps JS SDK `ElevationService` provider in `fetchTerrainGrid`. Without it, ViVaSim automatically uses free Open-Meteo elevation data.
