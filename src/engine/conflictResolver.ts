import {
  ConflictEntry,
  Coord,
  Drone,
  DroneRoutePlan,
  GridCell,
  Task,
  TimelineFrame,
  Violation,
} from '../types';
import {
  HOVER_ENERGY_FACTOR,
  MAX_CONFLICT_PASSES,
  MAX_CONSECUTIVE_WAITS,
} from './constants';
import { cellStepCost, PathCache } from './pathfinding';
import { padTimelinesToMakespan } from './timeline';

interface DetectedConflict {
  tick: number;
  xA: number;
  yA: number;
  xB: number;
  yB: number;
  type: 'CELL_OVERLAP' | 'SEPARATION_VIOLATION' | 'HEAD_ON_SWAP';
  routeIdxA: number;
  routeIdxB: number;
}

function getFrameAt(route: DroneRoutePlan, tick: number): TimelineFrame {
  if (tick < route.timeline.length) return route.timeline[tick];
  return route.timeline[route.timeline.length - 1];
}

function isAtDepot(frame: TimelineFrame, depot: Coord): boolean {
  return frame.action === 'IDLE_DEPOT' || (frame.x === depot.x && frame.y === depot.y);
}

function getVisitedCells(frame: TimelineFrame): Coord[] {
  if (frame.subSteps && frame.subSteps.length > 0) {
    return frame.subSteps;
  }
  return [{ x: frame.x, y: frame.y }];
}

function getFullStepPath(prev: TimelineFrame, cur: TimelineFrame): Coord[] {
  const visited = getVisitedCells(cur);
  return [{ x: prev.x, y: prev.y }, ...visited];
}

function countActualLegCells(timeline: TimelineFrame[], fromTick: number, toTick: number): number {
  let cells = 0;
  for (let t = Math.max(1, fromTick); t <= toTick && t < timeline.length; t++) {
    const cur = timeline[t];
    const prev = timeline[t - 1];
    if (cur.subSteps && cur.subSteps.length > 0) {
      cells += cur.subSteps.length;
    } else if (cur.action === 'MOVE' && (cur.x !== prev.x || cur.y !== prev.y)) {
      cells += Math.abs(cur.x - prev.x) + Math.abs(cur.y - prev.y);
    }
  }
  return cells;
}

function rebuildPathCellsFromTimeline(timeline: TimelineFrame[]): Coord[] {
  if (timeline.length === 0) return [];
  const cells: Coord[] = [{ x: timeline[0].x, y: timeline[0].y }];
  for (let t = 1; t < timeline.length; t++) {
    const f = timeline[t];
    if (f.subSteps && f.subSteps.length > 0) {
      for (const s of f.subSteps) {
        const last = cells[cells.length - 1];
        if (last.x !== s.x || last.y !== s.y) cells.push({ x: s.x, y: s.y });
      }
    } else {
      const last = cells[cells.length - 1];
      if (last.x !== f.x || last.y !== f.y) cells.push({ x: f.x, y: f.y });
    }
  }
  return cells;
}

