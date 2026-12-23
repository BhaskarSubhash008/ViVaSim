export type SensorType = 'RGB' | 'Thermal' | 'LiDAR';
export type RequiredSensor = 'None' | SensorType;

export interface Coord {
  x: number;
  y: number;
}

export interface GridCell {
  x: number;
  y: number;
  regionId: string | null;
  altitude: number; // meters (>= 0); default 0
  isNoFlyZone: boolean; // true => strictly impassable
}

export interface Region {
  id: string;
  name: string; // RName (unique)
  color: string; // hex e.g. "#1e3a5f"
  altitude: number; // meters (>= 0)
  isNoFlyZone: boolean; // true only for locked preset NFZ
}

export interface Drone {
  id: string;
  name: string; // DName (unique)
  payload: number; // max carry weight in kg (> 0)
  maxBattery: number; // full energy units (> 0)
  battery: number; // current energy units (0..maxBattery)
  peakAltitude: number; // max flight altitude in meters (>= 0)
  consumptionRate: number; // energy units per flat grid cell (> 0)
  speed: number; // grid cells per tick (0.5, 1, 2, or 3)
  maxRange: number; // max total grid cells per sortie (> 0)
  sensors: SensorType[]; // installed sensors
  color: string; // hex for path & marker
}

export type TaskStatus = 'PENDING' | 'ASSIGNED' | 'IN_PROGRESS' | 'COMPLETED' | 'FAILED';

export interface Task {
  id: string;
  tid: string; // Task ID (unique, e.g. "T1")
  priority: 1 | 2 | 3 | 4 | 5; // 5 = Critical
  destX: number; // 0..49
  destY: number; // 0..49
  weight: number; // required payload in kg (>= 0)
  requiredSensor: RequiredSensor;
  serviceTime: number; // hover/drop ticks at destination (>= 1, default 2)
  manualDroneId: string | null; // null = Auto; drone.id = manual override
}

export type ViolationCode =
  | 'TASK_IN_NFZ'
  | 'ALTITUDE_EXCEEDED'
  | 'PAYLOAD_EXCEEDED'
  | 'SENSOR_MISMATCH'
  | 'UNREACHABLE'
  | 'RETURN_PATH_BLOCKED'
  | 'INSUFFICIENT_BATTERY'
  | 'RANGE_EXCEEDED'
  | 'BATTERY_CONFLICT_UNRESOLVED'
  | 'FLEET_CAPACITY_EXCEEDED';

export interface Violation {
  taskId: string;
  tid: string;
  droneId: string | null;
  code: ViolationCode;
  message: string; // concise plain-English 1-line summary
  details?: string; // optional per-drone breakdown
}

export interface EfficiencyWarning {
  taskId: string;
  tid: string;
  assignedDroneName: string;
  betterDroneName: string;
  reason: string; // explicit energy & tick deltas including trade-offs
}

export interface TimelineFrame {
  tick: number;
  x: number;
  y: number;
  action: 'MOVE' | 'SERVICING' | 'WAIT_CONFLICT' | 'IDLE_DEPOT' | 'STRANDED';
  taskId?: string;
  batteryRemaining: number;
  subSteps?: Coord[]; // intermediate cells traversed during this tick when speed > 1
}

export interface DroneRoutePlan {
  droneId: string;
  taskIds: string[]; // ordered task IDs assigned
  startPos: Coord;
  pathCells: Coord[]; // full raw path before conflict waits
  timeline: TimelineFrame[];
  distanceCells: number;
  energyUsed: number;
  finishTick: number;
}

export interface ConflictEntry {
  id: string;
  tick: number;
  x: number;
  y: number;
  type: 'CELL_OVERLAP' | 'SEPARATION_VIOLATION' | 'HEAD_ON_SWAP';
  droneA: string; // drone name
  droneB: string; // drone name
  resolution: string; // exact action taken
  resolved: boolean;
}

export interface ObjectiveWeights {
  wTime: number; // default 1.0, range 0..5, step 0.5
  wBattery: number; // default 1.0, range 0..5, step 0.5
  wPriority: number; // default 2.0, range 0..5, step 0.5
  wSafety: number; // default 1.0, range 0..5, step 0.5
}

export interface WindSettings {
  speed: number; // 0 to 20 m/s (default: 0)
  direction: number; // 0 to 359 degrees (0 = from North, 90 = East, 180 = South, 270 = West)
}

export interface PlanMetrics {
  makespan: number;
  tasksCompleted: number;
  totalTasks: number;
  coveragePct: number;
  priorityCapturedPct: number;
  totalBatteryUsed: number;
  totalDistance: number;
  constraintViolations: number;
  conflictsDetected: number;
  conflictsResolved: number;
  unresolvedConflicts: number;
  objectiveScore: number; // lower is better
  runtimeMs: number;
}

export interface PlanResult {
  label: 'Baseline (Greedy)' | 'Optimized (SA)' | 'Manual';
  routes: DroneRoutePlan[];
  unassignedTaskIds: string[];
  autoSkippedTaskIds?: string[]; // untouched Auto tasks in Manual mode (not hard violations)
  violations: Violation[];
  efficiencyWarnings: EfficiencyWarning[];
  conflicts: ConflictEntry[];
  metrics: PlanMetrics;
}

export interface LiveDroneSnapshot {
  droneId: string;
  pos: Coord;
  remainingBattery: number;
  remainingRange: number;
  completedTaskIds: string[];
}
