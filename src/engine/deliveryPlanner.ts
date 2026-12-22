import {
  ConflictEntry,
  Coord,
  Drone,
  DroneRoutePlan,
  EfficiencyWarning,
  GridCell,
  LiveDroneSnapshot,
  ObjectiveWeights,
  PlanResult,
  Task,
  Violation,
} from '../types';
import {
  PRNG_SEED,
  SA_ALPHA,
  SA_MAX_ITERATIONS,
  SA_T_INITIAL,
  SA_T_MIN,
  SA_TIME_BUDGET_MS,
} from './constants';
import { resolveConflicts } from './conflictResolver';
import { checkOverAllocation, checkTaskFeasibility, evaluateDroneRoute } from './feasibility';
import { PathCache } from './pathfinding';
import { mulberry32 } from './prng';
import { computeObjectiveScore } from './scoring';
import { buildDroneTimeline } from './timeline';

export interface PlannerContext {
  grid: GridCell[][];
  gridVersion: number;
  cache: PathCache;
  drones: Drone[];
  tasks: Task[];
  depot: Coord;
  weights: ObjectiveWeights;
  minSafetyDistance: number;
  snapshots?: LiveDroneSnapshot[]; // if provided, live re-plan mode
}

interface DroneConstraint {
  startPos: Coord;
  batteryLimit: number;
  rangeLimit: number;
}

type Assignment = Map<string, string[]>; // droneId -> ordered taskIds[]

function getDroneConstraints(drones: Drone[], depot: Coord, snapshots?: LiveDroneSnapshot[]): Map<string, DroneConstraint> {
  const map = new Map<string, DroneConstraint>();
  const snapMap = snapshots ? new Map(snapshots.map((s) => [s.droneId, s])) : null;

  for (const d of drones) {
    const snap = snapMap?.get(d.id);
    if (snap) {
      map.set(d.id, {
        startPos: { x: snap.pos.x, y: snap.pos.y },
        batteryLimit: snap.remainingBattery,
        rangeLimit: snap.remainingRange,
      });
    } else {
      map.set(d.id, {
        startPos: { x: depot.x, y: depot.y },
        batteryLimit: d.battery,
        rangeLimit: d.maxRange,
      });
    }
  }
  return map;
}

function cloneAssignment(a: Assignment): Assignment {
  const copy: Assignment = new Map();
  for (const [k, v] of a.entries()) {
    copy.set(k, [...v]);
  }
  return copy;
}

