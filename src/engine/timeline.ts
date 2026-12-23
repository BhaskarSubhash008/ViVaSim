import { Coord, Drone, DroneRoutePlan, GridCell, Task, TimelineFrame, WindSettings } from '../types';
import { HOVER_ENERGY_FACTOR } from './constants';
import { cellStepCost, PathCache } from './pathfinding';
import { windEnergyMultiplier } from './wind';

export interface RouteBuildInput {
  drone: Drone;
  taskIds: string[];
  startPos: Coord;
  initialBattery: number;
}

/**
 * Converts a drone's ordered `taskIds` into a discrete tick-by-tick `TimelineFrame[]`.
 * Uses an exact step accumulator (`distBudget += drone.speed`) so fractional/multi-cell
 * speeds advance cell-by-cell along the A* path without skipping any cell.
 */
export function buildDroneTimeline(
  grid: GridCell[][],
  gridVersion: number,
  cache: PathCache,
  input: RouteBuildInput,
  taskMap: Map<string, Task>,
  depot: Coord,
  wind?: WindSettings
): DroneRoutePlan {
  const { drone, taskIds, startPos, initialBattery } = input;
  const hoverDrain = HOVER_ENERGY_FACTOR * drone.consumptionRate;

  const timeline: TimelineFrame[] = [];
  const pathCells: Coord[] = [{ x: startPos.x, y: startPos.y }];

  let curPos: Coord = { x: startPos.x, y: startPos.y };
  let batteryRemaining = initialBattery;
  let totalDistance = 0;
  let totalEnergy = 0;
  let tick = 0;

  // Frame 0: initial position
  timeline.push({
    tick: 0,
    x: curPos.x,
    y: curPos.y,
    action: curPos.x === depot.x && curPos.y === depot.y && taskIds.length === 0 ? 'IDLE_DEPOT' : 'MOVE',
    batteryRemaining,
  });

  const walkLeg = (legCells: Coord[], activeTaskId?: string) => {
    if (legCells.length <= 1) return;

    // Record raw path cells (skip duplicate start)
    for (let i = 1; i < legCells.length; i++) {
      pathCells.push({ x: legCells[i].x, y: legCells[i].y });
    }

    let cellIdx = 0; // index into legCells representing current position
    let distBudget = 0;

    while (cellIdx < legCells.length - 1) {
      tick += 1;
      distBudget += drone.speed;

      const subSteps: Coord[] = [];
      while (distBudget >= 1 - 1e-9 && cellIdx < legCells.length - 1) {
        distBudget -= 1;
        const prev = legCells[cellIdx];
        const next = legCells[cellIdx + 1];
        const stepEnergy =
          cellStepCost(grid[prev.y][prev.x], grid[next.y][next.x]) *
          drone.consumptionRate *
          windEnergyMultiplier(prev, next, wind);
        batteryRemaining -= stepEnergy;
        totalEnergy += stepEnergy;
        totalDistance += 1;
        cellIdx += 1;
        curPos = { x: next.x, y: next.y };
        subSteps.push({ x: curPos.x, y: curPos.y });
      }

      timeline.push({
        tick,
        x: curPos.x,
        y: curPos.y,
        action: 'MOVE',
        taskId: activeTaskId,
        batteryRemaining,
        subSteps: subSteps.length > 0 ? subSteps : undefined,
      });
    }
  };

  for (const tid of taskIds) {
    const task = taskMap.get(tid);
    if (!task) continue;

    const leg = cache.findPath(
      grid,
      gridVersion,
      curPos,
      { x: task.destX, y: task.destY },
      drone.peakAltitude,
      drone.consumptionRate
    );
    if (!leg) continue;

    walkLeg(leg.cells, task.id);

    // Servicing frames at destination
    const serviceTicks = Math.max(1, Math.round(task.serviceTime));
    for (let s = 0; s < serviceTicks; s++) {
      tick += 1;
      batteryRemaining -= hoverDrain;
      totalEnergy += hoverDrain;
      timeline.push({
        tick,
        x: curPos.x,
        y: curPos.y,
        action: 'SERVICING',
        taskId: task.id,
        batteryRemaining,
      });
    }
  }

  // Return to depot if not already there
  if (curPos.x !== depot.x || curPos.y !== depot.y) {
    const back = cache.findPath(
      grid,
      gridVersion,
      curPos,
      depot,
      drone.peakAltitude,
      drone.consumptionRate
    );
    if (back) {
      walkLeg(back.cells, undefined);
    }
  }

  return {
    droneId: drone.id,
    taskIds: [...taskIds],
    startPos: { x: startPos.x, y: startPos.y },
    pathCells,
    timeline,
    distanceCells: totalDistance,
    energyUsed: totalEnergy,
    finishTick: tick,
  };
}

/**
 * Pads all routes up to `maxFinishTick`.
 * Only marks frames `IDLE_DEPOT` when the drone is actually at the depot;
 * otherwise marks them `STRANDED`.
 */
export function padTimelinesToMakespan(routes: DroneRoutePlan[], depot: Coord): number {
  let maxFinishTick = 0;
  for (const r of routes) {
    if (r.finishTick > maxFinishTick) maxFinishTick = r.finishTick;
  }

  for (const r of routes) {
    const last = r.timeline[r.timeline.length - 1];
    const lastBat = last ? last.batteryRemaining : 0;
    const lastX = last ? last.x : depot.x;
    const lastY = last ? last.y : depot.y;
    const atDepot = lastX === depot.x && lastY === depot.y;
    const padAction = atDepot ? 'IDLE_DEPOT' : 'STRANDED';
    for (let t = r.timeline.length; t <= maxFinishTick; t++) {
      r.timeline.push({
        tick: t,
        x: lastX,
        y: lastY,
        action: padAction,
        batteryRemaining: lastBat,
      });
    }
  }

  return maxFinishTick;
}
