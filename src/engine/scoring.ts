import { ObjectiveWeights } from '../types';
import { VIOLATION_PENALTY_M } from './constants';

export interface ScoreInputs {
  makespan: number;
  refMakespan: number;
  totalBatteryUsed: number;
  totalMaxBattery: number;
  missedPriority: number;
  totalPriority: number;
  estimatedConflicts: number;
  totalTasks: number;
  hardViolationCount: number;
  weights: ObjectiveWeights;
  idleDroneRatio?: number; // 0..1 (fraction of usable drones left idle)
  batteryImbalance?: number; // 0..1 (max - min battery usage fraction)
}

/**
 * Normalized multi-objective cost function (lower is better).
 */
export function computeObjectiveScore(input: ScoreInputs): number {
  const {
    makespan,
    refMakespan,
    totalBatteryUsed,
    totalMaxBattery,
    missedPriority,
    totalPriority,
    estimatedConflicts,
    totalTasks,
    hardViolationCount,
    weights,
    idleDroneRatio = 0,
    batteryImbalance = 0,
  } = input;

  return (
    weights.wTime * (makespan / Math.max(1, refMakespan)) +
    weights.wBattery * (totalBatteryUsed / Math.max(1, totalMaxBattery)) +
    weights.wPriority * (missedPriority / Math.max(1, totalPriority)) * 5 +
    weights.wSafety * (estimatedConflicts / Math.max(1, totalTasks)) +
    0.6 * idleDroneRatio +
    0.4 * batteryImbalance +
    VIOLATION_PENALTY_M * hardViolationCount
  );
}
