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
  x: number;
  y: number;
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

function detectFirstConflict(
  routes: DroneRoutePlan[],
  depot: Coord,
  minSafetyDistance: number
): DetectedConflict | null {
  let maxTick = 0;
  for (const r of routes) {
    if (r.finishTick > maxTick) maxTick = r.finishTick;
  }

  for (let t = 1; t <= maxTick; t++) {
    for (let i = 0; i < routes.length; i++) {
      const fA = getFrameAt(routes[i], t);
      if (isAtDepot(fA, depot)) continue;
      const prevA = getFrameAt(routes[i], t - 1);
      const stepsA = getVisitedCells(fA);

      for (let j = i + 1; j < routes.length; j++) {
        const fB = getFrameAt(routes[j], t);
        if (isAtDepot(fB, depot)) continue;
        const prevB = getFrameAt(routes[j], t - 1);
        const stepsB = getVisitedCells(fB);

        // 1. CELL_OVERLAP (endpoint and intermediate subSteps)
        if (fA.x === fB.x && fA.y === fB.y) {
          return { tick: t, x: fA.x, y: fA.y, type: 'CELL_OVERLAP', routeIdxA: i, routeIdxB: j };
        }
        if (stepsA.length > 1 || stepsB.length > 1) {
          for (const sa of stepsA) {
            for (const sb of stepsB) {
              if (sa.x === sb.x && sa.y === sb.y) {
                return { tick: t, x: sa.x, y: sa.y, type: 'CELL_OVERLAP', routeIdxA: i, routeIdxB: j };
              }
            }
          }
        }

        // 2. HEAD_ON_SWAP
        if (prevA.x === fB.x && prevA.y === fB.y && prevB.x === fA.x && prevB.y === fA.y) {
          return { tick: t, x: fA.x, y: fA.y, type: 'HEAD_ON_SWAP', routeIdxA: i, routeIdxB: j };
        }

        // 3. SEPARATION_VIOLATION
        if (minSafetyDistance > 0 && Math.hypot(fA.x - fB.x, fA.y - fB.y) < minSafetyDistance) {
          return {
            tick: t,
            x: fA.x,
            y: fA.y,
            type: 'SEPARATION_VIOLATION',
            routeIdxA: i,
            routeIdxB: j,
          };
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

  // Higher active task priority proceeds
  if (prioA !== prioB) return prioA > prioB ? 'B' : 'A';

  // Tie-break 1: lower remaining battery % proceeds (safety first)
  const pctA = fA.batteryRemaining / Math.max(1, droneA.maxBattery);
  const pctB = fB.batteryRemaining / Math.max(1, droneB.maxBattery);
  if (Math.abs(pctA - pctB) > 1e-6) return pctA < pctB ? 'B' : 'A';

  // Tie-break 2: alphabetical drone.name proceeds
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
  // Scan ahead for next taskId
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

  // Don't block the goal itself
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

  // Find index in timeline where the drone arrives at `goal`
  let arriveIdx = -1;
  for (let t = tick; t < route.timeline.length; t++) {
    if (route.timeline[t].x === goal.x && route.timeline[t].y === goal.y) {
      arriveIdx = t;
      break;
    }
  }
  if (arriveIdx === -1) return null;

  const oldLegTicks = arriveIdx - tick + 1;
  const oldLegEnergy = prevFrame.batteryRemaining - route.timeline[arriveIdx].batteryRemaining;

  // Build new frames for detour leg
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

  const extraDist = detour.distanceCells - (oldLegTicks * drone.speed);
  if (route.distanceCells + Math.max(0, extraDist) > drone.maxRange) return null;

  const energyDelta = detour.energyCost - oldLegEnergy;
  const finalRemaining = route.timeline[route.timeline.length - 1].batteryRemaining - energyDelta;
  if (finalRemaining < 0) return null;

  // Splice detour frames and shift tail
  const tail = route.timeline.slice(arriveIdx + 1);
  for (let i = 0; i < tail.length; i++) {
    tail[i] = {
      ...tail[i],
      tick: detourTick + i,
      batteryRemaining: tail[i].batteryRemaining - energyDelta,
    };
  }

  route.timeline = [...route.timeline.slice(0, tick), ...newFrames, ...tail];
  route.energyUsed += energyDelta;
  route.distanceCells += Math.max(0, Math.round(extraDist));
  route.finishTick = route.timeline.length - 1;
  // Recompute finishTick cleanly ignoring IDLE_DEPOT
  for (let t = route.timeline.length - 1; t >= 0; t--) {
    if (route.timeline[t].action !== 'IDLE_DEPOT') {
      route.finishTick = t;
      break;
    }
  }

  return { extraCells: Math.max(1, Math.round(detour.distanceCells - oldLegTicks)) };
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
  // Trim trailing IDLE_DEPOT before resolving
  for (const r of routes) {
    while (r.timeline.length > 1 && r.timeline[r.timeline.length - 1].action === 'IDLE_DEPOT') {
      r.timeline.pop();
    }
    r.finishTick = r.timeline.length - 1;
  }

  const conflicts: ConflictEntry[] = [];
  const violations: Violation[] = [];
  let conflictCounter = 1;

  for (let pass = 0; pass < MAX_CONFLICT_PASSES; pass++) {
    const c = detectFirstConflict(routes, depot, minSafetyDistance);
    if (!c) break;

    const rA = routes[c.routeIdxA];
    const rB = routes[c.routeIdxB];
    const dA = droneMap.get(rA.droneId)!;
    const dB = droneMap.get(rB.droneId)!;

    const yieldSide = chooseYieldDrone(rA, rB, dA, dB, c.tick, taskMap);
    const yieldRoute = yieldSide === 'A' ? rA : rB;
    const yieldDrone = yieldSide === 'A' ? dA : dB;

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
        { x: c.x, y: c.y },
        taskMap,
        depot
      );
      if (detour) {
        resolved = true;
        resolutionText = `${yieldDrone.name} rerouted around (${c.x},${c.y}) via detour (+${detour.extraCells} cells)`;
      }
    }

    // Step 1: Delay Hold
    if (!resolved) {
      const hoverDrain = HOVER_ENERGY_FACTOR * yieldDrone.consumptionRate;
      const lastBat = yieldRoute.timeline[yieldRoute.timeline.length - 1].batteryRemaining;

      if (lastBat - hoverDrain >= 0) {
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
        yieldRoute.finishTick += 1;

        resolved = true;
        resolutionText = `${yieldDrone.name} held 1 tick at (${prevFrame.x},${prevFrame.y}) [WAIT_CONFLICT]`;
      } else {
        resolved = false;
        resolutionText = `${yieldDrone.name} insufficient battery to hold/detour`;
        const activeTaskId = getFrameAt(yieldRoute, c.tick).taskId ?? '';
        const activeTask = activeTaskId ? taskMap.get(activeTaskId) : undefined;
        violations.push({
          taskId: activeTaskId,
          tid: activeTask?.tid ?? '-',
          droneId: yieldDrone.id,
          code: 'BATTERY_CONFLICT_UNRESOLVED',
          message: `${yieldDrone.name} ran out of battery resolving ${c.type} at tick ${c.tick} (${c.x}, ${c.y}).`,
        });

        conflicts.push({
          id: `conflict-${conflictCounter++}`,
          tick: c.tick,
          x: c.x,
          y: c.y,
          type: c.type,
          droneA: dA.name,
          droneB: dB.name,
          resolution: resolutionText,
          resolved: false,
        });
        break;
      }
    }

    conflicts.push({
      id: `conflict-${conflictCounter++}`,
      tick: c.tick,
      x: c.x,
      y: c.y,
      type: c.type,
      droneA: dA.name,
      droneB: dB.name,
      resolution: resolutionText,
      resolved,
    });
  }

  // If a conflict still exists after MAX_CONFLICT_PASSES, log it honestly
  const leftover = detectFirstConflict(routes, depot, minSafetyDistance);
  if (leftover && conflicts.every((e) => e.resolved)) {
    const rA = routes[leftover.routeIdxA];
    const rB = routes[leftover.routeIdxB];
    const dA = droneMap.get(rA.droneId)!;
    const dB = droneMap.get(rB.droneId)!;
    conflicts.push({
      id: `conflict-${conflictCounter++}`,
      tick: leftover.tick,
      x: leftover.x,
      y: leftover.y,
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
