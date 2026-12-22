import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Crosshair,
  Eraser,
  MapPin,
  Maximize2,
  Minimize2,
  Paintbrush,
  Pause,
  Play,
  RotateCcw,
} from 'lucide-react';
import { Coord, Drone, GridCell, PlanResult, Region, Task, TaskStatus } from '../types';
import { GRID_HEIGHT, GRID_WIDTH } from '../engine/constants';

export type BrushMode = 'PAINT_REGION' | 'SET_DEPOT' | 'PICK_TASK' | 'ERASE';
export type RouteOverlayMode = 'Optimized' | 'Baseline' | 'Both' | 'Manual';

interface GridCanvasProps {
  grid: GridCell[][];
  regions: Region[];
  drones: Drone[];
  tasks: Task[];
  depot: Coord;
  selectedRegionId: string;
  brushMode: BrushMode;
  pickingTaskId: string | null;
  overlayMode: RouteOverlayMode;
  hasManualPlan: boolean;
  optimizedPlan: PlanResult | null;
  baselinePlan: PlanResult | null;
  manualPlan: PlanResult | null;
  activePlan: PlanResult | null;
  taskStatuses: Map<string, TaskStatus>;
  currentTick: number;
  makespan: number;
  isPlaying: boolean;
  playbackSpeed: 1 | 2 | 4;
  toast: string | null;
  isGridFullscreen: boolean;
  onToggleGridFullscreen: () => void;
  onBrushModeChange: (mode: BrushMode) => void;
  onOverlayModeChange: (mode: RouteOverlayMode) => void;
  onCellAction: (x: number, y: number) => void;
  onPlayPause: () => void;
  onResetPlayback: () => void;
  onSpeedChange: (speed: 1 | 2 | 4) => void;
  onTickChange: (tick: number) => void;
}

const PRIORITY_COLORS: Record<number, string> = {
  5: '#ef4444',
  4: '#f97316',
  3: '#eab308',
  2: '#38bdf8',
  1: '#94a3b8',
};

