import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Compass,
  Eraser,
  Layers,
  Loader2,
  MapPin,
  MousePointer2,
  Package,
  Pause,
  Plane,
  Play,
  Plus,
  Radio,
  RefreshCw,
  RotateCcw,
  ShieldBan,
} from 'lucide-react';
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
  GRID_WIDTH,
  NFZ_REGION_ID,
} from './engine/constants';
import { PathCache } from './engine/pathfinding';
import {
  runGreedyBaseline,
  runManualPlan,
  runSimulatedAnnealing,
} from './engine/deliveryPlanner';
import {
  fetchTerrainGrid,
  geocodeLocation,
  LocationSuggestion,
  searchLocations,
} from './engine/elevation';
import {
  createPresetDrones,
  createPresetGrid,
  createPresetRegions,
  createPresetTasks,
  PRESET_DEPOT,
} from './data/presets';
import { LeftDrawerTab, TablesPanel } from './components/TablesPanel';
import { BrushMode, FocusedEntity, GridCanvas, RouteOverlayMode } from './components/GridCanvas';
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
  const [loadedLocationLabel, setLoadedLocationLabel] = useState('Default Terrain');
  const [loadedCoords, setLoadedCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [isLoadingTerrain, setIsLoadingTerrain] = useState(false);
  const [suggestions, setSuggestions] = useState<LocationSuggestion[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [highlightedIdx, setHighlightedIdx] = useState(-1);
  const terrainBoxRef = useRef<HTMLDivElement | null>(null);
  const suppressSearchRef = useRef(false);

  // Map-first drawers (ALL closed by default)
  const [leftDrawerOpen, setLeftDrawerOpen] = useState(false);
  const [leftDrawerTab, setLeftDrawerTab] = useState<LeftDrawerTab>('drones');
  const [rightDrawerOpen, setRightDrawerOpen] = useState(false);

  const [selectedRegionId, setSelectedRegionId] = useState<string>(NFZ_REGION_ID);
  const [brushMode, setBrushMode] = useState<BrushMode>('SELECT');
  const [pickingTaskId, setPickingTaskId] = useState<string | null>(null);
  const [focusedEntity, setFocusedEntity] = useState<FocusedEntity>(null);
  const [overlayMode, setOverlayMode] = useState<RouteOverlayMode>('Optimized');
  const [toast, setToast] = useState<string | null>(null);

  const [baselinePlan, setBaselinePlan] = useState<PlanResult | null>(null);
  const [optimizedPlan, setOptimizedPlan] = useState<PlanResult | null>(null);
  const [manualPlan, setManualPlan] = useState<PlanResult | null>(null);

  const [currentTick, setCurrentTick] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState<1 | 2 | 4>(1);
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
      lockedIds?: Set<string>
    ) => {
      const activeTasks = lockedIds ? nextTasks.filter((t) => !lockedIds.has(t.id)) : nextTasks;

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

  // Debounced auto-replan on state changes at tick 0 (preserves currentTick when paused mid-flight)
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

  // Global Esc handler: close drawers, autocomplete dropdown, and clear focus
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLeftDrawerOpen(false);
        setRightDrawerOpen(false);
        setShowSuggestions(false);
        setFocusedEntity(null);
        setPickingTaskId(null);
        if (brushMode !== 'SELECT') setBrushMode('SELECT');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [brushMode]);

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

  const activePlan = useMemo(() => {
    if (overlayMode === 'Baseline') return baselinePlan;
    if (overlayMode === 'Manual' && manualPlan) return manualPlan;
    return optimizedPlan;
  }, [overlayMode, baselinePlan, optimizedPlan, manualPlan]);

  const makespan = activePlan?.metrics.makespan ?? 0;

  // Playback loop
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
      const shortName = displayName.split(',')[0];
      setLoadedLocationLabel(shortName);
      setLoadedCoords({ lat, lng });
      const span = terrain.maxElev - terrain.minElev;
      showToast(
        `Loaded ${shortName} (${terrainRangeKm} km, ${span}m relief via ${terrain.providerUsed})`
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

  const handleCellAction = useCallback(
    (x: number, y: number) => {
      if (brushMode === 'PICK_TASK' && pickingTaskId) {
        setTasks((prev) =>
          prev.map((t) => (t.id === pickingTaskId ? { ...t, destX: x, destY: y } : t))
        );
        setPickingTaskId(null);
        setBrushMode('SELECT');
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
        setBrushMode('SELECT');
        showToast(`Depot moved to (${x}, ${y})`);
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

  const handleReplanStart = () => {
    setLockedCompletedIds(new Set());
    setCumulativeTraveled(new Map());
    setPendingLiveEdit(false);
    runPlanners(grid, gridVersion, drones, tasks, depot, weights, minSafetyDistance, minDroneAltitude);
    showToast('Re-planned from start');
  };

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
    showToast(`Live re-plan complete (${completedIds.size} done locked)`);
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
    setBrushMode('SELECT');
    setPickingTaskId(null);
    setFocusedEntity(null);
    setOverlayMode('Optimized');
    setLockedCompletedIds(new Set());
    setCumulativeTraveled(new Map());
    setPendingLiveEdit(false);
    setLoadedLocationLabel('Default Terrain');
    setLoadedCoords(null);
    setTerrainQuery('');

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

  const openLeftDrawer = (tab: LeftDrawerTab) => {
    if (leftDrawerOpen && leftDrawerTab === tab) {
      setLeftDrawerOpen(false);
    } else {
      setLeftDrawerTab(tab);
      setLeftDrawerOpen(true);
    }
  };

  const canLiveReplan = !isPlaying && currentTick > 0 && activePlan !== null;
  const coveragePct = activePlan?.metrics.coveragePct ?? 0;
  const conflictCount = activePlan?.metrics.conflictsDetected ?? 0;
  const runtimeMs = activePlan?.metrics.runtimeMs ?? 0;

  // Dynamic scale bar label (~10 grid cells = 20% of rangeKm)
  const scaleMeters = Math.round(((terrainRangeKm * 1000) / GRID_WIDTH) * 10);
  const scaleLabel = scaleMeters >= 1000 ? `${(scaleMeters / 1000).toFixed(1)} km` : `${scaleMeters} m`;

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-slate-950 text-slate-100">
      {/* Full-Viewport 50×50 Map Canvas */}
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
        optimizedPlan={optimizedPlan}
        baselinePlan={baselinePlan}
        manualPlan={manualPlan}
        activePlan={activePlan}
        taskStatuses={taskStatuses}
        currentTick={currentTick}
        minDroneAltitude={minDroneAltitude}
        toast={toast}
        focusedEntity={focusedEntity}
        onFocusChange={setFocusedEntity}
        onCellAction={handleCellAction}
      />

      {/* TOP-LEFT FLOATING PILL — Brand + Location Search & Range */}
      <div className="pointer-events-none fixed left-4 top-4 z-30 flex items-center gap-2">
        <div className="pointer-events-auto flex items-center gap-2 rounded-full border border-white/10 bg-slate-950/75 px-3 py-1.5 shadow-2xl backdrop-blur-md">
          <div className="flex items-center gap-1.5 pr-1">
            <Radio className="h-4 w-4 text-teal-400" />
            <span className="text-xs font-bold tracking-tight text-white">ViVaSim</span>
          </div>
          <span className="h-4 w-px bg-white/15" />
          <form onSubmit={handleLoadTerrain} className="flex items-center gap-1.5">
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
                placeholder="Search location or lat, lng..."
                autoComplete="off"
                className="w-40 bg-transparent text-[11.5px] text-slate-100 placeholder:text-slate-500 focus:outline-none sm:w-52"
              />
              {showSuggestions && suggestions.length > 0 && (
                <ul
                  role="listbox"
                  className="absolute left-0 top-full z-50 mt-2.5 w-72 overflow-hidden rounded-xl border border-white/15 bg-slate-950/95 shadow-2xl backdrop-blur-md"
                >
                  {suggestions.map((s, idx) => (
                    <li key={`${s.label}-${s.lat}-${s.lng}-${idx}`}>
                      <button
                        type="button"
                        onClick={() => handleSelectSuggestion(s)}
                        onMouseEnter={() => setHighlightedIdx(idx)}
                        className={`flex w-full items-start justify-between gap-2 px-3 py-2 text-left text-[11px] transition ${
                          idx === highlightedIdx
                            ? 'bg-teal-500/20 text-white'
                            : 'text-slate-200 hover:bg-white/5'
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
              aria-label="Coverage range"
              className="rounded-md bg-white/5 px-1.5 py-0.5 text-[10.5px] text-slate-200 focus:outline-none"
            >
              <option value={1} className="bg-slate-900">1 km</option>
              <option value={2} className="bg-slate-900">2 km</option>
              <option value={5} className="bg-slate-900">5 km</option>
            </select>
            <button
              type="submit"
              disabled={isLoadingTerrain || !terrainQuery.trim()}
              className="flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-1 text-[10.5px] font-medium text-white transition hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {isLoadingTerrain && <Loader2 className="h-3 w-3 animate-spin" />}
              Load
            </button>
          </form>
        </div>
      </div>

      {/* TOP-RIGHT FLOATING PILLS — Status, Re-Plan & Drawer Toggles */}
      <div className="pointer-events-none fixed right-4 top-4 z-30 flex flex-wrap items-center justify-end gap-2">
        <div className="pointer-events-auto hidden items-center gap-1.5 rounded-full border border-white/10 bg-slate-950/75 px-3 py-1.5 font-mono text-[10.5px] shadow-2xl backdrop-blur-md lg:flex">
          <span className="text-slate-400">
            Coverage: <strong className="text-emerald-400">{coveragePct.toFixed(0)}%</strong>
          </span>
          <span className="h-3 w-px bg-white/15" />
          <span className={conflictCount > 0 ? 'text-amber-300' : 'text-slate-400'}>
            Conflicts: <strong>{conflictCount}</strong>
          </span>
          <span className="h-3 w-px bg-white/15" />
          <span className="text-slate-400">
            Runtime: <strong className="text-slate-200">{runtimeMs.toFixed(1)}ms</strong>
          </span>
        </div>

        <button
          onClick={handleReplanStart}
          className="pointer-events-auto flex items-center gap-1.5 rounded-full bg-teal-500 px-3.5 py-1.5 text-[11.5px] font-semibold text-slate-950 shadow-2xl transition hover:bg-teal-400"
        >
          <RefreshCw className="h-3.5 w-3.5" /> Re-Plan
        </button>

        <div className="pointer-events-auto flex items-center gap-1 rounded-full border border-white/10 bg-slate-950/75 p-1 shadow-2xl backdrop-blur-md">
          <button
            onClick={() => openLeftDrawer('drones')}
            className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
              leftDrawerOpen && leftDrawerTab === 'drones'
                ? 'bg-white/15 text-white'
                : 'text-slate-300 hover:bg-white/10 hover:text-white'
            }`}
          >
            <Plane className="h-3 w-3" /> Fleet
          </button>
          <button
            onClick={() => openLeftDrawer('tasks')}
            className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
              leftDrawerOpen && leftDrawerTab === 'tasks'
                ? 'bg-white/15 text-white'
                : 'text-slate-300 hover:bg-white/10 hover:text-white'
            }`}
          >
            <Package className="h-3 w-3" /> Tasks
          </button>
          <button
            onClick={() => setRightDrawerOpen((v) => !v)}
            className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
              rightDrawerOpen
                ? 'bg-white/15 text-white'
                : 'text-slate-300 hover:bg-white/10 hover:text-white'
            }`}
          >
            <BarChart3 className="h-3 w-3" /> Analytics
          </button>
        </div>
      </div>

      {/* BOTTOM-LEFT SPATIAL ORIENTATION OVERLAY */}
      <div className="pointer-events-none fixed bottom-4 left-4 z-20 hidden flex-col gap-1.5 rounded-xl border border-white/10 bg-slate-950/65 px-3 py-2 text-[10px] text-slate-300 shadow-xl backdrop-blur-md md:flex">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1 font-mono font-semibold text-white">
            <Compass className="h-3.5 w-3.5 text-teal-400" />
            <span>N</span>
          </div>
          <div className="flex flex-col items-center">
            <span className="font-mono text-[9px] text-slate-400">{scaleLabel}</span>
            <div className="h-1 w-14 rounded-full border-x border-b border-slate-300/80" />
          </div>
        </div>
        <div className="font-mono text-[9.5px] text-slate-400">
          {loadedLocationLabel}
          {loadedCoords
            ? ` · ${loadedCoords.lat.toFixed(3)}, ${loadedCoords.lng.toFixed(3)}`
            : ` · Depot (${depot.x}, ${depot.y})`}
          {minDroneAltitude > 0 ? ` · Floor ${minDroneAltitude}m` : ''}
        </div>
      </div>

      {/* BOTTOM-CENTER FLOATING DOCK — Map Tools + Playback */}
      <div className="pointer-events-none fixed bottom-4 left-1/2 z-30 -translate-x-1/2">
        <div className="pointer-events-auto flex items-center gap-2 rounded-full border border-white/10 bg-slate-950/80 px-3 py-1.5 shadow-2xl backdrop-blur-md">
          {/* Quick Tool Toggles */}
          <div className="flex items-center gap-1">
            <button
              title="Select & inspect drone/task"
              onClick={() => {
                setBrushMode('SELECT');
                setPickingTaskId(null);
              }}
              className={`flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-medium transition ${
                brushMode === 'SELECT'
                  ? 'bg-teal-500 text-slate-950'
                  : 'text-slate-300 hover:bg-white/10 hover:text-white'
              }`}
            >
              <MousePointer2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Select</span>
            </button>
            <button
              title="Add or edit tasks"
              onClick={() => {
                setLeftDrawerTab('tasks');
                setLeftDrawerOpen(true);
              }}
              className="flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-medium text-slate-300 transition hover:bg-white/10 hover:text-white"
            >
              <Plus className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Task</span>
            </button>
            <button
              title="Paint No-Fly Zone"
              onClick={() => {
                setSelectedRegionId(NFZ_REGION_ID);
                setBrushMode(
                  brushMode === 'PAINT_REGION' && selectedRegionId === NFZ_REGION_ID
                    ? 'SELECT'
                    : 'PAINT_REGION'
                );
              }}
              className={`flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-medium transition ${
                brushMode === 'PAINT_REGION' && selectedRegionId === NFZ_REGION_ID
                  ? 'bg-rose-500 text-white'
                  : 'text-slate-300 hover:bg-white/10 hover:text-white'
              }`}
            >
              <ShieldBan className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">NFZ</span>
            </button>
            <button
              title="Erase painted cell"
              onClick={() => setBrushMode(brushMode === 'ERASE' ? 'SELECT' : 'ERASE')}
              className={`rounded-full p-1.5 transition ${
                brushMode === 'ERASE'
                  ? 'bg-slate-600 text-white'
                  : 'text-slate-300 hover:bg-white/10 hover:text-white'
              }`}
            >
              <Eraser className="h-3.5 w-3.5" />
            </button>
            <button
              title="Move start depot"
              onClick={() => setBrushMode(brushMode === 'SET_DEPOT' ? 'SELECT' : 'SET_DEPOT')}
              className={`rounded-full p-1.5 transition ${
                brushMode === 'SET_DEPOT'
                  ? 'bg-sky-500 text-slate-950'
                  : 'text-slate-300 hover:bg-white/10 hover:text-white'
              }`}
            >
              <MapPin className="h-3.5 w-3.5" />
            </button>
            <button
              title="Terrain layers & regions"
              onClick={() => openLeftDrawer('regions')}
              className={`flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-medium transition ${
                leftDrawerOpen && leftDrawerTab === 'regions'
                  ? 'bg-white/15 text-white'
                  : 'text-slate-300 hover:bg-white/10 hover:text-white'
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Layers</span>
            </button>
          </div>

          <span className="h-5 w-px bg-white/15" />

          {/* Playback Controls */}
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => {
                if (currentTick >= makespan && makespan > 0) {
                  setCurrentTick(0);
                  setIsPlaying(true);
                } else {
                  setIsPlaying((p) => !p);
                }
              }}
              className="flex h-7 w-7 items-center justify-center rounded-full bg-teal-500 text-slate-950 transition hover:bg-teal-400"
              title={isPlaying ? 'Pause' : 'Play'}
            >
              {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            </button>
            <button
              onClick={() => {
                setIsPlaying(false);
                setCurrentTick(0);
              }}
              title="Reset playback"
              className="rounded-full p-1 text-slate-400 transition hover:bg-white/10 hover:text-white"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
            <div className="flex items-center gap-2">
              <span className="w-12 text-right font-mono text-[10px] text-slate-400">
                {currentTick}/{makespan}
              </span>
              <input
                type="range"
                min={0}
                max={Math.max(0, makespan)}
                value={Math.min(currentTick, makespan)}
                onChange={(e) => {
                  setIsPlaying(false);
                  setCurrentTick(Number(e.target.value));
                }}
                className="h-1.5 w-24 cursor-pointer accent-teal-400 sm:w-32"
              />
            </div>
            <div className="flex overflow-hidden rounded-full border border-white/10 text-[9.5px]">
              {([1, 2, 4] as const).map((sp) => (
                <button
                  key={sp}
                  onClick={() => setPlaybackSpeed(sp)}
                  className={`px-1.5 py-0.5 font-mono transition ${
                    playbackSpeed === sp
                      ? 'bg-white/20 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {sp}x
                </button>
              ))}
            </div>
            <select
              value={overlayMode}
              onChange={(e) => setOverlayMode(e.target.value as RouteOverlayMode)}
              aria-label="Route overlay"
              className="hidden rounded-full border border-white/10 bg-slate-900/90 px-2 py-0.5 text-[10px] text-slate-200 focus:outline-none md:block"
            >
              <option value="Optimized">Optimized</option>
              <option value="Baseline">Baseline</option>
              <option value="Both">Both</option>
              {manualPlan && <option value="Manual">Manual</option>}
            </select>
          </div>
        </div>
      </div>

      {/* LEFT EDGE DRAWER — Fleet / Tasks / Layers (closed by default) */}
      <div
        className={`fixed bottom-0 left-0 top-0 z-40 w-[370px] max-w-[92vw] border-r border-white/10 shadow-2xl transition-transform duration-200 ease-out ${
          leftDrawerOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <TablesPanel
          drones={drones}
          tasks={tasks}
          regions={regions}
          selectedRegionId={selectedRegionId}
          pickingTaskId={pickingTaskId}
          taskStatuses={taskStatuses}
          activeTab={leftDrawerTab}
          onTabChange={setLeftDrawerTab}
          onClose={() => setLeftDrawerOpen(false)}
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
                d.id === id
                  ? { ...d, battery: Math.max(0, Math.round(d.battery - d.maxBattery * 0.25)) }
                  : d
              )
            )
          }
          onAddTask={(t) => setTasks((prev) => [...prev, t])}
          onUpdateTask={(t) => setTasks((prev) => prev.map((x) => (x.id === t.id ? t : x)))}
          onDeleteTask={(id) => {
            setTasks((prev) => prev.filter((t) => t.id !== id));
            if (pickingTaskId === id) {
              setPickingTaskId(null);
              setBrushMode('SELECT');
            }
          }}
          onPickTaskDest={(id) => {
            setPickingTaskId(id);
            if (id) {
              setBrushMode('PICK_TASK');
              setLeftDrawerOpen(false);
              showToast('Click any cell on the map to set task destination');
            } else {
              setBrushMode('SELECT');
            }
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

      {/* RIGHT EDGE DRAWER — Analytics & Settings (closed by default) */}
      <div
        className={`fixed bottom-0 right-0 top-0 z-40 w-[350px] max-w-[92vw] border-l border-white/10 shadow-2xl transition-transform duration-200 ease-out ${
          rightDrawerOpen ? 'translate-x-0' : 'translate-x-full'
        }`}
      >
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
          onClose={() => setRightDrawerOpen(false)}
        />
      </div>
    </div>
  );
}