function detectFirstConflict(
  routes: DroneRoutePlan[],
  depot: Coord,
  minSafetyDistance: number,
  skipDroneIds: Set<string>
): DetectedConflict | null {
  let maxTick = 0;
  for (const r of routes) {
    if (r.finishTick > maxTick) maxTick = r.finishTick;
  }

  for (let t = 1; t <= maxTick; t++) {
    for (let i = 0; i < routes.length; i++) {
      if (skipDroneIds.has(routes[i].droneId)) continue;
      const fA = getFrameAt(routes[i], t);
      if (isAtDepot(fA, depot)) continue;
      const prevA = getFrameAt(routes[i], t - 1);
      const pathA = getFullStepPath(prevA, fA);

      for (let j = i + 1; j < routes.length; j++) {
        if (skipDroneIds.has(routes[j].droneId)) continue;
        const fB = getFrameAt(routes[j], t);
        if (isAtDepot(fB, depot)) continue;
        const prevB = getFrameAt(routes[j], t - 1);
        const pathB = getFullStepPath(prevB, fB);

        const maxSteps = Math.max(pathA.length - 1, pathB.length - 1);

        // Pair intermediate sub-positions proportionally along the tick
        for (let s = 1; s <= maxSteps; s++) {
          const idxA = Math.min(pathA.length - 1, Math.round((s / maxSteps) * (pathA.length - 1)));
          const idxB = Math.min(pathB.length - 1, Math.round((s / maxSteps) * (pathB.length - 1)));
          const pIdxA = Math.max(0, idxA - 1);
          const pIdxB = Math.max(0, idxB - 1);

          const cA = pathA[idxA];
          const cB = pathB[idxB];
          const pcA = pathA[pIdxA];
          const pcB = pathB[pIdxB];

          // 1. CELL_OVERLAP
          if (cA.x === cB.x && cA.y === cB.y) {
            return {
              tick: t,
              xA: cA.x,
              yA: cA.y,
              xB: cB.x,
              yB: cB.y,
              type: 'CELL_OVERLAP',
              routeIdxA: i,
              routeIdxB: j,
            };
          }

          // 2. HEAD_ON_SWAP (also checked per sub-step)
          if (pcA.x === cB.x && pcA.y === cB.y && pcB.x === cA.x && pcB.y === cA.y) {
            return {
              tick: t,
              xA: cA.x,
              yA: cA.y,
              xB: cB.x,
              yB: cB.y,
              type: 'HEAD_ON_SWAP',
              routeIdxA: i,
              routeIdxB: j,
            };
          }

          // 3. SEPARATION_VIOLATION (<= enforces a true 1-cell clearance buffer when minSafetyDistance === 1.0)
          if (minSafetyDistance > 0 && Math.hypot(cA.x - cB.x, cA.y - cB.y) <= minSafetyDistance) {
            return {
              tick: t,
              xA: cA.x,
              yA: cA.y,
              xB: cB.x,
              yB: cB.y,
              type: 'SEPARATION_VIOLATION',
              routeIdxA: i,
              routeIdxB: j,
            };
          }
        }
      }
    }
  }

  return null;
}

function chooseYieldDrone(
  routeA: DroneRoutePlan,
  routeB: DroneRoutePlan,
  droneA: Drone,
  droneB: Drone,
  tick: number,
  taskMap: Map<string, Task>
): 'A' | 'B' {
  const fA = getFrameAt(routeA, tick);
  const fB = getFrameAt(routeB, tick);

  const prioA = fA.taskId ? (taskMap.get(fA.taskId)?.priority ?? 0) : 0;
  const prioB = fB.taskId ? (taskMap.get(fB.taskId)?.priority ?? 0) : 0;

  if (prioA !== prioB) return prioA > prioB ? 'B' : 'A';

  const pctA = fA.batteryRemaining / Math.max(1, droneA.maxBattery);
  const pctB = fB.batteryRemaining / Math.max(1, droneB.maxBattery);
  if (Math.abs(pctA - pctB) > 1e-6) return pctA < pctB ? 'B' : 'A';

  return droneA.name.localeCompare(droneB.name) <= 0 ? 'B' : 'A';
}

function countConsecutiveWaitsAt(route: DroneRoutePlan, beforeTick: number, x: number, y: number): number {
  let count = 0;
  for (let t = beforeTick - 1; t >= 0; t--) {
    const f = route.timeline[t];
    if (f && f.action === 'WAIT_CONFLICT' && f.x === x && f.y === y) {
      count += 1;
    } else {
      break;
    }
  }
  return count;
}

function findNextWaypoint(route: DroneRoutePlan, tick: number, taskMap: Map<string, Task>, depot: Coord): Coord {
  const cur = getFrameAt(route, tick);
  if (cur.taskId) {
    const task = taskMap.get(cur.taskId);
    if (task) return { x: task.destX, y: task.destY };
  }
  for (let t = tick; t < route.timeline.length; t++) {
    const f = route.timeline[t];
    if (f.taskId) {
      const task = taskMap.get(f.taskId);
      if (task) return { x: task.destX, y: task.destY };
    }
  }
  return depot;
}

