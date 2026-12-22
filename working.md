# ViVaSim — How to Use (`working.md`)

**ViVaSim** is a client-side autonomous drone fleet delivery simulator. It opens directly into a **3-column dark-mode workspace** with a pre-loaded 50×50 terrain map, 3 drones, and 7 delivery tasks—both planners (**Baseline (Greedy)** and **Optimized (SA)**) run automatically on load.

---

## 1. Left Panel — Configure Fleet, Tasks & Terrain

1. **Drones Table**
   - Click **Add** to add a new drone (unique `DName`, payload, battery/max battery, peak altitude, drain per cell, speed `0.5/1/2/3`, max range, sensors `RGB/Thermal/LiDAR`, and color).
   - Use the row buttons to **drain `-25%` battery** (lightning icon), **edit**, or **delete** a drone.
2. **Tasks Table**
   - Click **Add** to create a delivery task (unique `TID`, priority `1–5`, destination `(x, y)`, weight, required sensor, and hover/service ticks).
   - Edit priority, coordinates, or required sensor inline. Click the **crosshair icon** next to a task's coordinates, then click any grid cell to relocate it.
   - Use the **Assign** dropdown (`Auto` or a specific drone name) to test manual assignments and trigger a **Manual** comparison column.
   - Watch the **Status** badge update live during playback (`PENDING`, `ASSIGNED`, `ACTIVE`, `DONE`, `FAILED`).
3. **Regions Table**
   - Click any region row to set it as the active canvas paint brush.
   - Adjust custom region **Color** or **Altitude (m)** inline; updating altitude updates all painted cells for that region.
   - Click **Add** to create a new terrain region. The **No-Fly Zone (NFZ)** row is locked and cannot be deleted.

---

## 2. Center Panel — 50×50 Interactive Map & Playback

### Top Brush Toolbar
- **Paint: \<Region\>** — Click or drag on the grid to paint the selected region or No-Fly Zone. *(Guardrail: cannot paint NFZ on the Depot cell.)*
- **Set Start Depot** — Click any cell to relocate the Depot (`D`). *(Automatically clears NFZ on the new depot cell.)*
- **Pick Task Dest** — Relocate the selected task by clicking directly on the grid.
- **Erase** — Reset cells to default flat ground (`altitude: 0`, `isNoFlyZone: false`).
- **Hover Tooltip** — Shows `(x, y)`, region name, altitude in meters, and `NFZ` status.

### Bottom Playback Bar & Telemetry Strip
- **Play / Pause / Reset** — Step through the simulated mission tick-by-tick.
- **Speed (`1x / 2x / 4x`)** — Control animation speed.
- **Tick Scrubber** — Jump directly to any tick `t` between `0` and `makespan`.
- **Route Overlay Toggle** — Switch between `Optimized`, `Baseline`, `Both`, and `Manual` (shown when at least one task has a manual override).
- **Live Telemetry Strip** — One card per drone showing live status (`EN ROUTE`, `SERVICING`, `WAITING - CONFLICT`, `RETURNING`, `IDLE`, `FAILED`) and live battery bar.

---

## 3. Right Panel — Re-Plan, Tune Weights & Inspect Results

1. **Re-Plan Modes**
   - **Re-Plan Now** — Resets to tick `0` and re-runs Baseline, Optimized (and Manual if active) using the current grid, drones, tasks, and weights.
   - **Pause & Re-Plan Live** — Enabled when paused mid-simulation (`t > 0`). Locks already-completed tasks, snapshots each drone's live position, remaining battery, and remaining range, and re-plans all remaining tasks back to the depot.
   - **Reset Preset** — Restores the default 50×50 map, 3 drones, 7 tasks, weights, and safety distance.
2. **Objective & Safety Sliders**
   - Adjust `Time (w1)`, `Battery (w2)`, `Priority (w3)`, and `Safety (w4)` (`0.0–5.0`, step `0.5`) to shift optimization trade-offs, then click **Re-Plan Now**.
   - Adjust **Min Safety Distance** (`0–3` cells, step `0.5`) to tighten or relax inter-drone separation checks.
3. **Planner Comparison Table**
   - Side-by-side comparison of **Baseline (Greedy)** vs **Optimized (SA)** (and **Manual** when active). Winning values per row are highlighted in **emerald green**.
4. **Violations & Efficiency Panel**
   - Lists every exact hard-constraint failure (`TASK_IN_NFZ`, `ALTITUDE_EXCEEDED`, `PAYLOAD_EXCEEDED`, `SENSOR_MISMATCH`, `UNREACHABLE`, `RETURN_PATH_BLOCKED`, `INSUFFICIENT_BATTERY`, `RANGE_EXCEEDED`, `BATTERY_CONFLICT_UNRESOLVED`).
   - Lists over-allocation warnings when a lighter/lower-altitude/fewer-sensor drone could handle a task with less energy.
5. **Conflict Resolution Log**
   - Shows every detected inter-drone conflict with tick, `(x, y)`, type (`CELL_OVERLAP`, `SEPARATION_VIOLATION`, `HEAD_ON_SWAP`), drones involved, exact resolution taken, and `RESOLVED` / `UNRESOLVED` badge.

---

## 4. Quick Demo Walkthrough

1. Click **Play** to watch the initial **Optimized (SA)** plan execute across the 50×50 grid.
2. Toggle the route overlay to **Both** to visually compare the shorter **Optimized** tour against the **Baseline** routes.
3. Select the **No-Fly Zone** row, paint a wall blocking a route (or over a task cell), and click **Re-Plan Now** to observe A\* rerouting or `TASK_IN_NFZ` violation reporting.
4. Click **Pause** mid-flight (`t > 0`), drain a drone's battery (`-25%`), and click **Pause & Re-Plan Live** to watch the fleet dynamically adapt.
5. Set a task's **Assign** dropdown to a specific drone (e.g., `Scout-X1` on a heavy `High Ridge` task) and click **Re-Plan Now** to see the **Manual** column and exact violation/efficiency diagnostics.
