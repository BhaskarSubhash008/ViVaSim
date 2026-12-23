export const GRID_WIDTH = 50;
export const GRID_HEIGHT = 50;

export const CLIMB_ENERGY_ALPHA = 0.5;
export const HOVER_ENERGY_FACTOR = 0.25;

export const MAX_CONSECUTIVE_WAITS = 5;
export const MAX_CONFLICT_PASSES = 100;

export const SA_MAX_ITERATIONS = 600;
export const SA_TIME_BUDGET_MS = 250;
export const SA_T_INITIAL = 1.5;
export const SA_ALPHA = 0.99;
export const SA_T_MIN = 0.005;
export const PRNG_SEED = 42;

export const VIOLATION_PENALTY_M = 1000;
export const DEFAULT_MIN_SAFETY_DISTANCE = 1.0;

export const DEFAULT_WEIGHTS = {
  wTime: 1.0,
  wBattery: 1.0,
  wPriority: 2.0,
  wSafety: 1.0,
};

export type OptimizationPresetId = 'balanced' | 'fastest' | 'max_safety';

export const OPTIMIZATION_PRESETS: Record<
  OptimizationPresetId,
  {
    label: string;
    description: string;
    weights: typeof DEFAULT_WEIGHTS;
  }
> = {
  balanced: {
    label: 'Balanced',
    description: 'Balanced speed, battery, priority coverage, and safety.',
    weights: { wTime: 1.0, wBattery: 1.0, wPriority: 2.0, wSafety: 1.0 },
  },
  fastest: {
    label: 'Fastest',
    description: 'Prioritizes shorter makespan while honoring hard safety rules.',
    weights: { wTime: 4.0, wBattery: 0.5, wPriority: 2.0, wSafety: 0.5 },
  },
  max_safety: {
    label: 'Max Safety',
    description: 'Prioritizes battery margin, low conflict risk, and separation.',
    weights: { wTime: 0.5, wBattery: 3.0, wPriority: 2.0, wSafety: 4.0 },
  },
};

export const NFZ_REGION_ID = 'region-nfz-locked';