function computePrimaryViolation(
  ctx: PlannerContext,
  task: Task,
  constraints: Map<string, DroneConstraint>
): Violation {
  const destCell = ctx.grid[task.destY]?.[task.destX];
  if (!destCell || destCell.isNoFlyZone) {
    return {
      taskId: task.id,
      tid: task.tid,
      droneId: null,
      code: 'TASK_IN_NFZ',
      message: `${task.tid} unassigned — destination (${task.destX}, ${task.destY}) is inside a No-Fly Zone.`,
    };
  }

  const reasons: string[] = [];
  let primaryCode: Violation['code'] = 'INSUFFICIENT_BATTERY';
  let firstFailedDroneId: string | null = null;

  for (const d of ctx.drones) {
    const c = constraints.get(d.id)!;
    const res = checkTaskFeasibility(
      ctx.grid,
      ctx.gridVersion,
      ctx.cache,
      d,
      task,
      c.startPos,
      ctx.depot,
      0,
      0,
      c.batteryLimit,
      c.rangeLimit
    );
    if (!res.feasible) {
      if (!firstFailedDroneId) {
        firstFailedDroneId = d.id;
        primaryCode = res.code!;
      }
      let shortDetail = '';
      switch (res.code) {
        case 'ALTITUDE_EXCEEDED':
          shortDetail = `${destCell.altitude}m > ${d.peakAltitude}m`;
          break;
        case 'PAYLOAD_EXCEEDED':
          shortDetail = `${task.weight}kg > ${d.payload}kg`;
          break;
        case 'SENSOR_MISMATCH':
          shortDetail = `needs ${task.requiredSensor}`;
          break;
        case 'UNREACHABLE':
          shortDetail = `no path from (${c.startPos.x},${c.startPos.y})`;
          break;
        case 'RETURN_PATH_BLOCKED':
          shortDetail = `no return to depot`;
          break;
        case 'INSUFFICIENT_BATTERY': {
          const legTo = ctx.cache.findPath(
            ctx.grid,
            ctx.gridVersion,
            c.startPos,
            { x: task.destX, y: task.destY },
            d.peakAltitude,
            d.consumptionRate
          );
          const legBack = ctx.cache.findPath(
            ctx.grid,
            ctx.gridVersion,
            { x: task.destX, y: task.destY },
            ctx.depot,
            d.peakAltitude,
            d.consumptionRate
          );
          const needed = legTo && legBack ? legTo.energyCost + legBack.energyCost + task.serviceTime * 0.25 * d.consumptionRate : NaN;
          shortDetail = Number.isFinite(needed)
            ? `need ${needed.toFixed(0)}, have ${c.batteryLimit.toFixed(0)}`
            : `limit ${c.batteryLimit.toFixed(0)}`;
          break;
        }
        case 'RANGE_EXCEEDED':
          shortDetail = `max range ${c.rangeLimit}`;
          break;
        default:
          shortDetail = res.code ?? 'INFEASIBLE';
      }
      reasons.push(`${d.name}: ${res.code} (${shortDetail})`);
    } else {
      reasons.push(`${d.name}: feasible individually but full with other tasks`);
    }
  }

  return {
    taskId: task.id,
    tid: task.tid,
    droneId: firstFailedDroneId,
    code: primaryCode,
    message:
      reasons.length > 0
        ? `${task.tid} unassigned — ${reasons.join('; ')}`
        : `${task.tid} unassigned — no drones available.`,
  };
}

