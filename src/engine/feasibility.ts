import { Coord, Drone, EfficiencyWarning, GridCell, Task, Violation, ViolationCode } from '../types';
import { HOVER_ENERGY_FACTOR } from './constants';
import { PathCache, PathResult } from './pathfinding';

export interface FeasibilityResult {
  feasible: boolean;
  code?: ViolationCode;
  message?: string;
  legTo?: PathResult;
  legBack?: PathResult;
  serviceEnergy?: number;
  addedEnergy?: number;
  addedDistance?: number;
}

/**
 * Checks all 9 hard feasibility rules in the exact specified order
 * for appending `task` after a drone's current `pos` with accumulated
 * `usedEnergy` and `usedDistance`.
 */
export function checkTaskFeasibility(
  grid: GridCell[][],
  gridVersion: number,
  cache: PathCache,
  drone: Drone,
  task: Task,
  pos: Coord,
  depot: Coord,
  usedEnergy: number,
  usedDistance: number,
  batteryLimit: number = drone.battery,
  rangeLimit: number = drone.maxRange
): FeasibilityResult {
  const destCell = grid[task.destY]?.[task.destX];

  // 1. TASK_IN_NFZ
  if (!destCell || destCell.isNoFlyZone) {
    return {
      feasible: false,
      code: 'TASK_IN_NFZ',
      message: `Task ${task.tid} destination (${task.destX}, ${task.destY}) is inside a No-Fly Zone.`,
    };
  }

  // 2. ALTITUDE_EXCEEDED
  if (destCell.altitude > drone.peakAltitude) {
    return {
      feasible: false,
      code: 'ALTITUDE_EXCEEDED',
      message: `Task ${task.tid} altitude ${destCell.altitude}m exceeds ${drone.name} peak altitude ${drone.peakAltitude}m.`,
    };
  }

  // 3. PAYLOAD_EXCEEDED
  if (task.weight > drone.payload) {
    return {
      feasible: false,
      code: 'PAYLOAD_EXCEEDED',
      message: `Task ${task.tid} weight ${task.weight}kg exceeds ${drone.name} payload ${drone.payload}kg.`,
    };
  }

  // 4. SENSOR_MISMATCH
  if (task.requiredSensor !== 'None' && !drone.sensors.includes(task.requiredSensor)) {
    return {
      feasible: false,
      code: 'SENSOR_MISMATCH',
      message: `Task ${task.tid} requires ${task.requiredSensor} sensor; ${drone.name} has [${drone.sensors.join(', ') || 'none'}].`,
    };
  }

  const taskDest: Coord = { x: task.destX, y: task.destY };

  // 5. UNREACHABLE
  const legTo = cache.findPath(
    grid,
    gridVersion,
    pos,
    taskDest,
    drone.peakAltitude,
    drone.consumptionRate
  );
  if (!legTo) {
    return {
      feasible: false,
      code: 'UNREACHABLE',
      message: `${drone.name} has no valid path from (${pos.x}, ${pos.y}) to ${task.tid} (${task.destX}, ${task.destY}).`,
    };
  }

  // 6. RETURN_PATH_BLOCKED
  const legBack = cache.findPath(
    grid,
    gridVersion,
    taskDest,
    depot,
    drone.peakAltitude,
    drone.consumptionRate
  );
  if (!legBack) {
    return {
      feasible: false,
      code: 'RETURN_PATH_BLOCKED',
      message: `${drone.name} cannot return to depot (${depot.x}, ${depot.y}) from ${task.tid}.`,
    };
  }

  // 7. serviceEnergy
  const serviceEnergy = task.serviceTime * HOVER_ENERGY_FACTOR * drone.consumptionRate;

  // 8. INSUFFICIENT_BATTERY
  if (usedEnergy + legTo.energyCost + serviceEnergy + legBack.energyCost > batteryLimit) {
    const needed = usedEnergy + legTo.energyCost + serviceEnergy + legBack.energyCost;
    return {
      feasible: false,
      code: 'INSUFFICIENT_BATTERY',
      message: `${drone.name} needs ${needed.toFixed(1)} energy for ${task.tid} + return (limit ${batteryLimit.toFixed(1)}).`,
    };
  }

  // 9. RANGE_EXCEEDED
  if (usedDistance + legTo.distanceCells + legBack.distanceCells > rangeLimit) {
    const neededDist = usedDistance + legTo.distanceCells + legBack.distanceCells;
    return {
      feasible: false,
      code: 'RANGE_EXCEEDED',
      message: `${drone.name} needs ${neededDist} cells for ${task.tid} + return (max range ${rangeLimit}).`,
    };
  }

  return {
    feasible: true,
    legTo,
    legBack,
    serviceEnergy,
    addedEnergy: legTo.energyCost + serviceEnergy,
    addedDistance: legTo.distanceCells,
  };
}