export function GridCanvas({
  grid,
  regions,
  drones,
  tasks,
  depot,
  selectedRegionId,
  brushMode,
  pickingTaskId,
  overlayMode,
  hasManualPlan,
  optimizedPlan,
  baselinePlan,
  manualPlan,
  activePlan,
  taskStatuses,
  currentTick,
  makespan,
  isPlaying,
  playbackSpeed,
  toast,
  isGridFullscreen,
  onToggleGridFullscreen,
  onBrushModeChange,
  onOverlayModeChange,
  onCellAction,
  onPlayPause,
  onResetPlayback,
  onSpeedChange,
  onTickChange,
}: GridCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [hovered, setHovered] = useState<Coord | null>(null);
  const [isPointerDown, setIsPointerDown] = useState(false);

  const regionMap = new Map(regions.map((r) => [r.id, r]));
  const selectedRegion = regionMap.get(selectedRegionId);
  const pickingTask = pickingTaskId ? tasks.find((t) => t.id === pickingTaskId) : null;

  const getCellFromEvent = (e: React.MouseEvent<HTMLCanvasElement>): Coord | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const x = Math.floor(((e.clientX - rect.left) / rect.width) * GRID_WIDTH);
    const y = Math.floor(((e.clientY - rect.top) / rect.height) * GRID_HEIGHT);
    if (x < 0 || x >= GRID_WIDTH || y < 0 || y >= GRID_HEIGHT) return null;
    return { x, y };
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const render = () => {
      const rect = container.getBoundingClientRect();
      const size = Math.max(200, Math.floor(Math.min(rect.width - 8, rect.height - 8)));
      const dpr = window.devicePixelRatio || 1;
      canvas.style.width = `${size}px`;
      canvas.style.height = `${size}px`;
      canvas.width = Math.round(size * dpr);
      canvas.height = Math.round(size * dpr);

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const cellSize = size / GRID_WIDTH;

      // Background
      ctx.fillStyle = '#070d1a';
      ctx.fillRect(0, 0, size, size);

      // Layer 2: Painted regions & NFZ hatch
      const rMap = new Map(regions.map((r) => [r.id, r]));
      for (let y = 0; y < GRID_HEIGHT; y++) {
        for (let x = 0; x < GRID_WIDTH; x++) {
          const cell = grid[y][x];
          if (!cell.regionId && !cell.isNoFlyZone) continue;

          const px = x * cellSize;
          const py = y * cellSize;

          if (cell.isNoFlyZone) {
            ctx.fillStyle = 'rgba(239, 68, 68, 0.35)';
            ctx.fillRect(px, py, cellSize, cellSize);
            // Translucent diagonal hatch
            ctx.strokeStyle = 'rgba(252, 165, 165, 0.45)';
            ctx.lineWidth = Math.max(0.7, cellSize * 0.09);
            ctx.beginPath();
            ctx.moveTo(px, py + cellSize);
            ctx.lineTo(px + cellSize, py);
            ctx.stroke();
          } else {
            const reg = cell.regionId ? rMap.get(cell.regionId) : undefined;
            ctx.fillStyle = reg ? `${reg.color}cc` : '#1e293b';
            ctx.fillRect(px, py, cellSize, cellSize);
          }
        }
      }

      // Layer 1: Subtle grid lines
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
      ctx.lineWidth = 0.5;
      ctx.beginPath();
      for (let i = 0; i <= GRID_WIDTH; i++) {
        const pos = i * cellSize;
        ctx.moveTo(pos, 0);
        ctx.lineTo(pos, size);
      }
      for (let j = 0; j <= GRID_HEIGHT; j++) {
        const pos = j * cellSize;
        ctx.moveTo(0, pos);
        ctx.lineTo(size, pos);
      }
      ctx.stroke();

      // Layer 3: Route lines (drawn from actual timeline + subSteps so detours always match)
      const drawRoutes = (plan: PlanResult | null, dashed: boolean, alpha: number) => {
        if (!plan) return;
        const dMap = new Map(drones.map((d) => [d.id, d]));
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.lineWidth = Math.max(1.5, cellSize * 0.18);
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        if (dashed) {
          ctx.setLineDash([Math.max(3, cellSize * 0.4), Math.max(2, cellSize * 0.25)]);
        }

        for (const r of plan.routes) {
          if (r.timeline.length < 2) continue;
          const d = dMap.get(r.droneId);
          ctx.strokeStyle = d?.color ?? '#38bdf8';
          ctx.beginPath();
          ctx.moveTo((r.timeline[0].x + 0.5) * cellSize, (r.timeline[0].y + 0.5) * cellSize);
          for (let i = 1; i < r.timeline.length; i++) {
            const f = r.timeline[i];
            if (f.subSteps && f.subSteps.length > 0) {
              for (const s of f.subSteps) {
                ctx.lineTo((s.x + 0.5) * cellSize, (s.y + 0.5) * cellSize);
              }
            } else {
              ctx.lineTo((f.x + 0.5) * cellSize, (f.y + 0.5) * cellSize);
            }
          }
          ctx.stroke();
        }
        ctx.restore();
      };

      if (overlayMode === 'Optimized') {
        drawRoutes(optimizedPlan, true, 0.85);
      } else if (overlayMode === 'Baseline') {
        drawRoutes(baselinePlan, true, 0.8);
      } else if (overlayMode === 'Both') {
        drawRoutes(baselinePlan, true, 0.4);
        drawRoutes(optimizedPlan, false, 0.85);
      } else if (overlayMode === 'Manual') {
        drawRoutes(manualPlan, true, 0.9);
      }

      // Layer 4: Depot icon (D)
      const dx = (depot.x + 0.5) * cellSize;
      const dy = (depot.y + 0.5) * cellSize;
      const depotR = Math.max(5.5, cellSize * 0.72);
      ctx.fillStyle = '#0f172a';
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(dx, dy, depotR, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#38bdf8';
      ctx.font = `bold ${Math.max(8, cellSize * 0.85)}px ui-monospace, monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('D', dx, dy + 0.5);

      // Layer 5: Task pins
      for (const t of tasks) {
        const tx = (t.destX + 0.5) * cellSize;
        const ty = (t.destY + 0.5) * cellSize;
        const status = taskStatuses.get(t.id) ?? 'PENDING';
        const r = Math.max(4.5, cellSize * 0.52);

        ctx.fillStyle = status === 'COMPLETED' ? '#064e3b' : status === 'FAILED' ? '#4c0519' : '#0f172a';
        ctx.strokeStyle =
          status === 'COMPLETED'
            ? '#34d399'
            : status === 'FAILED'
            ? '#f43f5e'
            : PRIORITY_COLORS[t.priority] ?? '#94a3b8';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(tx, ty, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // Status overlay icon or TID label
        ctx.font = `bold ${Math.max(7, cellSize * 0.62)}px ui-sans-serif, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        if (status === 'FAILED') {
          ctx.fillStyle = '#fb7185';
          ctx.fillText('×', tx, ty + 0.5);
        } else if (status === 'COMPLETED') {
          ctx.fillStyle = '#34d399';
          ctx.fillText('✓', tx, ty + 0.5);
        } else {
          ctx.fillStyle = '#f8fafc';
          ctx.fillText(t.tid, tx, ty - r - Math.max(4, cellSize * 0.45));
        }

        if (status === 'FAILED' || status === 'COMPLETED') {
          ctx.fillStyle = '#e2e8f0';
          ctx.fillText(t.tid, tx, ty - r - Math.max(4, cellSize * 0.45));
        }
      }

      // Layer 6: Animated drone markers (radial fan-out when multiple share a cell)
      if (activePlan) {
        const dMap = new Map(drones.map((d) => [d.id, d]));
        const cellGroups = new Map<string, Array<{ r: typeof activePlan.routes[number]; d: Drone; frame: typeof activePlan.routes[number]['timeline'][number] }>>();
        for (const r of activePlan.routes) {
          const d = dMap.get(r.droneId);
          if (!d || r.timeline.length === 0) continue;
          const frame = r.timeline[Math.min(currentTick, r.timeline.length - 1)];
          const key = `${frame.x},${frame.y}`;
          const list = cellGroups.get(key) ?? [];
          list.push({ r, d, frame });
          cellGroups.set(key, list);
        }

        for (const group of cellGroups.values()) {
          const count = group.length;
          group.forEach(({ d, frame }, idx) => {
            let x = (frame.x + 0.5) * cellSize;
            let y = (frame.y + 0.5) * cellSize;
            if (count > 1) {
              const angle = (idx / count) * Math.PI * 2 - Math.PI / 2;
              const offset = Math.max(4, cellSize * 0.42);
              x += Math.cos(angle) * offset;
              y += Math.sin(angle) * offset;
            }
            const markerR = Math.max(5.5, cellSize * 0.6);

            // Conflict / Hover / Stranded pulse ring
            if (
              frame.action === 'WAIT_CONFLICT' ||
              frame.action === 'SERVICING' ||
              frame.action === 'STRANDED'
            ) {
              ctx.strokeStyle =
                frame.action === 'STRANDED'
                  ? '#f43f5e'
                  : frame.action === 'WAIT_CONFLICT'
                  ? '#f59e0b'
                  : '#34d399';
              ctx.lineWidth = 2;
              ctx.beginPath();
              ctx.arc(x, y, markerR + 3.5, 0, Math.PI * 2);
              ctx.stroke();
            }

            // Drone body
            ctx.fillStyle = d.color;
            ctx.beginPath();
            ctx.arc(x, y, markerR, 0, Math.PI * 2);
            ctx.fill();

            // Battery ring
            const batPct = Math.max(0, Math.min(1, frame.batteryRemaining / Math.max(1, d.maxBattery)));
            ctx.strokeStyle = batPct > 0.3 ? '#f8fafc' : '#ef4444';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(x, y, markerR + 1.5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * batPct);
            ctx.stroke();

            // Name tag
            ctx.fillStyle = '#0f172a';
            ctx.font = `bold ${Math.max(7, cellSize * 0.55)}px ui-monospace, monospace`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(d.name.slice(0, 1), x, y + 0.5);
          });
        }
      }

      // Hover highlight
      if (hovered) {
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(hovered.x * cellSize, hovered.y * cellSize, cellSize, cellSize);
      }
    };

    render();
    const observer = new ResizeObserver(render);
    observer.observe(container);
    return () => observer.disconnect();
  }, [
    grid,
    regions,
    drones,
    tasks,
    depot,
    overlayMode,
    optimizedPlan,
    baselinePlan,
    manualPlan,
    activePlan,
    taskStatuses,
    currentTick,
    hovered,
  ]);

  const hoveredCell = hovered ? grid[hovered.y]?.[hovered.x] : null;
  const hoveredRegionName = hoveredCell?.isNoFlyZone
    ? 'No-Fly Zone'
    : hoveredCell?.regionId
    ? regionMap.get(hoveredCell.regionId)?.name ?? 'Custom'
    : 'Ground';

  const hoveredTasks = hovered
    ? tasks.filter((t) => t.destX === hovered.x && t.destY === hovered.y)
    : [];
  const hoveredViolations = hoveredTasks
    .map((t) => ({
      task: t,
      violation: activePlan?.violations.find((v) => v.taskId === t.id),
    }))
    .filter((entry) => Boolean(entry.violation));

  const failedDroneIds = new Set(
    (activePlan?.violations ?? [])
      .filter(
        (v) =>
          v.code === 'BATTERY_CONFLICT_UNRESOLVED' ||
          v.code === 'RETURN_PATH_BLOCKED' ||
          v.code === 'RANGE_EXCEEDED'
      )
      .map((v) => v.droneId)
      .filter((id): id is string => Boolean(id))
  );

  // Active conflict toast at currentTick
  const tickConflicts = activePlan?.conflicts.filter((c) => c.tick === currentTick) ?? [];

  return (
    <main className="flex h-full flex-col overflow-hidden bg-slate-950">
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/80 px-3 py-1.5 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            onClick={() => onBrushModeChange('PAINT_REGION')}
            className={`flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium transition ${
              brushMode === 'PAINT_REGION'
                ? 'bg-sky-600 text-white'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            <Paintbrush className="h-3.5 w-3.5" />
            Paint: {selectedRegion?.name ?? 'Region'}
          </button>
          <button
            onClick={() => onBrushModeChange('SET_DEPOT')}
            className={`flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium transition ${
              brushMode === 'SET_DEPOT'
                ? 'bg-sky-600 text-white'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            <MapPin className="h-3.5 w-3.5" /> Set Start Depot
          </button>
          <button
            disabled={!pickingTask}
            title={
              pickingTask
                ? `Click a cell on the grid to place ${pickingTask.tid}`
                : "Click a task's crosshair icon in the Tasks table first"
            }
            onClick={() => onBrushModeChange('PICK_TASK')}
            className={`flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium transition disabled:cursor-not-allowed disabled:opacity-45 ${
              brushMode === 'PICK_TASK' && pickingTask
                ? 'bg-amber-600 text-white'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            <Crosshair className="h-3.5 w-3.5" />
            {pickingTask ? `Pick Dest: ${pickingTask.tid}` : 'Pick Task Dest'}
          </button>
          <button
            onClick={() => onBrushModeChange('ERASE')}
            className={`flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium transition ${
              brushMode === 'ERASE'
                ? 'bg-slate-600 text-white'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            <Eraser className="h-3.5 w-3.5" /> Erase
          </button>
        </div>

        {/* Right controls: hover tooltip + fullscreen toggle */}
        <div className="flex items-center gap-1.5">
          <div className="max-w-[360px] truncate rounded border border-slate-800 bg-slate-950 px-2 py-0.5 font-mono text-[10px] text-slate-300">
            {hovered && hoveredCell ? (
              hoveredViolations.length > 0 ? (
                <span
                  className="text-rose-300"
                  title={hoveredViolations
                    .map((ev) => `${ev.task.tid}: ${ev.violation?.message ?? ''}`)
                    .join('\n')}
                >
                  ({hovered.x}, {hovered.y}) |{' '}
                  {hoveredViolations.map((ev) => `${ev.task.tid}:${ev.violation?.code}`).join(', ')}
                </span>
              ) : (
                <span>
                  ({hovered.x}, {hovered.y}) | {hoveredRegionName} | Alt: {hoveredCell.altitude}m
                  {hoveredCell.isNoFlyZone ? ' | NFZ' : ''}
                  {hoveredTasks.length > 0 ? ` | ${hoveredTasks.map((t) => t.tid).join(', ')}` : ''}
                </span>
              )
            ) : (
              <span className="text-slate-500">50×50 Grid — hover to inspect</span>
            )}
          </div>
          <button
            onClick={onToggleGridFullscreen}
            title={isGridFullscreen ? 'Exit Fullscreen Grid (Esc)' : 'Fullscreen Grid View'}
            aria-label={isGridFullscreen ? 'Exit Fullscreen Grid' : 'Fullscreen Grid View'}
            className={`flex items-center gap-1 rounded border px-1.5 py-1 text-[11px] font-medium transition ${
              isGridFullscreen
                ? 'border-sky-500/60 bg-sky-600/30 text-sky-200 hover:bg-sky-600/40'
                : 'border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700 hover:text-white'
            }`}
          >
            {isGridFullscreen ? (
              <Minimize2 className="h-3.5 w-3.5" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Inline Toast */}
      {(toast || tickConflicts.length > 0) && (
        <div className="flex items-center gap-2 border-b border-amber-800/60 bg-amber-950/60 px-3 py-1 text-[11px] text-amber-200">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
          <span>
            {toast ??
              `Tick ${currentTick}: ${tickConflicts[0].type} (${tickConflicts[0].droneA} vs ${tickConflicts[0].droneB}) — ${tickConflicts[0].resolution}`}
          </span>
        </div>
      )}

      {/* Canvas Container */}
      <div
        ref={containerRef}
        className="flex min-h-0 flex-1 items-center justify-center overflow-hidden p-1"
      >
        <canvas
          ref={canvasRef}
          onMouseDown={(e) => {
            setIsPointerDown(true);
            const cell = getCellFromEvent(e);
            if (cell) onCellAction(cell.x, cell.y);
          }}
          onMouseMove={(e) => {
            const cell = getCellFromEvent(e);
            setHovered(cell);
            if (isPointerDown && cell && (brushMode === 'PAINT_REGION' || brushMode === 'ERASE')) {
              onCellAction(cell.x, cell.y);
            }
          }}
          onMouseUp={() => setIsPointerDown(false)}
          onMouseLeave={() => {
            setIsPointerDown(false);
            setHovered(null);
          }}
          className="cursor-crosshair rounded border border-slate-800 shadow-lg"
        />
      </div>

      {/* Bottom Playback Bar */}
      <div className="flex flex-wrap items-center gap-2 border-t border-slate-800 bg-slate-900/90 px-3 py-1.5 text-xs">
        <div className="flex items-center gap-1">
          <button
            onClick={onPlayPause}
            className="flex items-center gap-1 rounded bg-sky-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-sky-500"
          >
            {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            {isPlaying ? 'Pause' : 'Play'}
          </button>
          <button
            onClick={onResetPlayback}
            title="Reset to tick 0"
            className="rounded bg-slate-800 p-1 text-slate-300 hover:bg-slate-700"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
          <div className="ml-1 flex overflow-hidden rounded border border-slate-700 text-[10px]">
            {([1, 2, 4] as const).map((sp) => (
              <button
                key={sp}
                onClick={() => onSpeedChange(sp)}
                className={`px-1.5 py-0.5 font-mono ${
                  playbackSpeed === sp
                    ? 'bg-sky-600 text-white'
                    : 'bg-slate-900 text-slate-400 hover:text-white'
                }`}
              >
                {sp}x
              </button>
            ))}
          </div>
        </div>

        <div className="flex min-w-[140px] flex-1 items-center gap-2">
          <span className="font-mono text-[10px] text-slate-400">
            t={currentTick}/{makespan}
          </span>
          <input
            type="range"
            min={0}
            max={Math.max(0, makespan)}
            value={Math.min(currentTick, makespan)}
            onChange={(e) => onTickChange(Number(e.target.value))}
            className="h-1.5 flex-1 cursor-pointer accent-sky-500"
          />
        </div>

        <div className="flex overflow-hidden rounded border border-slate-700 text-[10px]">
          {(['Optimized', 'Baseline', 'Both', ...(hasManualPlan ? ['Manual'] : [])] as RouteOverlayMode[]).map(
            (mode) => (
              <button
                key={mode}
                onClick={() => onOverlayModeChange(mode)}
                className={`px-2 py-0.5 font-medium ${
                  overlayMode === mode
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-900 text-slate-400 hover:text-white'
                }`}
              >
                {mode}
              </button>
            )
          )}
        </div>
      </div>

      {/* Live Telemetry Strip */}
      <div className="flex flex-wrap gap-1.5 border-t border-slate-800 bg-slate-950 px-3 py-1.5">
        {drones.map((d) => {
          const route = activePlan?.routes.find((r) => r.droneId === d.id);
          const frame = route?.timeline[Math.min(currentTick, Math.max(0, (route?.timeline.length ?? 1) - 1))];
          const batRemaining = frame ? frame.batteryRemaining : d.battery;
          const batPct = Math.max(0, Math.min(100, (batRemaining / Math.max(1, d.maxBattery)) * 100));

          let statusLabel = 'IDLE';
          let statusColor = 'text-slate-400';
          if (frame) {
            if (frame.action === 'SERVICING') {
              statusLabel = 'SERVICING';
              statusColor = 'text-emerald-400';
            } else if (frame.action === 'WAIT_CONFLICT') {
              statusLabel = 'WAITING - CONFLICT';
              statusColor = 'text-amber-400';
            } else if (frame.action === 'MOVE') {
              statusLabel = frame.taskId ? 'EN ROUTE' : 'RETURNING';
              statusColor = 'text-sky-400';
            } else if (frame.action === 'STRANDED') {
              statusLabel = 'FAILED';
              statusColor = 'text-rose-400';
            } else {
              statusLabel = 'IDLE';
              statusColor = 'text-slate-400';
            }
          }
          if (batRemaining < 0 || failedDroneIds.has(d.id)) {
            statusLabel = 'FAILED';
            statusColor = 'text-rose-400';
          }

          return (
            <div
              key={d.id}
              className="flex min-w-[165px] flex-1 items-center gap-2 rounded border border-slate-800 bg-slate-900/70 px-2 py-1 text-[10px]"
            >
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: d.color }} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-1">
                  <span className="truncate font-semibold text-slate-200">{d.name}</span>
                  <span className={`font-mono text-[9px] font-bold ${statusColor}`}>{statusLabel}</span>
                </div>
                <div className="mt-0.5 flex items-center gap-1.5">
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-800">
                    <div
                      className={`h-full transition-all ${
                        batPct > 40 ? 'bg-emerald-500' : batPct > 20 ? 'bg-amber-500' : 'bg-rose-500'
                      }`}
                      style={{ width: `${batPct}%` }}
                    />
                  </div>
                  <span className="font-mono text-[9px] text-slate-400">{Math.round(batPct)}%</span>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </main>
  );
}