function buildPlanResult(
  label: PlanResult['label'],
  assignment: Assignment,
  ctx: PlannerContext,
  constraints: Map<string, DroneConstraint>,
  refMakespan: number,
  extraViolations: Violation[],
  t0: number
): PlanResult {
  const droneMap = new Map(ctx.drones.map((d) => [d.id, d]));
  const taskMap = new Map(ctx.tasks.map((t) => [t.id, t]));

  const routes: DroneRoutePlan[] = ctx.drones.map((drone) => {
    const c = constraints.get(drone.id)!;
    const taskIds = assignment.get(drone.id) ?? [];
    return buildDroneTimeline(
      ctx.grid,
      ctx.gridVersion,
      ctx.cache,
      {
        drone,
        taskIds,
        startPos: c.startPos,
        initialBattery: c.batteryLimit,
      },
      taskMap,
      ctx.depot
    );
  });

  const conflictRes = resolveConflicts(
    routes,
    droneMap,
    taskMap,
    ctx.grid,
    ctx.gridVersion,
    ctx.cache,
    ctx.depot,
    ctx.minSafetyDistance
  );

  const assignedSet = new Set<string>();
  const efficiencyWarnings: EfficiencyWarning[] = [];

  for (const r of routes) {
    const drone = droneMap.get(r.droneId)!;
    for (const tid of r.taskIds) {
      assignedSet.add(tid);
      const task = taskMap.get(tid);
      if (task) {
        const warn = checkOverAllocation(
          ctx.grid,
          ctx.gridVersion,
          ctx.cache,
          drone,
          task,
          ctx.drones,
          ctx.depot
        );
        if (warn) efficiencyWarnings.push(warn);
      }
    }
  }

  const unassignedTaskIds: string[] = [];
  const violations: Violation[] = [...extraViolations, ...conflictRes.violations];

  // Live re-plan edge case: check if any airborne drone with 0 tasks cannot return to depot
  if (ctx.snapshots && ctx.snapshots.length > 0) {
    for (const r of routes) {
      const c = constraints.get(r.droneId)!;
      if (r.taskIds.length === 0 && (c.startPos.x !== ctx.depot.x || c.startPos.y !== ctx.depot.y)) {
        const drone = droneMap.get(r.droneId)!;
        const back = ctx.cache.findPath(
          ctx.grid,
          ctx.gridVersion,
          c.startPos,
          ctx.depot,
          drone.peakAltitude,
          drone.consumptionRate
        );
        if (!back) {
          violations.push({
            taskId: '',
            tid: '-',
            droneId: drone.id,
            code: 'RETURN_PATH_BLOCKED',
            message: `${drone.name} at (${c.startPos.x},${c.startPos.y}) has no valid return path to depot (${ctx.depot.x},${ctx.depot.y}).`,
          });
        } else if (back.energyCost > c.batteryLimit) {
          violations.push({
            taskId: '',
            tid: '-',
            droneId: drone.id,
            code: 'INSUFFICIENT_BATTERY',
            message: `${drone.name} at (${c.startPos.x},${c.startPos.y}) needs ${back.energyCost.toFixed(1)} energy to return (have ${c.batteryLimit.toFixed(1)}).`,
          });
        }
      }
    }
  }

  for (const t of ctx.tasks) {
    if (!assignedSet.has(t.id)) {
      unassignedTaskIds.push(t.id);
      if (!violations.some((v) => v.taskId === t.id)) {
        violations.push(computePrimaryViolation(ctx, t, constraints));
      }
    }
  }

  const totalTasks = ctx.tasks.length;
  const tasksCompleted = assignedSet.size;
  const coveragePct = totalTasks > 0 ? (tasksCompleted / totalTasks) * 100 : 100;

  let totalPriority = 0;
  let capturedPriority = 0;
  for (const t of ctx.tasks) {
    totalPriority += t.priority;
    if (assignedSet.has(t.id)) capturedPriority += t.priority;
  }
  const missedPriority = totalPriority - capturedPriority;
  const priorityCapturedPct = totalPriority > 0 ? (capturedPriority / totalPriority) * 100 : 100;

  const totalBatteryUsed = routes.reduce((acc, r) => acc + r.energyUsed, 0);
  const totalDistance = routes.reduce((acc, r) => acc + r.distanceCells, 0);
  const totalMaxBattery = ctx.drones.reduce((acc, d) => acc + d.maxBattery, 0);

  // Fleet utilization & battery balance metrics
  const activeDrones = routes.filter((r) => r.taskIds.length > 0).length;
  const idealActive = Math.min(ctx.drones.length, ctx.tasks.length);
  const idleDroneRatio = idealActive > 0 ? (idealActive - activeDrones) / idealActive : 0;
  const batPcts = routes.map((r) => {
    const d = droneMap.get(r.droneId);
    return r.energyUsed / Math.max(1, d?.maxBattery ?? 1);
  });
  const batteryImbalance = batPcts.length > 0 ? Math.max(...batPcts) - Math.min(...batPcts) : 0;

  const conflictsDetected = conflictRes.conflicts.length;
  const conflictsResolved = conflictRes.conflicts.filter((c) => c.resolved).length;
  const unresolvedConflicts = conflictRes.conflicts.filter((c) => !c.resolved).length;

  const objectiveScore = computeObjectiveScore({
    makespan: conflictRes.makespan,
    refMakespan,
    totalBatteryUsed,
    totalMaxBattery,
    missedPriority,
    totalPriority,
    estimatedConflicts: unresolvedConflicts > 0 ? unresolvedConflicts * 2 + conflictsDetected : conflictsDetected,
    totalTasks,
    hardViolationCount: violations.length,
    weights: ctx.weights,
    idleDroneRatio,
    batteryImbalance,
  });

  const runtimeMs = performance.now() - t0;

  return {
    label,
    routes,
    unassignedTaskIds,
    violations,
    efficiencyWarnings,
    conflicts: conflictRes.conflicts,
    metrics: {
      makespan: conflictRes.makespan,
      tasksCompleted,
      totalTasks,
      coveragePct,
      priorityCapturedPct,
      totalBatteryUsed,
      totalDistance,
      constraintViolations: violations.length,
      conflictsDetected,
      conflictsResolved,
      unresolvedConflicts,
      objectiveScore,
      runtimeMs,
    },
  };
}