/**
 * Checks feasibility of an entire ordered route of tasks for a single drone
 * starting from `startPos` and returning to `depot`.
 */
export function evaluateDroneRoute(
  grid: GridCell[][],
  gridVersion: number,
  cache: PathCache,
  drone: Drone,
  taskSequence: Task[],
  startPos: Coord,
  depot: Coord,
  batteryLimit: number = drone.battery,
  rangeLimit: number = drone.maxRange
): {
  feasible: boolean;
  totalEnergy: number;
  totalDistance: number;
  violations: Violation[];
} {
  let pos = startPos;
  let usedEnergy = 0;
  let usedDistance = 0;
  const violations: Violation[] = [];

  for (const task of taskSequence) {
    const check = checkTaskFeasibility(
      grid,
      gridVersion,
      cache,
      drone,
      task,
      pos,
      depot,
      usedEnergy,
      usedDistance,
      batteryLimit,
      rangeLimit
    );
    if (!check.feasible) {
      violations.push({
        taskId: task.id,
        tid: task.tid,
        droneId: drone.id,
        code: check.code!,
        message: check.message!,
      });
      return {
        feasible: false,
        totalEnergy: Infinity,
        totalDistance: Infinity,
        violations,
      };
    }
    usedEnergy += check.addedEnergy!;
    usedDistance += check.addedDistance!;
    pos = { x: task.destX, y: task.destY };
  }

  const back = cache.findPath(
    grid,
    gridVersion,
    pos,
    depot,
    drone.peakAltitude,
    drone.consumptionRate
  );
  if (!back) {
    if (taskSequence.length > 0) {
      const last = taskSequence[taskSequence.length - 1];
      violations.push({
        taskId: last.id,
        tid: last.tid,
        droneId: drone.id,
        code: 'RETURN_PATH_BLOCKED',
        message: `${drone.name} cannot return to depot (${depot.x}, ${depot.y}).`,
      });
    }
    return {
      feasible: false,
      totalEnergy: Infinity,
      totalDistance: Infinity,
      violations,
    };
  }

  usedEnergy += back.energyCost;
  usedDistance += back.distanceCells;

  if (usedEnergy > batteryLimit) {
    const last = taskSequence[taskSequence.length - 1];
    violations.push({
      taskId: last?.id ?? '',
      tid: last?.tid ?? '-',
      droneId: drone.id,
      code: 'INSUFFICIENT_BATTERY',
      message: `${drone.name} route needs ${usedEnergy.toFixed(1)} energy (limit ${batteryLimit.toFixed(1)}).`,
    });
    return { feasible: false, totalEnergy: usedEnergy, totalDistance: usedDistance, violations };
  }

  if (usedDistance > rangeLimit) {
    const last = taskSequence[taskSequence.length - 1];
    violations.push({
      taskId: last?.id ?? '',
      tid: last?.tid ?? '-',
      droneId: drone.id,
      code: 'RANGE_EXCEEDED',
      message: `${drone.name} route distance ${usedDistance} exceeds max range ${rangeLimit}.`,
    });
    return { feasible: false, totalEnergy: usedEnergy, totalDistance: usedDistance, violations };
  }

  return {
    feasible: true,
    totalEnergy: usedEnergy,
    totalDistance: usedDistance,
    violations: [],
  };
}

