import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Map as MapIcon, Radio } from 'lucide-react';
import {
  Coord,
  Drone,
  GridCell,
  LiveDroneSnapshot,
  ObjectiveWeights,
  PlanResult,
  Region,
  Task,
  TaskStatus,
} from './types';
import {
  DEFAULT_MIN_SAFETY_DISTANCE,
  DEFAULT_WEIGHTS,
  NFZ_REGION_ID,
} from './engine/constants';
import { PathCache } from './engine/pathfinding';
import {
  fetchTerrainGrid,
  geocodeLocation,
  LocationSuggestion,
  searchLocations,
} from './engine/elevation';
import {
  runGreedyBaseline,
  runManualPlan,
  runSimulatedAnnealing,
} from './engine/deliveryPlanner';
import {
  createPresetDrones,
  createPresetGrid,
  createPresetRegions,
  createPresetTasks,
  PRESET_DEPOT,
} from './data/presets';
import { TablesPanel } from './components/TablesPanel';
import { BrushMode, GridCanvas, RouteOverlayMode } from './components/GridCanvas';
import { ResultsPanel } from './components/ResultsPanel';

function cloneGrid(g: GridCell[][]): GridCell[][] {
  return g.map((row) => row.map((cell) => ({ ...cell })));
}

export default function App() {
  const [regions, setRegions] = useState<Region[]>(() => createPresetRegions());
  const [grid, setGrid] = useState<GridCell[][]>(() => {
    const regs = createPresetRegions();
    return createPresetGrid(regs);
  });
  const [gridVersion, setGridVersion] = useState(1);
  const [depot, setDepot] = useState<Coord>({ ...PRESET_DEPOT });
  const [drones, setDrones] = useState<Drone[]>(() => createPresetDrones());
  const [tasks, setTasks] = useState<Task[]>(() => createPresetTasks());

  const [weights, setWeights] = useState<ObjectiveWeights>({ ...DEFAULT_WEIGHTS });
  const [minSafetyDistance, setMinSafetyDistance] = useState(DEFAULT_MIN_SAFETY_DISTANCE);
  const [minDroneAltitude, setMinDroneAltitude] = useState<number>(0); // meters AGL

  // Real-world Terrain Loader + Photon autocomplete state
  const [terrainQuery, setTerrainQuery] = useState('');
  const [terrainRangeKm, setTerrainRangeKm] = useState<1 | 2 | 5>(2);
  const [isLoadingTerrain, setIsLoadingTerrain] = useState(false);
  const [suggestions, setSuggestions] = useState<LocationSuggestion[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [highlightedIdx, setHighlightedIdx] = useState(-1);
  const terrainBoxRef = useRef<HTMLDivElement | null>(null);
  const suppressSearchRef = useRef(false);

  const [selectedRegionId, setSelectedRegionId] = useState<string>(NFZ_REGION_ID);
  const [brushMode, setBrushMode] = useState<BrushMode>('PAINT_REGION');
  const [pickingTaskId, setPickingTaskId] = useState<string | null>(null);
  const [overlayMode, setOverlayMode] = useState<RouteOverlayMode>('Optimized');
  const [toast, setToast] = useState<string | null>(null);

  const [baselinePlan, setBaselinePlan] = useState<PlanResult | null>(null);
  const [optimizedPlan, setOptimizedPlan] = useState<PlanResult | null>(null);
  const [manualPlan, setManualPlan] = useState<PlanResult | null>(null);

  const [currentTick, setCurrentTick] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState<1 | 2 | 4>(1);
  
  const [isGridFullscreen, setIsGridFullscreen] = useState(false);
  const [lockedCompletedIds, setLockedCompletedIds] = useState<Set<string>>(() => new Set());
  const [cumulativeTraveled, setCumulativeTraveled] = useState<Map<string, number>>(() => new Map());
  const [pendingLiveEdit, setPendingLiveEdit] = useState(false);

  const cacheRef = useRef<PathCache>(new PathCache());
  const toastTimerRef = useRef<number | null>(null);
  const isFirstRender = useRef(true);
  const currentTickRef = useRef(0);
  currentTickRef.current = currentTick;

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  const hasManualAssignments = useMemo(
    () => tasks.some((t) => t.manualDroneId !== null),
    [tasks]
  );

  const runPlanners = useCallback(
    (
      nextGrid: GridCell[][],
      nextGridVersion: number,
      nextDrones: Drone[],
      nextTasks: Task[],
      nextDepot: Coord,
      nextWeights: ObjectiveWeights,
      nextSafetyDist: number,
      nextMinAlt: number = minDroneAltitude,
      snapshots?: LiveDroneSnapshot[],
      lockedCompletedIds?: Set<string>
    ) => {
      const activeTasks = lockedCompletedIds
        ? nextTasks.filter((t) => !lockedCompletedIds.has(t.id))
        : nextTasks;

      const ctx = {
        grid: nextGrid,
        gridVersion: nextGridVersion,
        cache: cacheRef.current,
        drones: nextDrones,
        tasks: activeTasks,
        depot: nextDepot,
        weights: nextWeights,
        minSafetyDistance: nextSafetyDist,
        minDroneAltitude: nextMinAlt,
        snapshots,
      };

      const { result: baseRes, refMakespan } = runGreedyBaseline(ctx);
      const optRes = runSimulatedAnnealing(ctx, refMakespan);

      const useManual = activeTasks.some((t) => t.manualDroneId !== null);
      const manRes = useManual ? runManualPlan(ctx, refMakespan) : null;

      setBaselinePlan(baseRes);
      setOptimizedPlan(optRes);
      setManualPlan(manRes);

      if (!useManual && overlayMode === 'Manual') {
        setOverlayMode('Optimized');
      }
      setCurrentTick(0);
      setIsPlaying(false);
    },
    [overlayMode, minDroneAltitude]
  );

  // Auto-run both planners on mount
  useEffect(() => {
    runPlanners(grid, gridVersion, drones, tasks, depot, weights, minSafetyDistance, minDroneAltitude);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Debounced auto-replan on any state change when at tick 0 (skips initial mount).
  // When paused mid-flight (currentTick > 0), preserve currentTick and prompt for Live Re-Plan.
  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }
    if (currentTickRef.current > 0) {
      setPendingLiveEdit(true);
      return;
    }
    const timer = window.setTimeout(() => {
      runPlanners(
        grid,
        gridVersion,
        drones,
        tasks,
        depot,
        weights,
        minSafetyDistance,
        minDroneAltitude
      );
    }, 150);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [grid, gridVersion, drones, tasks, depot, weights, minSafetyDistance, minDroneAltitude]);

  const activePlan = useMemo(() => {
    if (overlayMode === 'Baseline') return baselinePlan;
    if (overlayMode === 'Manual' && manualPlan) return manualPlan;
    return optimizedPlan;
  }, [overlayMode, baselinePlan, optimizedPlan, manualPlan]);

  const makespan = activePlan?.metrics.makespan ?? 0;

  // Escape key exits grid fullscreen view
  useEffect(() => {
    if (!isGridFullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsGridFullscreen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isGridFullscreen]);

  // Simulation playback timer loop
  useEffect(() => {
    if (!isPlaying) return;
    if (currentTick >= makespan) {
      setIsPlaying(false);
      return;
    }
    const intervalMs = Math.max(40, Math.round(280 / playbackSpeed));
    const timer = window.setTimeout(() => {
      setCurrentTick((t) => {
        if (t + 1 >= makespan) {
          setIsPlaying(false);
          return makespan;
        }
        return t + 1;
      });
    }, intervalMs);
    return () => window.clearTimeout(timer);
  }, [isPlaying, currentTick, makespan, playbackSpeed]);

  // Compute live task statuses at currentTick
  const taskStatuses = useMemo(() => {
    const map = new Map<string, TaskStatus>();
    for (const t of tasks) {
      map.set(t.id, lockedCompletedIds.has(t.id) ? 'COMPLETED' : 'PENDING');
    }
    if (!activePlan) return map;

    const failedIds = new Set(activePlan.violations.map((v) => v.taskId));
    const failedConflictDroneIds = new Set(
      activePlan.violations
        .filter((v) => v.code === 'BATTERY_CONFLICT_UNRESOLVED' || v.code === 'RETURN_PATH_BLOCKED')
        .map((v) => v.droneId)
        .filter((id): id is string => Boolean(id))
    );

    for (const uid of activePlan.unassignedTaskIds) {
      if (!lockedCompletedIds.has(uid)) map.set(uid, 'FAILED');
    }
    for (const fid of failedIds) {
      if (fid && !lockedCompletedIds.has(fid)) map.set(fid, 'FAILED');
    }

    for (const r of activePlan.routes) {
      const droneHitFailure = failedConflictDroneIds.has(r.droneId);
      const isStrandedRoute = r.timeline.some((f) => f.action === 'STRANDED');

      // Check completion tick per task (last SERVICING frame)
      const lastServiceTick = new Map<string, number>();
      const firstActiveTick = new Map<string, number>();
      for (const f of r.timeline) {
        if (!f.taskId) continue;
        if (!firstActiveTick.has(f.taskId)) firstActiveTick.set(f.taskId, f.tick);
        if (f.action === 'SERVICING') lastServiceTick.set(f.taskId, f.tick);
      }

      for (const tid of r.taskIds) {
        if (lockedCompletedIds.has(tid)) {
          map.set(tid, 'COMPLETED');
          continue;
        }
        // Preserve FAILED status for tasks on a drone that ran out of battery / got stranded
        if (failedIds.has(tid) || (droneHitFailure && lastServiceTick.get(tid) === undefined)) {
          map.set(tid, 'FAILED');
          continue;
        }
        if (droneHitFailure || isStrandedRoute) {
          map.set(tid, 'FAILED');
          continue;
        }
        const doneAt = lastServiceTick.get(tid);
        const startAt = firstActiveTick.get(tid);
        if (doneAt !== undefined && currentTick >= doneAt) {
          map.set(tid, 'COMPLETED');
        } else if (startAt !== undefined && currentTick >= startAt) {
          map.set(tid, 'IN_PROGRESS');
        } else {
          map.set(tid, 'ASSIGNED');
        }
      }
    }
    return map;
  }, [activePlan, tasks, currentTick, lockedCompletedIds]);

  // Canvas cell interaction handler
  const handleCellAction = useCallback(
    (x: number, y: number) => {
      if (brushMode === 'PICK_TASK' && pickingTaskId) {
        setTasks((prev) =>
          prev.map((t) => (t.id === pickingTaskId ? { ...t, destX: x, destY: y } : t))
        );
        setPickingTaskId(null);
        setBrushMode('PAINT_REGION');
        showToast(`Moved task destination to (${x}, ${y})`);
        return;
      }

      if (brushMode === 'SET_DEPOT') {
        setDepot({ x, y });
        setGrid((prev) => {
          const next = cloneGrid(prev);
          const cur = next[y][x];
          next[y][x] = cur.isNoFlyZone
            ? { x, y, regionId: null, altitude: 0, isNoFlyZone: false }
            : cur;
          return next;
        });
        setGridVersion((v) => v + 1);
        showToast(`Depot moved to (${x}, ${y}) (NFZ cleared on depot cell)`);
        return;
      }

      if (brushMode === 'ERASE') {
        const cell = grid[y][x];
        if (!cell.regionId && !cell.isNoFlyZone && cell.altitude === 0) return;
        setGrid((prev) => {
          const next = cloneGrid(prev);
          next[y][x] = { x, y, regionId: null, altitude: 0, isNoFlyZone: false };
          return next;
        });
        setGridVersion((v) => v + 1);
        return;
      }

      if (brushMode === 'PAINT_REGION') {
        const reg = regions.find((r) => r.id === selectedRegionId);
        if (!reg) return;
        if (reg.isNoFlyZone && x === depot.x && y === depot.y) {
          showToast('Depot cannot be a No-Fly Zone');
          return;
        }
        const targetAlt = reg.isNoFlyZone ? 0 : reg.altitude;
        const cell = grid[y][x];
        if (
          cell.regionId === reg.id &&
          cell.isNoFlyZone === reg.isNoFlyZone &&
          cell.altitude === targetAlt
        ) {
          return;
        }
        setGrid((prev) => {
          const next = cloneGrid(prev);
          next[y][x] = {
            x,
            y,
            regionId: reg.id,
            altitude: targetAlt,
            isNoFlyZone: reg.isNoFlyZone,
          };
          return next;
        });
        setGridVersion((v) => v + 1);
      }
    },
    [brushMode, pickingTaskId, grid, regions, selectedRegionId, depot, showToast]
  );

  // Re-plan from start
  const handleReplanStart = () => {
    setLockedCompletedIds(new Set());
    setCumulativeTraveled(new Map());
    setPendingLiveEdit(false);
    runPlanners(grid, gridVersion, drones, tasks, depot, weights, minSafetyDistance, minDroneAltitude);
    showToast('Re-planned from start (tick 0)');
  };

  // Pause & Re-Plan Live
  const handleReplanLive = () => {
    if (!activePlan || currentTick <= 0) return;
    setIsPlaying(false);
    setPendingLiveEdit(false);

    const completedIds = new Set<string>(lockedCompletedIds);
    for (const [tid, st] of taskStatuses.entries()) {
      if (st === 'COMPLETED') completedIds.add(tid);
    }

    const nextTraveled = new Map<string, number>();
    const snapshots: LiveDroneSnapshot[] = drones.map((d) => {
      const route = activePlan.routes.find((r) => r.droneId === d.id);
      const frame = route?.timeline[Math.min(currentTick, Math.max(0, (route?.timeline.length ?? 1) - 1))];
      let legTraveled = 0;
      if (route) {
        for (let i = 1; i <= Math.min(currentTick, route.timeline.length - 1); i++) {
          const f = route.timeline[i];
          if (f.subSteps) legTraveled += f.subSteps.length;
          else if (
            f.action === 'MOVE' &&
            (f.x !== route.timeline[i - 1].x || f.y !== route.timeline[i - 1].y)
          ) {
            legTraveled += 1;
          }
        }
      }
      const totalTraveled = (cumulativeTraveled.get(d.id) ?? 0) + legTraveled;
      nextTraveled.set(d.id, totalTraveled);

      // Reconcile timeline remaining battery with any manual drain applied while paused
      const timelineBat = frame ? Math.max(0, frame.batteryRemaining) : d.battery;
      const effectiveBat = Math.min(timelineBat, Math.max(0, d.battery));

      return {
        droneId: d.id,
        pos: frame ? { x: frame.x, y: frame.y } : { x: depot.x, y: depot.y },
        remainingBattery: effectiveBat,
        remainingRange: Math.max(0, d.maxRange - totalTraveled),
        completedTaskIds: Array.from(completedIds),
      };
    });

    setLockedCompletedIds(completedIds);
    setCumulativeTraveled(nextTraveled);

    runPlanners(
      grid,
      gridVersion,
      drones,
      tasks,
      depot,
      weights,
      minSafetyDistance,
      minDroneAltitude,
      snapshots,
      completedIds
    );
    showToast(`Live re-plan complete (${completedIds.size} completed task(s) locked)`);
  };

  const handleResetPreset = () => {
    const regs = createPresetRegions();
    const nextGrid = createPresetGrid(regs);
    const nextDrones = createPresetDrones();
    const nextTasks = createPresetTasks();
    const nextDepot = { ...PRESET_DEPOT };
    const nextVersion = gridVersion + 1;

    setRegions(regs);
    setGrid(nextGrid);
    setGridVersion(nextVersion);
    setDepot(nextDepot);
    setDrones(nextDrones);
    setTasks(nextTasks);
    setWeights({ ...DEFAULT_WEIGHTS });
    setMinSafetyDistance(DEFAULT_MIN_SAFETY_DISTANCE);
    setMinDroneAltitude(0);
    setSelectedRegionId(NFZ_REGION_ID);
    setBrushMode('PAINT_REGION');
    setPickingTaskId(null);
    setOverlayMode('Optimized');
    setLockedCompletedIds(new Set());
    setCumulativeTraveled(new Map());
    setPendingLiveEdit(false);

    runPlanners(
      nextGrid,
      nextVersion,
      nextDrones,
      nextTasks,
      nextDepot,
      DEFAULT_WEIGHTS,
      DEFAULT_MIN_SAFETY_DISTANCE,
      0
    );
    showToast('Reset to default preset');
  };

  // Debounced Photon autocomplete search
  useEffect(() => {
    if (suppressSearchRef.current) {
      suppressSearchRef.current = false;
      return;
    }
    const q = terrainQuery.trim();
    if (q.length < 2) {
      setSuggestions([]);
      setShowSuggestions(false);
      setHighlightedIdx(-1);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      const results = await searchLocations(q, controller.signal);
      if (!controller.signal.aborted) {
        setSuggestions(results);
        setShowSuggestions(results.length > 0);
        setHighlightedIdx(-1);
      }
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [terrainQuery]);

  // Close autocomplete dropdown on outside click
  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (terrainBoxRef.current && !terrainBoxRef.current.contains(e.target as Node)) {
        setShowSuggestions(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, []);

  const loadTerrainForCoords = async (lat: number, lng: number, displayName: string) => {
    setIsLoadingTerrain(true);
    try {
      const terrain = await fetchTerrainGrid(lat, lng, terrainRangeKm);
      setRegions(terrain.regions);
      setGrid(terrain.grid);
      setSelectedRegionId(NFZ_REGION_ID);
      setGridVersion((v) => v + 1);
      setLockedCompletedIds(new Set());
      setCumulativeTraveled(new Map());
      setPendingLiveEdit(false);
      setCurrentTick(0);
      setIsPlaying(false);
      const span = terrain.maxElev - terrain.minElev;
      const shortName = displayName.split(',')[0];
      showToast(
        `Loaded terrain: ${shortName} (${terrainRangeKm}km, ${span}m relief via ${terrain.providerUsed})`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load real-world terrain.');
    } finally {
      setIsLoadingTerrain(false);
    }
  };

  const handleSelectSuggestion = (s: LocationSuggestion) => {
    suppressSearchRef.current = true;
    setTerrainQuery(s.label);
    setSuggestions([]);
    setShowSuggestions(false);
    setHighlightedIdx(-1);
    void loadTerrainForCoords(s.lat, s.lng, s.label);
  };

  const handleLoadTerrain = async (e: React.FormEvent) => {
    e.preventDefault();
    if (showSuggestions && highlightedIdx >= 0 && suggestions[highlightedIdx]) {
      handleSelectSuggestion(suggestions[highlightedIdx]);
      return;
    }
    if (!terrainQuery.trim() || isLoadingTerrain) return;
    setShowSuggestions(false);
    setIsLoadingTerrain(true);
    try {
      const geo = await geocodeLocation(terrainQuery);
      await loadTerrainForCoords(geo.lat, geo.lng, geo.displayName);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load real-world terrain.');
      setIsLoadingTerrain(false);
    }
  };

  const handleDeleteRegion = (regionId: string) => {
    setRegions((prev) => prev.filter((r) => r.id !== regionId));
    setGrid((prev) => {
      const next = cloneGrid(prev);
      for (let y = 0; y < next.length; y++) {
        for (let x = 0; x < next[y].length; x++) {
          if (next[y][x].regionId === regionId) {
            next[y][x] = { x, y, regionId: null, altitude: 0, isNoFlyZone: false };
          }
        }
      }
      return next;
    });
    setGridVersion((v) => v + 1);
    if (selectedRegionId === regionId) setSelectedRegionId(NFZ_REGION_ID);
  };

  const handleUpdateRegion = (updated: Region) => {
    setRegions((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
    if (!updated.isNoFlyZone) {
      setGrid((prev) => {
        const next = cloneGrid(prev);
        for (let y = 0; y < next.length; y++) {
          for (let x = 0; x < next[y].length; x++) {
            if (next[y][x].regionId === updated.id) {
              next[y][x] = { ...next[y][x], altitude: updated.altitude };
            }
          }
        }
        return next;
      });
      setGridVersion((v) => v + 1);
    }
  };

  const canLiveReplan = !isPlaying && currentTick > 0 && activePlan !== null;

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-slate-950 text-slate-100">
      {/* Compact Header */}
      <header className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-slate-800 bg-slate-900 px-3">
        <div className="flex shrink-0 items-center gap-2">
          <Radio className="h-4 w-4 text-sky-400" />
          <h1 className="text-sm font-bold tracking-tight text-white">ViVaSim</h1>
          <span className="hidden text-xs text-slate-400 lg:inline">
            Autonomous Drone Fleet Delivery Simulator
          </span>
        </div>

        {/* Real-World Terrain Loader with Photon Autocomplete */}
        <form onSubmit={handleLoadTerrain} className="flex min-w-0 items-center gap-1.5">
          <MapIcon className="hidden h-3.5 w-3.5 shrink-0 text-emerald-400 sm:block" />
          <div ref={terrainBoxRef} className="relative">
            <input
              type="text"
              value={terrainQuery}
              onFocus={() => {
                if (suggestions.length > 0) setShowSuggestions(true);
              }}
              onChange={(e) => setTerrainQuery(e.target.value)}
              onKeyDown={(e) => {
                if (!showSuggestions || suggestions.length === 0) return;
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setHighlightedIdx((i) => (i + 1) % suggestions.length);
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setHighlightedIdx((i) => (i <= 0 ? suggestions.length - 1 : i - 1));
                } else if (e.key === 'Escape') {
                  setShowSuggestions(false);
                }
              }}
              placeholder="Location or lat, lng (e.g. Araku Valley)"
              autoComplete="off"
              className="w-44 rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-[11px] text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none sm:w-56"
            />
            {showSuggestions && suggestions.length > 0 && (
              <ul
                role="listbox"
                className="absolute left-0 top-full z-50 mt-1 w-72 overflow-hidden rounded-md border border-slate-700 bg-slate-900 shadow-xl"
              >
                {suggestions.map((s, idx) => (
                  <li key={`${s.label}-${s.lat}-${s.lng}-${idx}`}>
                    <button
                      type="button"
                      onClick={() => handleSelectSuggestion(s)}
                      onMouseEnter={() => setHighlightedIdx(idx)}
                      className={`flex w-full items-start justify-between gap-2 px-2.5 py-1.5 text-left text-[11px] transition ${
                        idx === highlightedIdx
                          ? 'bg-sky-600/30 text-white'
                          : 'text-slate-200 hover:bg-slate-800'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium">{s.label}</div>
                        <div className="truncate text-[9.5px] text-slate-400">{s.sublabel}</div>
                      </div>
                      <span className="shrink-0 font-mono text-[9px] text-slate-500">
                        {s.lat.toFixed(2)},{s.lng.toFixed(2)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <select
            value={terrainRangeKm}
            onChange={(e) => setTerrainRangeKm(Number(e.target.value) as 1 | 2 | 5)}
            aria-label="Terrain coverage range"
            className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 text-[11px] text-slate-200"
          >
            <option value={1}>1 km</option>
            <option value={2}>2 km</option>
            <option value={5}>5 km</option>
          </select>
          <button
            type="submit"
            disabled={isLoadingTerrain || !terrainQuery.trim()}
            className="flex shrink-0 items-center gap-1 rounded bg-emerald-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-emerald-500 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400"
          >
            {isLoadingTerrain && <Loader2 className="h-3 w-3 animate-spin" />}
            Load Terrain
          </button>
        </form>

        <div className="hidden shrink-0 items-center gap-3 font-mono text-[10px] text-slate-400 md:flex">
          <span>
            Depot: <strong className="text-sky-400">({depot.x},{depot.y})</strong>
          </span>
          {minDroneAltitude > 0 && (
            <span>
              Floor: <strong className="text-sky-300">{minDroneAltitude}m</strong>
            </span>
          )}
          <span>
            Grid: <strong className="text-slate-200">50×50</strong> (v{gridVersion})
          </span>
          {hasManualAssignments && (
            <span className="rounded bg-amber-900/60 px-1.5 py-0.5 text-amber-300">
              Manual Override
            </span>
          )}
        </div>
      </header>

      {/* 3-Column Delivery Workspace (flex so right sidebar expands smoothly on click) */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {!isGridFullscreen && (
          <div className="h-full w-[340px] shrink-0 overflow-hidden">
            <TablesPanel
              drones={drones}
              tasks={tasks}
              regions={regions}
              selectedRegionId={selectedRegionId}
              pickingTaskId={pickingTaskId}
              taskStatuses={taskStatuses}
              onAddDrone={(d) => setDrones((prev) => [...prev, d])}
              onUpdateDrone={(d) => setDrones((prev) => prev.map((x) => (x.id === d.id ? d : x)))}
              onDeleteDrone={(id) => {
                setDrones((prev) => prev.filter((d) => d.id !== id));
                setTasks((prev) =>
                  prev.map((t) => (t.manualDroneId === id ? { ...t, manualDroneId: null } : t))
                );
              }}
              onDrainDroneBattery={(id) =>
                setDrones((prev) =>
                  prev.map((d) =>
                    d.id === id ? { ...d, battery: Math.max(0, Math.round(d.battery - d.maxBattery * 0.25)) } : d
                  )
                )
              }
              onAddTask={(t) => setTasks((prev) => [...prev, t])}
              onUpdateTask={(t) => setTasks((prev) => prev.map((x) => (x.id === t.id ? t : x)))}
              onDeleteTask={(id) => {
                setTasks((prev) => prev.filter((t) => t.id !== id));
                if (pickingTaskId === id) {
                  setPickingTaskId(null);
                  setBrushMode('PAINT_REGION');
                }
              }}
              onPickTaskDest={(id) => {
                setPickingTaskId(id);
                if (id) setBrushMode('PICK_TASK');
                else setBrushMode('PAINT_REGION');
              }}
              onAddRegion={(r) => setRegions((prev) => [...prev, r])}
              onUpdateRegion={handleUpdateRegion}
              onDeleteRegion={handleDeleteRegion}
              onSelectRegion={(id) => {
                setSelectedRegionId(id);
                setBrushMode('PAINT_REGION');
              }}
            />
          </div>
        )}

        <div className="min-w-0 flex-1 overflow-hidden">
          <GridCanvas
            grid={grid}
            regions={regions}
            drones={drones}
            tasks={tasks}
            depot={depot}
            selectedRegionId={selectedRegionId}
            brushMode={brushMode}
            pickingTaskId={pickingTaskId}
            overlayMode={overlayMode}
            hasManualPlan={Boolean(manualPlan)}
            optimizedPlan={optimizedPlan}
            baselinePlan={baselinePlan}
            manualPlan={manualPlan}
            activePlan={activePlan}
            taskStatuses={taskStatuses}
            currentTick={currentTick}
            makespan={makespan}
            isPlaying={isPlaying}
            playbackSpeed={playbackSpeed}
            toast={toast}
            isGridFullscreen={isGridFullscreen}
            onToggleGridFullscreen={() => setIsGridFullscreen((f) => !f)}
            onBrushModeChange={(mode) => {
              setBrushMode(mode);
              if (mode !== 'PICK_TASK') setPickingTaskId(null);
            }}
            onOverlayModeChange={setOverlayMode}
            onCellAction={handleCellAction}
            onPlayPause={() => {
              if (currentTick >= makespan && makespan > 0) {
                setCurrentTick(0);
                setIsPlaying(true);
              } else {
                setIsPlaying((p) => !p);
              }
            }}
            onResetPlayback={() => {
              setIsPlaying(false);
              setCurrentTick(0);
            }}
            onSpeedChange={setPlaybackSpeed}
            onTickChange={(t) => {
              setIsPlaying(false);
              setCurrentTick(t);
            }}
          />
        </div>

        {!isGridFullscreen && (
          <ResultsPanel
            baselinePlan={baselinePlan}
            optimizedPlan={optimizedPlan}
            manualPlan={manualPlan}
            overlayMode={overlayMode}
            pendingLiveEdit={pendingLiveEdit}
            weights={weights}
            minSafetyDistance={minSafetyDistance}
            minDroneAltitude={minDroneAltitude}
            canLiveReplan={canLiveReplan}
            onWeightsChange={setWeights}
            onMinSafetyDistanceChange={setMinSafetyDistance}
            onMinDroneAltitudeChange={setMinDroneAltitude}
            onReplanStart={handleReplanStart}
            onReplanLive={handleReplanLive}
            onResetPreset={handleResetPreset}
          />
        )}
      </div>
    </div>
  );
}