/**
 * Computes raw greedy assignment (sorted by TID ascending, ignores priority).
 */
function buildGreedyAssignment(ctx: PlannerContext, constraints: Map<string, DroneConstraint>): Assignment {
  const assignment: Assignment = new Map(ctx.drones.map((d) => [d.id, []]));
  const sortedTasks = [...ctx.tasks].sort((a, b) => a.tid.localeCompare(b.tid, undefined, { numeric: true }));
  const remaining = new Set(sortedTasks.map((t) => t.id));
  const taskMap = new Map(ctx.tasks.map((t) => [t.id, t]));

  const droneState = new Map(
    ctx.drones.map((d) => {
      const c = constraints.get(d.id)!;
      return [
        d.id,
        {
          pos: { x: c.startPos.x, y: c.startPos.y },
          usedEnergy: 0,
          usedDistance: 0,
        },
      ];
    })
  );

  while (remaining.size > 0) {
    let best: {
      droneId: string;
      taskId: string;
      taskTid: string;
      dist: number;
      addedEnergy: number;
      addedDist: number;
    } | null = null;

    for (const d of ctx.drones) {
      const st = droneState.get(d.id)!;
      const c = constraints.get(d.id)!;

      for (const task of sortedTasks) {
        if (!remaining.has(task.id)) continue;
        const check = checkTaskFeasibility(
          ctx.grid,
          ctx.gridVersion,
          ctx.cache,
          d,
          task,
          st.pos,
          ctx.depot,
          st.usedEnergy,
          st.usedDistance,
          c.batteryLimit,
          c.rangeLimit
        );
        if (!check.feasible) continue;

        const dist = check.legTo!.distanceCells;
        if (
          !best ||
          dist < best.dist ||
          (dist === best.dist &&
            task.tid.localeCompare(best.taskTid, undefined, { numeric: true }) < 0)
        ) {
          best = {
            droneId: d.id,
            taskId: task.id,
            taskTid: task.tid,
            dist,
            addedEnergy: check.addedEnergy!,
            addedDist: check.addedDistance!,
          };
        }
      }
    }

    if (!best) break;

    const assignedTask = taskMap.get(best.taskId)!;
    assignment.get(best.droneId)!.push(best.taskId);
    const st = droneState.get(best.droneId)!;
    st.pos = { x: assignedTask.destX, y: assignedTask.destY };
    st.usedEnergy += best.addedEnergy;
    st.usedDistance += best.addedDist;
    remaining.delete(best.taskId);
  }

  return assignment;
}

/**
 * Estimates pre-resolution makespan for an assignment (used as refMakespan & fast SA evaluation).
 */