export function capabilityScore(d: Drone): number {
  return d.payload + d.peakAltitude / 50 + d.sensors.length * 2 + d.consumptionRate * 3;
}

/**
 * Concrete Delta-Based Efficiency Warning:
 * Compares actual single-task energy cost and flight ticks (distanceCells / speed)
 * across all feasible drones from `depot`. Emits a warning only when another
 * feasible drone saves >= 15% energy OR >= 2 ticks.
 */
export function checkOverAllocation(
  grid: GridCell[][],
  gridVersion: number,
  cache: PathCache,
  assignedDrone: Drone,
  task: Task,
  allDrones: Drone[],
  depot: Coord
): EfficiencyWarning | null {
  const assignedCheck = checkTaskFeasibility(
    grid,
    gridVersion,
    cache,
    assignedDrone,
    task,
    depot,
    depot,
    0,
    0,
    assignedDrone.maxBattery,
    assignedDrone.maxRange
  );
  if (!assignedCheck.feasible) return null;

  const assignedEnergy =
    assignedCheck.legTo!.energyCost +
    assignedCheck.serviceEnergy! +
    assignedCheck.legBack!.energyCost;
  const assignedDist =
    assignedCheck.legTo!.distanceCells + assignedCheck.legBack!.distanceCells;
  const assignedTicks = assignedDist / Math.max(0.5, assignedDrone.speed);

  let bestOther: {
    drone: Drone;
    energyDelta: number;
    energyPct: number;
    tickDelta: number;
    score: number;
  } | null = null;

  for (const other of allDrones) {
    if (other.id === assignedDrone.id) continue;

    const otherCheck = checkTaskFeasibility(
      grid,
      gridVersion,
      cache,
      other,
      task,
      depot,
      depot,
      0,
      0,
      other.maxBattery,
      other.maxRange
    );
    if (!otherCheck.feasible) continue;

    const otherEnergy =
      otherCheck.legTo!.energyCost +
      otherCheck.serviceEnergy! +
      otherCheck.legBack!.energyCost;
    const otherDist =
      otherCheck.legTo!.distanceCells + otherCheck.legBack!.distanceCells;
    const otherTicks = otherDist / Math.max(0.5, other.speed);

    const energyDelta = assignedEnergy - otherEnergy;
    const energyPct = assignedEnergy > 0 ? (energyDelta / assignedEnergy) * 100 : 0;
    const tickDelta = assignedTicks - otherTicks;

    const savesEnergy = energyPct >= 15;
    const savesTime = tickDelta >= 2;
    if (!savesEnergy && !savesTime) continue;

    const score = (savesEnergy ? energyPct / 100 : 0) + (savesTime ? tickDelta / Math.max(1, assignedTicks) : 0);
    if (!bestOther || score > bestOther.score) {
      bestOther = { drone: other, energyDelta, energyPct, tickDelta, score };
    }
  }

  if (!bestOther) return null;

  const parts: string[] = [];
  if (bestOther.energyDelta > 0.05) {
    parts.push(`${bestOther.energyDelta.toFixed(1)} energy (-${bestOther.energyPct.toFixed(0)}%)`);
  }
  if (bestOther.tickDelta >= 1) {
    parts.push(`${Math.round(bestOther.tickDelta)} ticks`);
  } else if (bestOther.tickDelta > 0) {
    parts.push(`${bestOther.tickDelta.toFixed(1)} ticks`);
  }

  const savingsText = parts.length > 0 ? parts.join(' and ') : 'measurable cost';

  return {
    taskId: task.id,
    tid: task.tid,
    assignedDroneName: assignedDrone.name,
    betterDroneName: bestOther.drone.name,
    reason: `${bestOther.drone.name} saves ${savingsText} vs ${assignedDrone.name} on ${task.tid}.`,
  };
}