function tryDetourLeg(
  grid: GridCell[][],
  gridVersion: number,
  cache: PathCache,
  route: DroneRoutePlan,
  drone: Drone,
  tick: number,
  blockedCell: Coord,
  taskMap: Map<string, Task>,
  depot: Coord
): { extraCells: number } | null {
  const prevFrame = getFrameAt(route, tick - 1);
  const start: Coord = { x: prevFrame.x, y: prevFrame.y };
  const goal = findNextWaypoint(route, tick, taskMap, depot);

  if (goal.x === blockedCell.x && goal.y === blockedCell.y) return null;

  const detour = cache.findPath(
    grid,
    gridVersion,
    start,
    goal,
    drone.peakAltitude,
    drone.consumptionRate,
    blockedCell
  );
  if (!detour || detour.cells.length <= 1) return null;

  let arriveIdx = -1;
  for (let t = tick; t < route.timeline.length; t++) {
    if (route.timeline[t].x === goal.x && route.timeline[t].y === goal.y) {
      arriveIdx = t;
      break;
    }
  }
  if (arriveIdx === -1) return null;

  // Measure actual old leg distance in cells (never oldLegTicks * speed)
  const oldLegCells = countActualLegCells(route.timeline, tick, arriveIdx);
  const extraDist = detour.distanceCells - oldLegCells;
  if (route.distanceCells + Math.max(0, extraDist) > drone.maxRange) return null;

  const oldLegEnergy = prevFrame.batteryRemaining - route.timeline[arriveIdx].batteryRemaining;
  const energyDelta = detour.energyCost - oldLegEnergy;
  const finalRemaining = route.timeline[route.timeline.length - 1].batteryRemaining - energyDelta;
  if (finalRemaining < 0) return null;

  const newFrames: TimelineFrame[] = [];
  let bat = prevFrame.batteryRemaining;
  let cellIdx = 0;
  let distBudget = 0;
  let curPos = { x: start.x, y: start.y };
  let detourTick = tick;
  const activeTaskId = getFrameAt(route, tick).taskId;

  while (cellIdx < detour.cells.length - 1) {
    distBudget += drone.speed;
    const subSteps: Coord[] = [];
    while (distBudget >= 1 - 1e-9 && cellIdx < detour.cells.length - 1) {
      distBudget -= 1;
      const p = detour.cells[cellIdx];
      const n = detour.cells[cellIdx + 1];
      const cost = cellStepCost(grid[p.y][p.x], grid[n.y][n.x]) * drone.consumptionRate;
      bat -= cost;
      cellIdx += 1;
      curPos = { x: n.x, y: n.y };
      subSteps.push({ x: curPos.x, y: curPos.y });
    }
    newFrames.push({
      tick: detourTick,
      x: curPos.x,
      y: curPos.y,
      action: 'MOVE',
      taskId: activeTaskId,
      batteryRemaining: bat,
      subSteps: subSteps.length > 0 ? subSteps : undefined,
    });
    detourTick += 1;
  }

  const tail = route.timeline.slice(arriveIdx + 1);
  for (let i = 0; i < tail.length; i++) {
    tail[i] = {
      ...tail[i],
      tick: detourTick + i,
      batteryRemaining: tail[i].batteryRemaining - energyDelta,
    };
  }

  route.timeline = [...route.timeline.slice(0, tick), ...newFrames, ...tail];
  route.pathCells = rebuildPathCellsFromTimeline(route.timeline);
  route.energyUsed += energyDelta;
  route.distanceCells = Math.max(0, route.distanceCells + extraDist);
  route.finishTick = route.timeline.length - 1;
  for (let t = route.timeline.length - 1; t >= 0; t--) {
    if (route.timeline[t].action !== 'IDLE_DEPOT' && route.timeline[t].action !== 'STRANDED') {
      route.finishTick = t;
      break;
    }
  }

  return { extraCells: extraDist };
}

