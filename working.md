# ViVaSim — How to Use (`working.md`)

**ViVaSim** is a client-side autonomous drone fleet delivery simulator. It opens directly into a clean **3-row map-first workspace** with a pre-loaded `50×50` terrain map, 3 drones, and 7 delivery tasks—both planners (**Baseline (Greedy)** and **Optimized (SA)**) run automatically on load.

---

## 1. Top Header Bar — Search, Status & Sidebars

- **Location Search & Real-World Terrain:**
  - Type at least **2 characters** (e.g., `"Araku Valley"` or `"17.89, 83.42"`) to get live **OpenStreetMap Nominatim** autocomplete suggestions (`400ms` debounce).
  - Select a coverage range (`1 km`, `2 km`, or `5 km`) and click a suggestion (or press **Load**) to import real-world elevation data normalized to `0 m` AGL across 5 terrain bands.
  - Press `Esc` or click outside to close the dropdown.
- **Live Status Chips:** Shows `Coverage %`, `Conflicts`, and solver `Runtime (ms)` at a glance.
- **`Re-Plan` Button:** Immediately re-runs Baseline, Optimized (and Manual if active) from tick `0`.
- **Sidebar Toggles (`Fleet`, `Tasks`, `Regions`, `Analytics`):** Clicking any button opens a **push-aside sidebar** strictly below the header bar—moving the map cleanly aside without covering any header controls or map cells. Press **`Esc`** to close.

---

## 2. Left Sidebar — Configure Fleet, Tasks & Regions

1. **Fleet Tab (Drones)**
   - Add, edit, or delete drones (unique `DName`, payload, battery/max battery, peak altitude, drain per cell, speed `0.5/1/2/3`, max range, sensors `RGB/Thermal/LiDAR`, and marker color).
   - Click the **lightning icon** on any drone row to simulate a **`-25%` battery drain**.
2. **Tasks Tab**
   - Add, edit, or delete delivery tasks (`TID`, priority `1–5`, destination `(x, y)`, weight, **`Svc(t)`** service/hover ticks, required sensor, and manual drone override).
   - Edit priority, coordinates, **`Svc(t)`**, and required sensor directly inline, or click the **Edit** icon for full editing.
   - Click the **crosshair icon** next to a task's coordinates, then click any grid cell to relocate it.
   - Use **Assign** (`Auto` or a specific drone name) to evaluate explicit **Manual** assignments.
3. **Regions Tab (Layers)**
   - Click any region row (including the locked **No-Fly Zone**) to paint it onto the grid.
   - Add, recolor, adjust altitude, or delete custom terrain regions.

---

## 3. Center Map — Inspect, Zoom & Edit Directly

- **Zoom & Pan Toolbar (Top-Center of Canvas):**
  - Click **`−`**, **`+`**, or **`Reset`** (`50%`–`300%`, step `25%`), or use your **mouse wheel / trackpad**.
  - When zoomed in (`> 100%`), drag on empty canvas in **Select** mode (or `Shift + drag` / middle-mouse) to pan.
- **Cursor-Following Tooltip:** Hover any cell to see `(x, y)`, region name, `Elev: XXm AGL`, active `Floor: XXm` (when set), and any violation code on failed tasks.
- **Click-to-Focus:** In **Select** mode, click any **drone** or **task** to highlight only its route, dim all others to `25%`, and inspect key stats in a compact floating card. Click empty canvas to clear focus.
- **Bottom-Left Spatial Overlay:** Displays the compass (`N`), dynamic scale bar, current location/coordinates, active altitude floor, and wind badge (when `wind.speed > 0`).

---

## 4. Bottom Footer Bar — Map Tools & Playback

- **Tools (Left):** `Select`, `+ Task`, `NFZ` (paint No-Fly Zone), `Erase`, and `Set Depot`.
- **Playback (Center):** `Play/Pause`, `Reset`, tick readout (`t/makespan`), scrubber slider, and speed toggle (`1x / 2x / 4x`).
- **Route Overlay (Right):** Switch between `Optimized`, `Baseline`, `Both`, and `Manual` (when active).

---

## 5. Right Sidebar — Analytics & Settings

1. **Optimization Mode Presets:**
   - **Balanced** *(default)* — balances speed, battery, priority coverage, and safety.
   - **Fastest** — prioritizes shorter total makespan while respecting hard safety constraints.
   - **Max Safety** — prioritizes battery margin, fewer conflicts, and conservative separation.
2. **Physical Safety & Environment:**
   - **`Min Drone Altitude (m)`** (`0–150 m`, step `5 m`) — minimum flight altitude floor (`ALTITUDE_EXCEEDED` if a drone's `peakAltitude` is below this floor).
   - **`Min Cell Gap`** (`0–3.0 cells`, step `0.5`) — triggers `SEPARATION_VIOLATION` when distance `<=` this threshold.
   - **`Wind Speed (0–20 m/s)` & `From Direction (0–355°)`** — safe post-path energy modifier (headwind drains more battery, tailwind saves energy; never breaks routing).
3. **Advanced Tuning (Collapsed by Default):**
   - Click **Advanced Tuning** to reveal the raw `ObjectiveWeights` sliders (`Time`, `Battery`, `Missed Priority`, `Safety / Conflicts`). Dragging a slider switches the mode indicator to **`Custom`**; click **`Reset to Balanced`** to restore defaults.
4. **Actions:**
   - **`Re-Plan Now`** — resets to tick `0` and re-runs all planners.
   - **`Live Re-Plan`** — enabled when paused mid-flight (`t > 0`). Locks completed tasks, reconciles any paused battery drain, and re-plans remaining tasks from live drone positions.
   - **`Reset Preset`** — restores the default `50×50` terrain, 3 drones, 7 tasks, weights, altitude floor, and wind.
5. **Sub-Tabs (`Compare`, `Issues`, `Conflicts`):**
   - **Compare:** Side-by-side metrics table with winning values highlighted in emerald green.
   - **Issues:** Separated **Hard Violations** (rose/red with collapsible per-drone breakdown) and **Efficiency Tips** (sky/cyan with explicit energy/time trade-offs).
   - **Conflicts:** Detailed tick-by-tick log of detected conflicts and resolution actions.

---

## 6. Quick Demo Walkthrough

1. Click **Play** in the bottom footer to watch the fleet execute the **Optimized (SA)** plan.
2. Type a real place (e.g., `"Araku Valley"`) in the top search bar, pick a suggestion, and watch the `50×50` terrain and routes update automatically.
3. Click **Analytics** → switch between **Balanced / Fastest / Max Safety**, or adjust **Wind Speed** and **Min Drone Altitude**.
4. Pause mid-flight (`t > 0`), open **Fleet**, drain `-25%` battery on a drone, and click **Live Re-Plan** inside **Analytics**.
5. Click **NFZ** in the bottom bar to paint a barrier or block a task cell, then inspect the updated route and plain-English **Issues** tab.