function evaluateAssignmentFast(
  assignment: Assignment,
  ctx: PlannerContext,
  constraints: Map<string, DroneConstraint>,
  refMakespan: number
): { cost: number; hardViolations: number; makespan: number } {
  const taskMap = new Map(ctx.tasks.map((t) => [t.id, t]));
  const totalMaxBattery = ctx.drones.reduce((acc, d) => acc + d.maxBattery, 0);

  let totalEnergy = 0;
  let maxFinishTick = 0;
  let hardViolations = 0;
  const assignedSet = new Set<string>();
  const droneTaskCounts: number[] = [];
  const droneBatteryUsages: number[] = [];

  for (const d of ctx.drones) {
    const c = constraints.get(d.id)!;
    const taskIds = assignment.get(d.id) ?? [];
    const seq = taskIds.map((id) => taskMap.get(id)!).filter(Boolean);
    droneTaskCounts.push(seq.length);

    const evalRes = evaluateDroneRoute(
      ctx.grid,
      ctx.gridVersion,
      ctx.cache,
      d,
      seq,
      c.startPos,
      ctx.depot,
      c.batteryLimit,
      c.rangeLimit
    );

    if (!evalRes.feasible) {
      hardViolations += Math.max(1, evalRes.violations.length);
      totalEnergy += c.batteryLimit;
      droneBatteryUsages.push(c.batteryLimit);
    } else {
      totalEnergy += evalRes.totalEnergy;
      droneBatteryUsages.push(evalRes.totalEnergy);
      let finish = Math.ceil(evalRes.totalDistance / Math.max(0.5, d.speed));
      for (const t of seq) {
        assignedSet.add(t.id);
        finish += t.serviceTime;
      }
      if (finish > maxFinishTick) maxFinishTick = finish;
    }
  }

  let totalPriority = 0;
  let missedPriority = 0;
  for (const t of ctx.tasks) {
    totalPriority += t.priority;
    if (!assignedSet.has(t.id)) missedPriority += t.priority;
  }

  const activeDrones = droneTaskCounts.filter((c) => c > 0).length;
  const idealActive = Math.min(ctx.drones.length, ctx.tasks.length);
  const idleDroneRatio = idealActive > 0 ? (idealActive - activeDrones) / idealActive : 0;
  const batPcts = droneBatteryUsages.map((used, i) => used / Math.max(1, ctx.drones[i].maxBattery));
  const batteryImbalance = batPcts.length > 0 ? Math.max(...batPcts) - Math.min(...batPcts) : 0;

  const effectiveRef = refMakespan > 0 ? refMakespan : Math.max(1, maxFinishTick);
  const cost = computeObjectiveScore({
    makespan: maxFinishTick,
    refMakespan: effectiveRef,
    totalBatteryUsed: totalEnergy,
    totalMaxBattery,
    missedPriority,
    totalPriority,
    estimatedConflicts: 0,
    totalTasks: ctx.tasks.length,
    hardViolationCount: hardViolations,
    weights: ctx.weights,
    idleDroneRatio,
    batteryImbalance,
  });

  return { cost, hardViolations, makespan: maxFinishTick };
}

/**
 * Priority-descending best-feasible-insertion seed for Simulated Annealing.
 */
function buildPrioritySeedAssignment(
  ctx: PlannerContext,
  constraints: Map<string, DroneConstraint>,
  refMakespan: number
): Assignment {
  const assignment: Assignment = new Map(ctx.drones.map((d) => [d.id, []]));
  const sortedTasks = [...ctx.tasks].sort(
    (a, b) => b.priority - a.priority || a.tid.localeCompare(b.tid, undefined, { numeric: true })
  );

  for (const task of sortedTasks) {
    let bestCost = Infinity;
    let bestDroneId: string | null = null;
    let bestPos = 0;

    for (const d of ctx.drones) {
      const list = assignment.get(d.id)!;
      for (let pos = 0; pos <= list.length; pos++) {
        list.splice(pos, 0, task.id);
        const res = evaluateAssignmentFast(assignment, ctx, constraints, refMakespan);
        list.splice(pos, 1);

        if (res.hardViolations === 0 && res.cost < bestCost) {
          bestCost = res.cost;
          bestDroneId = d.id;
          bestPos = pos;
        }
      }
    }

    if (bestDroneId) {
      assignment.get(bestDroneId)!.splice(bestPos, 0, task.id);
    }
  }

  return assignment;
}

export function runGreedyBaseline(ctx: PlannerContext): { result: PlanResult; refMakespan: number } {
  const t0 = performance.now();
  const constraints = getDroneConstraints(ctx.drones, ctx.depot, ctx.snapshots);
  const assignment = buildGreedyAssignment(ctx, constraints);
  const fastEval = evaluateAssignmentFast(assignment, ctx, constraints, 1);
  const refMakespan = Math.max(1, Math.round(fastEval.makespan));
  const result = buildPlanResult('Baseline (Greedy)', assignment, ctx, constraints, refMakespan, [], t0);
  return { result, refMakespan };
}

