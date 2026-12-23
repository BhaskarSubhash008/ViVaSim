import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Battery,
  Crosshair,
  Layers,
  Minus,
  Package,
  Plane,
  Plus,
  RotateCcw,
  X,
} from 'lucide-react';
import { Coord, Drone, GridCell, PlanResult, Region, Task, TaskStatus } from '../types';
import { GRID_HEIGHT, GRID_WIDTH } from '../engine/constants';

export type BrushMode = 'SELECT' | 'PAINT_REGION' | 'SET_DEPOT' | 'PICK_TASK' | 'ERASE';
export type RouteOverlayMode = 'Optimized' | 'Baseline' | 'Both' | 'Manual';

export type FocusedEntity =
  | { type: 'drone'; id: string }
  | { type: 'task'; id: string }
  | null;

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
  optimizedPlan: PlanResult | null;
  baselinePlan: PlanResult | null;
  manualPlan: PlanResult | null;
  activePlan: PlanResult | null;
  taskStatuses: Map<string, TaskStatus>;
  currentTick: number;
  minDroneAltitude: number;
  toast: string | null;
  focusedEntity: FocusedEntity;
  onFocusChange: (entity: FocusedEntity) => void;
  onCellAction: (x: number, y: number) => void;
}

const PRIORITY_COLORS: Record<number, string> = {
  5: '#f43f5e',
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
  brushMode,
  overlayMode,
  optimizedPlan,
  baselinePlan,
  manualPlan,
  activePlan,
  taskStatuses,
  currentTick,
  minDroneAltitude,
  toast,
  focusedEntity,
  onFocusChange,
  onCellAction,
}: GridCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [hovered, setHovered] = useState<Coord | null>(null);
  const [cursorPos, setCursorPos] = useState<{ x: number; y: number } | null>(null);
  const [isPointerDown, setIsPointerDown] = useState(false);

  // Zoom & pan state (0.5x to 3.0x, step 0.25)
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const panDragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const didPanRef = useRef(false);

  const clampZoom = (val: number) => Math.max(0.5, Math.min(3.0, Math.round(val * 4) / 4));
  const handleZoomIn = () => setZoom((z) => clampZoom(z + 0.25));
  const handleZoomOut = () =>
    setZoom((z) => {
      const next = clampZoom(z - 0.25);
      if (next <= 1) setPan({ x: 0, y: 0 });
      return next;
    });
  const handleZoomReset = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  // Non-passive wheel zoom listener on canvas container
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.25 : -0.25;
      setZoom((z) => {
        const next = clampZoom(z + delta);
        if (next <= 1) setPan({ x: 0, y: 0 });
        return next;
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const regionMap = new Map(regions.map((r) => [r.id, r]));

  // Determine which drone's route is highlighted when an entity is focused
  const focusedDroneId: string | null = (() => {
    if (!focusedEntity) return null;
    if (focusedEntity.type === 'drone') return focusedEntity.id;
    if (!activePlan) return null;
    const owner = activePlan.routes.find((r) => r.taskIds.includes(focusedEntity.id));
    return owner?.droneId ?? null;
  })();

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
      // Keep the 50×50 grid crisp & square with generous breathing room inside full viewport
      const size = Math.max(240, Math.floor(Math.min(rect.width, rect.height) - 24));
      const dpr = window.devicePixelRatio || 1;
      canvas.style.width = `${size}px`;
      canvas.style.height = `${size}px`;
      canvas.width = Math.round(size * dpr);
      canvas.height = Math.round(size * dpr);

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const cellSize = size / GRID_WIDTH;

      // Deep charcoal backdrop
      ctx.fillStyle = '#070b14';
      ctx.fillRect(0, 0, size, size);

      // Layer 1: Painted regions & NFZ hatch
      const rMap = new Map(regions.map((r) => [r.id, r]));
      for (let y = 0; y < GRID_HEIGHT; y++) {
        for (let x = 0; x < GRID_WIDTH; x++) {
          const cell = grid[y][x];
          if (!cell.regionId && !cell.isNoFlyZone) continue;

          const px = x * cellSize;
          const py = y * cellSize;

          if (cell.isNoFlyZone) {
            ctx.fillStyle = 'rgba(244, 63, 94, 0.30)';
            ctx.fillRect(px, py, cellSize, cellSize);
            ctx.strokeStyle = 'rgba(251, 113, 133, 0.45)';
            ctx.lineWidth = Math.max(0.7, cellSize * 0.08);
            ctx.beginPath();
            ctx.moveTo(px, py + cellSize);
            ctx.lineTo(px + cellSize, py);
            ctx.stroke();
          } else {
            const reg = cell.regionId ? rMap.get(cell.regionId) : undefined;
            ctx.fillStyle = reg ? `${reg.color}b8` : '#1e293b';
            ctx.fillRect(px, py, cellSize, cellSize);
          }
        }
      }

      // Layer 2: Subtle low-contrast gridlines
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.09)';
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

      // Layer 3: Route lines (dim non-focused routes to 25% opacity)
      const drawRoutes = (plan: PlanResult | null, dashed: boolean, baseAlpha: number) => {
        if (!plan) return;
        const dMap = new Map(drones.map((d) => [d.id, d]));
        ctx.save();
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        if (dashed) {
          ctx.setLineDash([Math.max(3, cellSize * 0.38), Math.max(2, cellSize * 0.24)]);
        }

        for (const r of plan.routes) {
          if (r.timeline.length < 2) continue;
          const isDimmed = focusedDroneId !== null && r.droneId !== focusedDroneId;
          ctx.globalAlpha = isDimmed ? baseAlpha * 0.25 : baseAlpha;
          ctx.lineWidth =
            focusedDroneId === r.droneId
              ? Math.max(2.6, cellSize * 0.28)
              : Math.max(1.5, cellSize * 0.16);
          const d = dMap.get(r.droneId);
          ctx.strokeStyle = d?.color ?? '#2dd4bf';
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
        drawRoutes(optimizedPlan, true, 0.88);
      } else if (overlayMode === 'Baseline') {
        drawRoutes(baselinePlan, true, 0.82);
      } else if (overlayMode === 'Both') {
        drawRoutes(baselinePlan, true, 0.38);
        drawRoutes(optimizedPlan, false, 0.9);
      } else if (overlayMode === 'Manual') {
        drawRoutes(manualPlan, true, 0.9);
      }

      // Layer 4: Depot icon (D)
      const dx = (depot.x + 0.5) * cellSize;
      const dy = (depot.y + 0.5) * cellSize;
      const depotR = Math.max(6, cellSize * 0.68);
      ctx.fillStyle = '#0f172a';
      ctx.strokeStyle = '#2dd4bf';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(dx, dy, depotR, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#2dd4bf';
      ctx.font = `bold ${Math.max(8, cellSize * 0.78)}px ui-monospace, monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('D', dx, dy + 0.5);

      // Layer 5: Task pins
      for (const t of tasks) {
        const tx = (t.destX + 0.5) * cellSize;
        const ty = (t.destY + 0.5) * cellSize;
        const status = taskStatuses.get(t.id) ?? 'PENDING';
        const isFocusedTask = focusedEntity?.type === 'task' && focusedEntity.id === t.id;
        const r = Math.max(5, cellSize * (isFocusedTask ? 0.62 : 0.48));

        ctx.save();
        if (focusedEntity && !isFocusedTask && focusedDroneId) {
          const ownerRoute = activePlan?.routes.find((rt) => rt.taskIds.includes(t.id));
          if (ownerRoute?.droneId !== focusedDroneId) ctx.globalAlpha = 0.35;
        }

        if (isFocusedTask) {
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(tx, ty, r + 3.5, 0, Math.PI * 2);
          ctx.stroke();
        }

        ctx.fillStyle =
          status === 'COMPLETED' ? '#064e3b' : status === 'FAILED' ? '#4c0519' : '#0f172a';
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

        ctx.font = `bold ${Math.max(7.5, cellSize * 0.56)}px ui-sans-serif, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        if (status === 'FAILED') {
          ctx.fillStyle = '#fb7185';
          ctx.fillText('×', tx, ty + 0.5);
        } else if (status === 'COMPLETED') {
          ctx.fillStyle = '#34d399';
          ctx.fillText('✓', tx, ty + 0.5);
        }

        ctx.fillStyle = '#e2e8f0';
        ctx.fillText(t.tid, tx, ty - r - Math.max(4.5, cellSize * 0.42));
        ctx.restore();
      }

      // Layer 6: Animated drone markers (radial fan-out when co-located)
      if (activePlan) {
        const dMap = new Map(drones.map((d) => [d.id, d]));
        const cellGroups = new Map<
          string,
          Array<{
            r: (typeof activePlan.routes)[number];
            d: Drone;
            frame: (typeof activePlan.routes)[number]['timeline'][number];
          }>
        >();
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
              const offset = Math.max(5, cellSize * 0.44);
              x += Math.cos(angle) * offset;
              y += Math.sin(angle) * offset;
            }
            const isFocusedDrone = focusedDroneId === d.id;
            const isDimmed = focusedDroneId !== null && !isFocusedDrone;
            const markerR = Math.max(6, cellSize * (isFocusedDrone ? 0.68 : 0.56));

            ctx.save();
            if (isDimmed) ctx.globalAlpha = 0.3;

            if (isFocusedDrone) {
              ctx.strokeStyle = '#ffffff';
              ctx.lineWidth = 1.5;
              ctx.beginPath();
              ctx.arc(x, y, markerR + 4.5, 0, Math.PI * 2);
              ctx.stroke();
            }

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
              ctx.arc(x, y, markerR + 3, 0, Math.PI * 2);
              ctx.stroke();
            }

            ctx.fillStyle = d.color;
            ctx.beginPath();
            ctx.arc(x, y, markerR, 0, Math.PI * 2);
            ctx.fill();

            const batPct = Math.max(0, Math.min(1, frame.batteryRemaining / Math.max(1, d.maxBattery)));
            ctx.strokeStyle = batPct > 0.3 ? '#f8fafc' : '#ef4444';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(x, y, markerR + 1.5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * batPct);
            ctx.stroke();

            ctx.fillStyle = '#0f172a';
            ctx.font = `bold ${Math.max(7.5, cellSize * 0.52)}px ui-monospace, monospace`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(d.name.slice(0, 1), x, y + 0.5);
            ctx.restore();
          });
        }
      }

      // Hover cell outline
      if (hovered) {
        ctx.strokeStyle = 'rgba(45, 212, 191, 0.9)';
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
    focusedEntity,
    focusedDroneId,
  ]);

  const handleSelectAtCell = (x: number, y: number) => {
    // Check drones at currentTick first
    if (activePlan) {
      for (const r of activePlan.routes) {
        const frame = r.timeline[Math.min(currentTick, Math.max(0, r.timeline.length - 1))];
        if (frame && frame.x === x && frame.y === y) {
          onFocusChange({ type: 'drone', id: r.droneId });
          return;
        }
      }
    }
    // Then check tasks at cell
    const hitTask = tasks.find((t) => t.destX === x && t.destY === y);
    if (hitTask) {
      onFocusChange({ type: 'task', id: hitTask.id });
      return;
    }
    // Empty canvas clears focus
    onFocusChange(null);
  };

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

  const tickConflicts = activePlan?.conflicts.filter((c) => c.tick === currentTick) ?? [];

  // Focused inspector data
  const focusedDrone =
    focusedEntity?.type === 'drone' ? drones.find((d) => d.id === focusedEntity.id) : null;
  const focusedDroneRoute = focusedDrone
    ? activePlan?.routes.find((r) => r.droneId === focusedDrone.id)
    : null;
  const focusedDroneFrame = focusedDroneRoute
    ? focusedDroneRoute.timeline[
        Math.min(currentTick, Math.max(0, focusedDroneRoute.timeline.length - 1))
      ]
    : null;

  const focusedTask =
    focusedEntity?.type === 'task' ? tasks.find((t) => t.id === focusedEntity.id) : null;
  const focusedTaskStatus = focusedTask ? taskStatuses.get(focusedTask.id) ?? 'PENDING' : 'PENDING';
  const focusedTaskViolation = focusedTask
    ? activePlan?.violations.find((v) => v.taskId === focusedTask.id)
    : undefined;

  return (
    <div
      ref={containerRef}
      className="relative flex h-full w-full items-center justify-center overflow-hidden bg-slate-950"
    >
      {/* Compact Floating Zoom Toolbar (top-center of grid canvas) */}
      <div className="pointer-events-auto absolute left-1/2 top-2.5 z-10 flex -translate-x-1/2 items-center gap-1 rounded-full border border-white/10 bg-slate-950/85 px-2 py-1 text-[10.5px] shadow-xl backdrop-blur-md">
        <button
          type="button"
          onClick={handleZoomOut}
          disabled={zoom <= 0.5}
          title="Zoom Out"
          aria-label="Zoom Out"
          className="rounded-full p-1 text-slate-300 transition hover:bg-white/10 hover:text-white disabled:cursor-not-allowed disabled:opacity-35"
        >
          <Minus className="h-3 w-3" />
        </button>
        <span className="w-10 text-center font-mono text-[10px] font-medium text-slate-200">
          {Math.round(zoom * 100)}%
        </span>
        <button
          type="button"
          onClick={handleZoomIn}
          disabled={zoom >= 3}
          title="Zoom In"
          aria-label="Zoom In"
          className="rounded-full p-1 text-slate-300 transition hover:bg-white/10 hover:text-white disabled:cursor-not-allowed disabled:opacity-35"
        >
          <Plus className="h-3 w-3" />
        </button>
        <span className="mx-0.5 h-3.5 w-px bg-white/15" />
        <button
          type="button"
          onClick={handleZoomReset}
          disabled={zoom === 1 && pan.x === 0 && pan.y === 0}
          title="Reset zoom to fit view"
          className="flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] text-slate-300 transition hover:bg-white/10 hover:text-white disabled:cursor-not-allowed disabled:opacity-35"
        >
          <RotateCcw className="h-2.5 w-2.5" /> Reset
        </button>
      </div>

      <canvas
        ref={canvasRef}
        style={{
          transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
          transformOrigin: 'center center',
        }}
        onMouseDown={(e) => {
          // Support panning with middle-mouse or Shift+drag when zoomed in
          if (e.button === 1 || (zoom > 1 && e.shiftKey)) {
            panDragRef.current = {
              startX: e.clientX,
              startY: e.clientY,
              origX: pan.x,
              origY: pan.y,
            };
            didPanRef.current = false;
            return;
          }
          const cell = getCellFromEvent(e);
          if (!cell) return;
          if (brushMode === 'SELECT') {
            if (zoom > 1) {
              panDragRef.current = {
                startX: e.clientX,
                startY: e.clientY,
                origX: pan.x,
                origY: pan.y,
              };
              didPanRef.current = false;
            } else {
              handleSelectAtCell(cell.x, cell.y);
            }
            return;
          }
          setIsPointerDown(true);
          onCellAction(cell.x, cell.y);
        }}
        onMouseMove={(e) => {
          if (panDragRef.current) {
            const dx = e.clientX - panDragRef.current.startX;
            const dy = e.clientY - panDragRef.current.startY;
            if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
              didPanRef.current = true;
              setPan({
                x: panDragRef.current.origX + dx,
                y: panDragRef.current.origY + dy,
              });
            }
            return;
          }
          const cell = getCellFromEvent(e);
          setHovered(cell);
          setCursorPos({ x: e.clientX, y: e.clientY });
          if (isPointerDown && cell && (brushMode === 'PAINT_REGION' || brushMode === 'ERASE')) {
            onCellAction(cell.x, cell.y);
          }
        }}
        onMouseUp={(e) => {
          if (panDragRef.current) {
            const wasClick = !didPanRef.current;
            panDragRef.current = null;
            didPanRef.current = false;
            if (wasClick && brushMode === 'SELECT') {
              const cell = getCellFromEvent(e);
              if (cell) handleSelectAtCell(cell.x, cell.y);
            }
          }
          setIsPointerDown(false);
        }}
        onMouseLeave={() => {
          panDragRef.current = null;
          didPanRef.current = false;
          setIsPointerDown(false);
          setHovered(null);
          setCursorPos(null);
        }}
        className={`rounded-lg border border-white/10 shadow-2xl transition-transform duration-75 ${
          brushMode === 'SELECT'
            ? zoom > 1
              ? 'cursor-grab active:cursor-grabbing'
              : 'cursor-pointer'
            : 'cursor-crosshair'
        }`}
      />

      {/* Cursor-Following Floating Glass Tooltip */}
      {hovered && hoveredCell && cursorPos && (
        <div
          className="pointer-events-none fixed z-30 rounded-lg border border-white/15 bg-slate-950/85 px-2.5 py-1.5 font-mono text-[10px] text-slate-200 shadow-2xl backdrop-blur-md"
          style={{
            left: Math.min(window.innerWidth - 220, cursorPos.x + 14),
            top: Math.max(12, cursorPos.y - 54),
          }}
        >
          <div className="flex items-center gap-1.5 font-semibold text-white">
            <span>
              ({hovered.x}, {hovered.y})
            </span>
            <span className="text-slate-500">|</span>
            <span className={hoveredCell.isNoFlyZone ? 'text-rose-400' : 'text-teal-300'}>
              {hoveredRegionName}
            </span>
          </div>
          <div className="text-slate-300">
            Elev: {hoveredCell.altitude}m AGL
            {minDroneAltitude > 0 ? ` | Floor: ${minDroneAltitude}m` : ''}
          </div>
          {hoveredViolations.length > 0 && (
            <div className="mt-0.5 text-rose-300">
              {hoveredViolations.map((ev) => `${ev.task.tid}: ${ev.violation?.code}`).join(', ')}
            </div>
          )}
        </div>
      )}

      {/* Floating Toast (below zoom bar inside canvas area) */}
      {(toast || tickConflicts.length > 0) && (
        <div className="pointer-events-none absolute left-1/2 top-12 z-20 flex -translate-x-1/2 items-center gap-2 rounded-full border border-amber-500/35 bg-slate-950/85 px-3.5 py-1 text-[11px] text-amber-200 shadow-2xl backdrop-blur-md">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
          <span className="max-w-[420px] truncate">
            {toast ??
              `Tick ${currentTick}: ${tickConflicts[0].type} (${tickConflicts[0].droneA} vs ${tickConflicts[0].droneB})`}
          </span>
        </div>
      )}

      {/* Click-to-Focus Floating Inspector Card */}
      {focusedDrone && (
        <div className="absolute bottom-20 right-4 z-20 w-60 rounded-xl border border-white/15 bg-slate-950/85 p-3 text-xs text-slate-200 shadow-2xl backdrop-blur-md">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold text-white">
              <span
                className="h-2.5 w-2.5 rounded-full"
                style={{ backgroundColor: focusedDrone.color }}
              />
              <Plane className="h-3.5 w-3.5 text-teal-300" />
              <span>{focusedDrone.name}</span>
            </div>
            <button
              onClick={() => onFocusChange(null)}
              className="rounded p-0.5 text-slate-400 hover:bg-white/10 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          {(() => {
            const bat = focusedDroneFrame
              ? Math.max(0, focusedDroneFrame.batteryRemaining)
              : focusedDrone.battery;
            const pct = Math.max(
              0,
              Math.min(100, (bat / Math.max(1, focusedDrone.maxBattery)) * 100)
            );
            const eta = focusedDroneRoute
              ? Math.max(0, focusedDroneRoute.finishTick - currentTick)
              : 0;
            return (
              <div className="mt-2.5 space-y-1.5 text-[10.5px]">
                <div className="flex items-center gap-2">
                  <Battery className="h-3.5 w-3.5 text-slate-400" />
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-800">
                    <div
                      className={`h-full ${
                        pct > 40 ? 'bg-emerald-400' : pct > 20 ? 'bg-amber-400' : 'bg-rose-400'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <span className="font-mono text-slate-200">{Math.round(pct)}%</span>
                </div>
                <div className="grid grid-cols-2 gap-1 text-slate-400">
                  <span>
                    Payload: <strong className="text-slate-200">{focusedDrone.payload}kg</strong>
                  </span>
                  <span>
                    Peak Alt:{' '}
                    <strong className="text-slate-200">{focusedDrone.peakAltitude}m</strong>
                  </span>
                  <span>
                    Speed: <strong className="text-slate-200">{focusedDrone.speed} c/t</strong>
                  </span>
                  <span>
                    ETA: <strong className="text-teal-300">{eta} ticks</strong>
                  </span>
                </div>
                <div className="flex items-center gap-1 pt-0.5 text-[10px] text-slate-400">
                  <Layers className="h-3 w-3" />
                  <span>{focusedDrone.sensors.join(', ') || 'No sensors'}</span>
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {focusedTask && (
        <div className="absolute bottom-20 right-4 z-20 w-60 rounded-xl border border-white/15 bg-slate-950/85 p-3 text-xs text-slate-200 shadow-2xl backdrop-blur-md">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-semibold text-white">
              <Package className="h-3.5 w-3.5 text-amber-300" />
              <span>Task {focusedTask.tid}</span>
              <span className="rounded bg-white/10 px-1.5 py-0 font-mono text-[9.5px] text-slate-300">
                P{focusedTask.priority}
              </span>
            </div>
            <button
              onClick={() => onFocusChange(null)}
              className="rounded p-0.5 text-slate-400 hover:bg-white/10 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-1 text-[10.5px] text-slate-400">
            <span>
              Status: <strong className="text-slate-100">{focusedTaskStatus}</strong>
            </span>
            <span>
              Weight: <strong className="text-slate-200">{focusedTask.weight}kg</strong>
            </span>
            <span>
              Sensor: <strong className="text-slate-200">{focusedTask.requiredSensor}</strong>
            </span>
            <span className="flex items-center gap-0.5">
              <Crosshair className="h-3 w-3" /> ({focusedTask.destX},{focusedTask.destY})
            </span>
          </div>
          {focusedTaskViolation && (
            <p className="mt-1.5 rounded bg-rose-950/60 p-1.5 text-[10px] text-rose-200">
              {focusedTaskViolation.message}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