function padTimelineUpTo(route: DroneRoutePlan, targetTickExclusive: number, depot: Coord): void {
  if (route.timeline.length === 0) return;
  const last = route.timeline[route.timeline.length - 1];
  const atDepot = last.x === depot.x && last.y === depot.y;
  const padAction = atDepot ? 'IDLE_DEPOT' : 'STRANDED';
  while (route.timeline.length < targetTickExclusive) {
    route.timeline.push({
      tick: route.timeline.length,
      x: last.x,
      y: last.y,
      action: padAction,
      batteryRemaining: last.batteryRemaining,
    });
  }
}

export interface ConflictResolutionResult {
  conflicts: ConflictEntry[];
  violations: Violation[];
  makespan: number;
}

export function resolveConflicts(
  routes: DroneRoutePlan[],
  droneMap: Map<string, Drone>,
  taskMap: Map<string, Task>,
  grid: GridCell[][],
  gridVersion: number,
  cache: PathCache,
  depot: Coord,
  minSafetyDistance: number
): ConflictResolutionResult {
  for (const r of routes) {
    while (
      r.timeline.length > 1 &&
      (r.timeline[r.timeline.length - 1].action === 'IDLE_DEPOT' ||
        r.timeline[r.timeline.length - 1].action === 'STRANDED')
    ) {
      r.timeline.pop();
    }
    r.finishTick = r.timeline.length - 1;
  }

  const conflicts: ConflictEntry[] = [];
  const violations: Violation[] = [];
  const failedDroneIds = new Set<string>();
  let conflictCounter = 1;

  for (let pass = 0; pass < MAX_CONFLICT_PASSES; pass++) {
    const c = detectFirstConflict(routes, depot, minSafetyDistance, failedDroneIds);
    if (!c) break;

    const rA = routes[c.routeIdxA];
    const rB = routes[c.routeIdxB];
    const dA = droneMap.get(rA.droneId)!;
    const dB = droneMap.get(rB.droneId)!;

    const yieldSide = chooseYieldDrone(rA, rB, dA, dB, c.tick, taskMap);
    const yieldRoute = yieldSide === 'A' ? rA : rB;
    const yieldDrone = yieldSide === 'A' ? dA : dB;

    // For SEPARATION_VIOLATION detours, block the OTHER drone's contested cell
    const conflictX = yieldSide === 'A' ? c.xB : c.xA;
    const conflictY = yieldSide === 'A' ? c.yB : c.yA;

    const prevFrame = getFrameAt(yieldRoute, c.tick - 1);
    const waits = countConsecutiveWaitsAt(yieldRoute, c.tick, prevFrame.x, prevFrame.y);

    let resolved = false;
    let resolutionText = '';

    // Step 2: Detour fallback after MAX_CONSECUTIVE_WAITS
    if (waits >= MAX_CONSECUTIVE_WAITS) {
      const detour = tryDetourLeg(
        grid,
        gridVersion,
        cache,
        yieldRoute,
        yieldDrone,
        c.tick,
        { x: conflictX, y: conflictY },
        taskMap,
        depot
      );
      if (detour) {
        resolved = true;
        const deltaLabel =
          detour.extraCells > 0
            ? `+${detour.extraCells} cell${detour.extraCells === 1 ? '' : 's'}`
            : detour.extraCells === 0
            ? '+0 cells'
            : `${detour.extraCells} cells`;
        resolutionText = `${yieldDrone.name} rerouted around (${conflictX},${conflictY}) via detour (${deltaLabel})`;
      } else if (waits >= MAX_CONSECUTIVE_WAITS * 2) {
        // Cap waits after repeated failed detours so we don't spin for 100 passes
        resolutionText = `${yieldDrone.name} could not detour after ${waits} waits at (${prevFrame.x},${prevFrame.y})`;
        failedDroneIds.add(yieldDrone.id);
        conflicts.push({
          id: `conflict-${conflictCounter++}`,
          tick: c.tick,
          x: conflictX,
          y: conflictY,
          type: c.type,
          droneA: dA.name,
          droneB: dB.name,
          resolution: resolutionText,
          resolved: false,
        });
        continue;
      }
    }

    // Step 1: Delay Hold (0 energy if waiting on ground at depot)
    if (!resolved) {
      const waitingAtDepot = prevFrame.x === depot.x && prevFrame.y === depot.y;
      const hoverDrain = waitingAtDepot ? 0 : HOVER_ENERGY_FACTOR * yieldDrone.consumptionRate;
      const lastBat = yieldRoute.timeline[yieldRoute.timeline.length - 1].batteryRemaining;

      if (lastBat - hoverDrain >= 0) {
        padTimelineUpTo(yieldRoute, c.tick, depot);

        const waitFrame: TimelineFrame = {
          tick: c.tick,
          x: prevFrame.x,
          y: prevFrame.y,
          action: 'WAIT_CONFLICT',
          taskId: getFrameAt(yieldRoute, c.tick).taskId,
          batteryRemaining: prevFrame.batteryRemaining - hoverDrain,
        };

        const before = yieldRoute.timeline.slice(0, c.tick);
        const after = yieldRoute.timeline.slice(c.tick).map((f) => ({
          ...f,
          tick: f.tick + 1,
          batteryRemaining: f.batteryRemaining - hoverDrain,
        }));

        yieldRoute.timeline = [...before, waitFrame, ...after];
        yieldRoute.energyUsed += hoverDrain;
        yieldRoute.finishTick = Math.max(yieldRoute.finishTick + 1, yieldRoute.timeline.length - 1);

        resolved = true;
        resolutionText = waitingAtDepot
          ? `${yieldDrone.name} delayed departure 1 tick at depot (${prevFrame.x},${prevFrame.y}) [0 drain]`
          : `${yieldDrone.name} held 1 tick at (${prevFrame.x},${prevFrame.y}) [WAIT_CONFLICT]`;
      } else {
        resolved = false;
        resolutionText = `${yieldDrone.name} ran out of battery holding/rerouting`;
        const activeTaskId = getFrameAt(yieldRoute, c.tick).taskId ?? '';
        const activeTask = activeTaskId ? taskMap.get(activeTaskId) : undefined;
        violations.push({
          taskId: activeTaskId,
          tid: activeTask?.tid ?? '-',
          droneId: yieldDrone.id,
          code: 'BATTERY_CONFLICT_UNRESOLVED',
          message: `${yieldDrone.name} ran out of battery waiting or rerouting near ${activeTask?.tid ?? 'its route'}.`,
          details: `Conflict ${c.type} at tick ${c.tick} (${conflictX}, ${conflictY}) involving ${dA.name} and ${dB.name}. Remaining battery: ${lastBat.toFixed(1)}, needed ${hoverDrain.toFixed(1)}.`,
        });

        failedDroneIds.add(yieldDrone.id);
        conflicts.push({
          id: `conflict-${conflictCounter++}`,
          tick: c.tick,
          x: conflictX,
          y: conflictY,
          type: c.type,
          droneA: dA.name,
          droneB: dB.name,
          resolution: resolutionText,
          resolved: false,
        });
        continue;
      }
    }

    conflicts.push({
      id: `conflict-${conflictCounter++}`,
      tick: c.tick,
      x: conflictX,
      y: conflictY,
      type: c.type,
      droneA: dA.name,
      droneB: dB.name,
      resolution: resolutionText,
      resolved,
    });
  }

  const leftover = detectFirstConflict(routes, depot, minSafetyDistance, failedDroneIds);
  if (leftover) {
    const rA = routes[leftover.routeIdxA];
    const rB = routes[leftover.routeIdxB];
    const dA = droneMap.get(rA.droneId)!;
    const dB = droneMap.get(rB.droneId)!;
    conflicts.push({
      id: `conflict-${conflictCounter++}`,
      tick: leftover.tick,
      x: leftover.xA,
      y: leftover.yA,
      type: leftover.type,
      droneA: dA.name,
      droneB: dB.name,
      resolution: `Reached MAX_CONFLICT_PASSES (${MAX_CONFLICT_PASSES})`,
      resolved: false,
    });
  }

  const makespan = padTimelinesToMakespan(routes, depot);
  return { conflicts, violations, makespan };
}