export function runSimulatedAnnealing(ctx: PlannerContext, refMakespan: number): PlanResult {
  const t0 = performance.now();
  const rng = mulberry32(PRNG_SEED);
  const constraints = getDroneConstraints(ctx.drones, ctx.depot, ctx.snapshots);
  const droneIds = ctx.drones.map((d) => d.id);
  const allTaskIds = ctx.tasks.map((t) => t.id);
  const taskMap = new Map(ctx.tasks.map((t) => [t.id, t]));

  // Seed initialState by comparing priority-insertion vs greedy baseline
  const prioSeed = buildPrioritySeedAssignment(ctx, constraints, refMakespan);
  const greedySeed = buildGreedyAssignment(ctx, constraints);

  const prioEval = evaluateAssignmentFast(prioSeed, ctx, constraints, refMakespan);
  const greedyEval = evaluateAssignmentFast(greedySeed, ctx, constraints, refMakespan);

  let current = prioEval.cost <= greedyEval.cost ? prioSeed : greedySeed;
  let currentEval = prioEval.cost <= greedyEval.cost ? prioEval : greedyEval;

  let best = cloneAssignment(current);
  let bestEval = { ...currentEval };

  let T = SA_T_INITIAL;

  for (let iter = 0; iter < SA_MAX_ITERATIONS && T > SA_T_MIN; iter++) {
    if (performance.now() - t0 >= SA_TIME_BUDGET_MS) break;
    if (droneIds.length === 0 || allTaskIds.length === 0) break;

    const candidate = cloneAssignment(current);
    const r = rng();

    // Helper: get currently unassigned tasks
    const getUnassigned = (a: Assignment): string[] => {
      const assigned = new Set<string>();
      for (const list of a.values()) {
        for (const id of list) assigned.add(id);
      }
      return allTaskIds.filter((id) => !assigned.has(id));
    };

    if (r < 0.25) {
      // REORDER_2OPT
      const dId = droneIds[Math.floor(rng() * droneIds.length)];
      const route = candidate.get(dId)!;
      if (route.length >= 2) {
        let i = Math.floor(rng() * route.length);
        let j = Math.floor(rng() * route.length);
        if (i > j) {
          const tmp = i;
          i = j;
          j = tmp;
        }
        while (i < j) {
          const tmp = route[i];
          route[i] = route[j];
          route[j] = tmp;
          i++;
          j--;
        }
      }
    } else if (r < 0.5) {
      // RELOCATE
      const srcId = droneIds[Math.floor(rng() * droneIds.length)];
      const src = candidate.get(srcId)!;
      if (src.length > 0) {
        const idx = Math.floor(rng() * src.length);
        const [taskId] = src.splice(idx, 1);
        const dstId = droneIds[Math.floor(rng() * droneIds.length)];
        const dst = candidate.get(dstId)!;
        const pos = Math.floor(rng() * (dst.length + 1));
        dst.splice(pos, 0, taskId);
      }
    } else if (r < 0.75) {
      // SWAP_INTER
      if (droneIds.length >= 2) {
        const aId = droneIds[Math.floor(rng() * droneIds.length)];
        let bId = droneIds[Math.floor(rng() * droneIds.length)];
        if (bId === aId) bId = droneIds[(droneIds.indexOf(aId) + 1) % droneIds.length];
        const listA = candidate.get(aId)!;
        const listB = candidate.get(bId)!;
        if (listA.length > 0 && listB.length > 0) {
          const iA = Math.floor(rng() * listA.length);
          const iB = Math.floor(rng() * listB.length);
          const tmp = listA[iA];
          listA[iA] = listB[iB];
          listB[iB] = tmp;
        } else if (listA.length > 0) {
          const unassigned = getUnassigned(candidate);
          if (unassigned.length > 0 && rng() < 0.5) {
            const iA = Math.floor(rng() * listA.length);
            listA[iA] = unassigned[Math.floor(rng() * unassigned.length)];
          } else {
            const iA = Math.floor(rng() * listA.length);
            const [moved] = listA.splice(iA, 1);
            listB.push(moved);
          }
        }
      }
    } else if (r < 0.9) {
      // SWAP_INTRA
      const dId = droneIds[Math.floor(rng() * droneIds.length)];
      const route = candidate.get(dId)!;
      if (route.length >= 2) {
        const i = Math.floor(rng() * route.length);
        const j = Math.floor(rng() * route.length);
        const tmp = route[i];
        route[i] = route[j];
        route[j] = tmp;
      }
    } else {
      // INSERT_UNASSIGNED
      const unassigned = getUnassigned(candidate).sort(
        (a, b) => (taskMap.get(b)?.priority ?? 0) - (taskMap.get(a)?.priority ?? 0)
      );
      if (unassigned.length > 0) {
        const taskId = unassigned[0];
        let bestSlotCost = Infinity;
        let bestD: string | null = null;
        let bestPos = 0;

        for (const dId of droneIds) {
          const route = candidate.get(dId)!;
          for (let pos = 0; pos <= route.length; pos++) {
            route.splice(pos, 0, taskId);
            const ev = evaluateAssignmentFast(candidate, ctx, constraints, refMakespan);
            route.splice(pos, 1);
            if (ev.hardViolations === 0 && ev.cost < bestSlotCost) {
              bestSlotCost = ev.cost;
              bestD = dId;
              bestPos = pos;
            }
          }
        }
        if (bestD) {
          candidate.get(bestD)!.splice(bestPos, 0, taskId);
        }
      }
    }

    const candEval = evaluateAssignmentFast(candidate, ctx, constraints, refMakespan);
    const delta = candEval.cost - currentEval.cost;

    if (delta <= 0 || rng() < Math.exp(-delta / T)) {
      current = candidate;
      currentEval = candEval;
    }

    if (
      (candEval.hardViolations === 0 && bestEval.hardViolations > 0) ||
      (candEval.hardViolations < bestEval.hardViolations) ||
      (candEval.hardViolations === bestEval.hardViolations && candEval.cost < bestEval.cost)
    ) {
      best = cloneAssignment(candidate);
      bestEval = { ...candEval };
    }

    T *= SA_ALPHA;
  }

  const optResult = buildPlanResult('Optimized (SA)', best, ctx, constraints, refMakespan, [], t0);
  const greedyResult = buildPlanResult('Optimized (SA)', greedySeed, ctx, constraints, refMakespan, [], t0);
  const chosen =
    optResult.metrics.objectiveScore <= greedyResult.metrics.objectiveScore
      ? optResult
      : greedyResult;
  return {
    ...chosen,
    metrics: {
      ...chosen.metrics,
      runtimeMs: performance.now() - t0,
    },
  };
}

