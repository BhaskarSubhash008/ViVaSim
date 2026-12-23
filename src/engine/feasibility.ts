import { Coord, Drone, EfficiencyWarning, GridCell, Task, Violation, ViolationCode, WindSettings } from '../types';
import { HOVER_ENERGY_FACTOR } from './constants';
import { cellStepCost, PathCache, PathResult } from './pathfinding';
import { windEnergyMultiplier } from './wind';

function adjustPathEnergyForWind(
  grid: GridCell[][],
  path: PathResult,
  consumptionRate: number,
  wind?: WindSettings
): PathResult {
  if (!wind || wind.speed <= 0 || path.cells.length <= 1) return path;
  let energyCost = 0;
  for (let i = 0; i < path.cells.length - 1; i++) {
    const u = path.cells[i];
    const v = path.cells[i + 1];
    energyCost += cellStepCost(grid[u.y][u.x], grid[v.y][v.x]) * consumptionRate * windEnergyMultiplier(u, v, wind);
  }
  return { ...path, energyCost: Number.isFinite(energyCost) ? energyCost : path.energyCost };
}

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
  rangeLimit: number = drone.maxRange,
  minDroneAltitude: number = 0,
  wind?: WindSettings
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

  // 2. ALTITUDE_EXCEEDED (also enforces minimum drone flight floor when configured)
  if (minDroneAltitude > 0 && drone.peakAltitude < minDroneAltitude) {
    return {
      feasible: false,
      code: 'ALTITUDE_EXCEEDED',
      message: `${drone.name} peak altitude (${drone.peakAltitude}m) is below the minimum flight floor (${minDroneAltitude}m AGL).`,
    };
  }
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
  const rawLegTo = cache.findPath(
    grid,
    gridVersion,
    pos,
    taskDest,
    drone.peakAltitude,
    drone.consumptionRate
  );
  if (!rawLegTo) {
    return {
      feasible: false,
      code: 'UNREACHABLE',
      message: `${drone.name} has no valid path from (${pos.x}, ${pos.y}) to ${task.tid} (${task.destX}, ${task.destY}).`,
    };
  }
  const legTo = adjustPathEnergyForWind(grid, rawLegTo, drone.consumptionRate, wind);

  // 6. RETURN_PATH_BLOCKED
  const rawLegBack = cache.findPath(
    grid,
    gridVersion,
    taskDest,
    depot,
    drone.peakAltitude,
    drone.consumptionRate
  );
  if (!rawLegBack) {
    return {
      feasible: false,
      code: 'RETURN_PATH_BLOCKED',
      message: `${drone.name} cannot return to depot (${depot.x}, ${depot.y}) from ${task.tid}.`,
    };
  }
  const legBack = adjustPathEnergyForWind(grid, rawLegBack, drone.consumptionRate, wind);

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
  rangeLimit: number = drone.maxRange,
  minDroneAltitude: number = 0,
  wind?: WindSettings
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
      rangeLimit,
      minDroneAltitude,
      wind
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

  const rawBack = cache.findPath(
    grid,
    gridVersion,
    pos,
    depot,
    drone.peakAltitude,
    drone.consumptionRate
  );
  if (!rawBack) {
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

  const back = adjustPathEnergyForWind(grid, rawBack, drone.consumptionRate, wind);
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

export interface DroneStateConstraint {
  startPos: Coord;
  batteryLimit: number;
  rangeLimit: number;
}

/**
 * Concrete Delta-Based Efficiency Warning:
 * Compares actual single-task energy cost and per-leg flight ticks
 * using each drone's REAL remaining battery, remaining range, and startPos.
 * Emits a warning only when another feasible drone saves >= 15% energy OR >= 2 ticks,
 * and always reveals negative trade-offs explicitly.
 */
export function checkOverAllocation(
  grid: GridCell[][],
  gridVersion: number,
  cache: PathCache,
  assignedDrone: Drone,
  task: Task,
  allDrones: Drone[],
  depot: Coord,
  constraints?: Map<string, DroneStateConstraint>
): EfficiencyWarning | null {
  const assignedConstraint = constraints?.get(assignedDrone.id) ?? {
    startPos: depot,
    batteryLimit: assignedDrone.battery,
    rangeLimit: assignedDrone.maxRange,
  };

  const assignedCheck = checkTaskFeasibility(
    grid,
    gridVersion,
    cache,
    assignedDrone,
    task,
    assignedConstraint.startPos,
    depot,
    0,
    0,
    assignedConstraint.batteryLimit,
    assignedConstraint.rangeLimit
  );
  if (!assignedCheck.feasible) return null;

  const assignedEnergy =
    assignedCheck.legTo!.energyCost +
    assignedCheck.serviceEnergy! +
    assignedCheck.legBack!.energyCost;
  const assignedTicks =
    Math.ceil(assignedCheck.legTo!.distanceCells / Math.max(0.5, assignedDrone.speed)) +
    Math.ceil(assignedCheck.legBack!.distanceCells / Math.max(0.5, assignedDrone.speed));

  let bestOther: {
    drone: Drone;
    energyDelta: number;
    energyPct: number;
    tickDelta: number;
    score: number;
  } | null = null;

  for (const other of allDrones) {
    if (other.id === assignedDrone.id) continue;

    const otherConstraint = constraints?.get(other.id) ?? {
      startPos: depot,
      batteryLimit: other.battery,
      rangeLimit: other.maxRange,
    };
    if (otherConstraint.batteryLimit <= 0 || otherConstraint.rangeLimit <= 0) continue;

    const otherCheck = checkTaskFeasibility(
      grid,
      gridVersion,
      cache,
      other,
      task,
      otherConstraint.startPos,
      depot,
      0,
      0,
      otherConstraint.batteryLimit,
      otherConstraint.rangeLimit
    );
    if (!otherCheck.feasible) continue;

    const otherEnergy =
      otherCheck.legTo!.energyCost +
      otherCheck.serviceEnergy! +
      otherCheck.legBack!.energyCost;
    const otherTicks =
      Math.ceil(otherCheck.legTo!.distanceCells / Math.max(0.5, other.speed)) +
      Math.ceil(otherCheck.legBack!.distanceCells / Math.max(0.5, other.speed));

    const energyDelta = assignedEnergy - otherEnergy; // positive = saves energy
    const energyPct = assignedEnergy > 0 ? (energyDelta / assignedEnergy) * 100 : 0;
    const tickDelta = assignedTicks - otherTicks; // positive = saves ticks

    const savesEnergy = energyPct >= 15;
    const savesTime = tickDelta >= 2;
    if (!savesEnergy && !savesTime) continue;

    const score =
      (savesEnergy ? energyPct / 100 : 0) +
      (savesTime ? tickDelta / Math.max(1, assignedTicks) : 0);
    if (!bestOther || score > bestOther.score) {
      bestOther = { drone: other, energyDelta, energyPct, tickDelta, score };
    }
  }

  if (!bestOther) return null;

  const { energyDelta, energyPct, tickDelta } = bestOther;
  let reason: string;
  if (energyDelta > 0.05 && tickDelta > 0) {
    reason = `Saves ${energyDelta.toFixed(1)} battery (${energyPct.toFixed(0)}%) and ${tickDelta} tick${tickDelta === 1 ? '' : 's'}.`;
  } else if (energyDelta > 0.05 && tickDelta < 0) {
    const extra = Math.abs(tickDelta);
    reason = `Saves ${energyDelta.toFixed(1)} battery (${energyPct.toFixed(0)}%), but takes ${extra} tick${extra === 1 ? '' : 's'} longer.`;
  } else if (energyDelta > 0.05) {
    reason = `Saves ${energyDelta.toFixed(1)} battery (${energyPct.toFixed(0)}%) with the same flight time.`;
  } else if (tickDelta > 0 && energyDelta < -0.05) {
    reason = `Saves ${tickDelta} tick${tickDelta === 1 ? '' : 's'}, but uses ${Math.abs(energyDelta).toFixed(1)} more battery.`;
  } else {
    reason = `Saves ${tickDelta} tick${tickDelta === 1 ? '' : 's'} with similar battery use.`;
  }

  return {
    taskId: task.id,
    tid: task.tid,
    assignedDroneName: assignedDrone.name,
    betterDroneName: bestOther.drone.name,
    reason,
  };
}