/**
 * Evaluates user's explicit manual drone assignments directly.
 */
export function runManualPlan(ctx: PlannerContext, refMakespan: number): PlanResult {
  const t0 = performance.now();
  const constraints = getDroneConstraints(ctx.drones, ctx.depot, ctx.snapshots);
  const assignment: Assignment = new Map(ctx.drones.map((d) => [d.id, []]));
  const droneMap = new Map(ctx.drones.map((d) => [d.id, d]));
  const extraViolations: Violation[] = [];

  const droneState = new Map(
    ctx.drones.map((d) => {
      const c = constraints.get(d.id)!;
      return [
        d.id,
        {
          pos: { x: c.startPos.x, y: c.startPos.y },
          usedEnergy: 0,
          usedDistance: 0,
        },
      ];
    })
  );

  for (const task of ctx.tasks) {
    if (!task.manualDroneId) continue;
    const drone = droneMap.get(task.manualDroneId);
    if (!drone) continue;

    const c = constraints.get(drone.id)!;
    const st = droneState.get(drone.id)!;

    const check = checkTaskFeasibility(
      ctx.grid,
      ctx.gridVersion,
      ctx.cache,
      drone,
      task,
      st.pos,
      ctx.depot,
      st.usedEnergy,
      st.usedDistance,
      c.batteryLimit,
      c.rangeLimit
    );

    if (check.feasible) {
      assignment.get(drone.id)!.push(task.id);
      st.pos = { x: task.destX, y: task.destY };
      st.usedEnergy += check.addedEnergy!;
      st.usedDistance += check.addedDistance!;
    } else {
      extraViolations.push({
        taskId: task.id,
        tid: task.tid,
        droneId: drone.id,
        code: check.code!,
        message: check.message!,
      });
    }
  }

  return buildPlanResult('Manual', assignment, ctx, constraints, refMakespan, extraViolations, t0);
}

// Re-export type guard helper for UI convenience
export type { ConflictEntry };
