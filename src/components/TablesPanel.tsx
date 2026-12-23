import { useState } from 'react';
import {
  BatteryCharging,
  ChevronDown,
  ChevronRight,
  Crosshair,
  Edit3,
  Layers,
  Lock,
  Package,
  Plane,
  Plus,
  Trash2,
  X,
  Check,
} from 'lucide-react';
import { Drone, Region, RequiredSensor, SensorType, Task, TaskStatus } from '../types';
import { GRID_HEIGHT, GRID_WIDTH } from '../engine/constants';

const ALL_SENSORS: SensorType[] = ['RGB', 'Thermal', 'LiDAR'];
const DRONE_COLORS = ['#38bdf8', '#34d399', '#a78bfa', '#fbbf24', '#fb7185', '#2dd4bf', '#f97316'];

export type LeftDrawerTab = 'drones' | 'tasks' | 'regions';

interface TablesPanelProps {
  drones: Drone[];
  tasks: Task[];
  regions: Region[];
  selectedRegionId: string;
  pickingTaskId: string | null;
  taskStatuses: Map<string, TaskStatus>;
  activeTab?: LeftDrawerTab;
  onTabChange?: (tab: LeftDrawerTab) => void;
  onClose?: () => void;
  onAddDrone: (drone: Drone) => void;
  onUpdateDrone: (drone: Drone) => void;
  onDeleteDrone: (droneId: string) => void;
  onDrainDroneBattery: (droneId: string) => void;
  onAddTask: (task: Task) => void;
  onUpdateTask: (task: Task) => void;
  onDeleteTask: (taskId: string) => void;
  onPickTaskDest: (taskId: string | null) => void;
  onAddRegion: (region: Region) => void;
  onUpdateRegion: (region: Region) => void;
  onDeleteRegion: (regionId: string) => void;
  onSelectRegion: (regionId: string) => void;
}

const STATUS_BADGE: Record<TaskStatus, string> = {
  PENDING: 'bg-slate-700/80 text-slate-300',
  ASSIGNED: 'bg-sky-900/70 text-sky-300 border border-sky-700/50',
  IN_PROGRESS: 'bg-amber-900/70 text-amber-300 border border-amber-700/50',
  COMPLETED: 'bg-emerald-900/70 text-emerald-300 border border-emerald-700/50',
  FAILED: 'bg-rose-900/70 text-rose-300 border border-rose-700/50',
};

function nextTaskTid(tasks: Task[]): string {
  let maxNum = 0;
  for (const t of tasks) {
    const match = t.tid.match(/(\d+)$/);
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  return `T${maxNum + 1}`;
}

export function TablesPanel({
  drones,
  tasks,
  regions,
  selectedRegionId,
  pickingTaskId,
  taskStatuses,
  activeTab,
  onTabChange,
  onClose,
  onAddDrone,
  onUpdateDrone,
  onDeleteDrone,
  onDrainDroneBattery,
  onAddTask,
  onUpdateTask,
  onDeleteTask,
  onPickTaskDest,
  onAddRegion,
  onUpdateRegion,
  onDeleteRegion,
  onSelectRegion,
}: TablesPanelProps) {
  const [openDrones, setOpenDrones] = useState(true);
  const [openTasks, setOpenTasks] = useState(true);
  const [openRegions, setOpenRegions] = useState(true);

  // Add/Edit Drone state
  const [showAddDrone, setShowAddDrone] = useState(false);
  const [editingDroneId, setEditingDroneId] = useState<string | null>(null);
  const [droneForm, setDroneForm] = useState<{
    name: string;
    payload: number;
    maxBattery: number;
    battery: number;
    peakAltitude: number;
    consumptionRate: number;
    speed: number;
    maxRange: number;
    sensors: SensorType[];
    color: string;
  }>({
    name: '',
    payload: 3,
    maxBattery: 220,
    battery: 220,
    peakAltitude: 100,
    consumptionRate: 1.1,
    speed: 1,
    maxRange: 180,
    sensors: ['RGB'],
    color: DRONE_COLORS[3],
  });
  const [droneError, setDroneError] = useState('');

  // Add/Edit Task state
  const [showAddTask, setShowAddTask] = useState(false);
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [taskForm, setTaskForm] = useState<{
    tid: string;
    priority: 1 | 2 | 3 | 4 | 5;
    destX: number;
    destY: number;
    weight: number;
    requiredSensor: RequiredSensor;
    serviceTime: number;
  }>({
    tid: '',
    priority: 3,
    destX: 10,
    destY: 10,
    weight: 1,
    requiredSensor: 'None',
    serviceTime: 2,
  });
  const [taskError, setTaskError] = useState('');

  // Add Region state
  const [showAddRegion, setShowAddRegion] = useState(false);
  const [regionForm, setRegionForm] = useState({
    name: '',
    altitude: 50,
    color: '#7c3aed',
  });
  const [regionError, setRegionError] = useState('');

  const openEditDrone = (d: Drone) => {
    setEditingDroneId(d.id);
    setShowAddDrone(false);
    setDroneError('');
    setDroneForm({
      name: d.name,
      payload: d.payload,
      maxBattery: d.maxBattery,
      battery: d.battery,
      peakAltitude: d.peakAltitude,
      consumptionRate: d.consumptionRate,
      speed: d.speed,
      maxRange: d.maxRange,
      sensors: [...d.sensors],
      color: d.color,
    });
  };

  const toggleSensor = (s: SensorType) => {
    setDroneForm((prev) => ({
      ...prev,
      sensors: prev.sensors.includes(s)
        ? prev.sensors.filter((x) => x !== s)
        : [...prev.sensors, s],
    }));
  };

  const handleSaveDrone = () => {
    const trimmed = droneForm.name.trim();
    if (!trimmed) {
      setDroneError('Drone name is required.');
      return;
    }
    const dup = drones.some(
      (d) => d.name.toLowerCase() === trimmed.toLowerCase() && d.id !== editingDroneId
    );
    if (dup) {
      setDroneError(`Drone "${trimmed}" already exists.`);
      return;
    }
    if (
      droneForm.payload <= 0 ||
      droneForm.maxBattery <= 0 ||
      droneForm.consumptionRate <= 0 ||
      droneForm.maxRange <= 0 ||
      droneForm.peakAltitude < 0
    ) {
      setDroneError('Payload, battery, drain rate, and range must be > 0; peak altitude must be >= 0.');
      return;
    }

    const clampedBat = Math.max(0, Math.min(droneForm.battery, droneForm.maxBattery));
    if (editingDroneId) {
      onUpdateDrone({
        id: editingDroneId,
        ...droneForm,
        name: trimmed,
        battery: clampedBat,
      });
      setEditingDroneId(null);
    } else {
      onAddDrone({
        id: `drone-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        ...droneForm,
        name: trimmed,
        battery: clampedBat,
      });
      setShowAddDrone(false);
    }
    setDroneError('');
  };

  const openEditTask = (t: Task) => {
    setEditingTaskId(t.id);
    setShowAddTask(false);
    setTaskError('');
    setTaskForm({
      tid: t.tid,
      priority: t.priority,
      destX: t.destX,
      destY: t.destY,
      weight: t.weight,
      requiredSensor: t.requiredSensor,
      serviceTime: t.serviceTime,
    });
  };

  const handleSaveTask = () => {
    const trimmed = taskForm.tid.trim();
    if (!trimmed) {
      setTaskError('Task ID (TID) is required.');
      return;
    }
    if (tasks.some((t) => t.tid.toLowerCase() === trimmed.toLowerCase() && t.id !== editingTaskId)) {
      setTaskError(`Task "${trimmed}" already exists.`);
      return;
    }
    if (
      !Number.isFinite(taskForm.destX) ||
      !Number.isFinite(taskForm.destY) ||
      taskForm.destX < 0 ||
      taskForm.destX >= GRID_WIDTH ||
      taskForm.destY < 0 ||
      taskForm.destY >= GRID_HEIGHT
    ) {
      setTaskError(`Coordinates must be integers within 0..${GRID_WIDTH - 1}.`);
      return;
    }
    const cleanWeight = Number.isFinite(taskForm.weight) ? Math.max(0, taskForm.weight) : 0;
    const cleanService = Number.isFinite(taskForm.serviceTime)
      ? Math.max(1, Math.round(taskForm.serviceTime))
      : 1;

    if (editingTaskId) {
      const existing = tasks.find((t) => t.id === editingTaskId);
      onUpdateTask({
        id: editingTaskId,
        tid: trimmed,
        priority: taskForm.priority,
        destX: Math.round(taskForm.destX),
        destY: Math.round(taskForm.destY),
        weight: cleanWeight,
        requiredSensor: taskForm.requiredSensor,
        serviceTime: cleanService,
        manualDroneId: existing?.manualDroneId ?? null,
      });
      setEditingTaskId(null);
    } else {
      const newTask: Task = {
        id: `task-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        tid: trimmed,
        priority: taskForm.priority,
        destX: Math.round(taskForm.destX),
        destY: Math.round(taskForm.destY),
        weight: cleanWeight,
        requiredSensor: taskForm.requiredSensor,
        serviceTime: cleanService,
        manualDroneId: null,
      };
      onAddTask(newTask);
      setTaskForm({
        tid: nextTaskTid([...tasks, newTask]),
        priority: 3,
        destX: 10,
        destY: 10,
        weight: 1,
        requiredSensor: 'None',
        serviceTime: 2,
      });
      setShowAddTask(false);
    }
    setTaskError('');
  };

  const handleSaveRegion = () => {
    const trimmed = regionForm.name.trim();
    if (!trimmed) {
      setRegionError('Region name is required.');
      return;
    }
    if (regions.some((r) => r.name.toLowerCase() === trimmed.toLowerCase())) {
      setRegionError(`Region "${trimmed}" already exists.`);
      return;
    }
    const newRegion: Region = {
      id: `region-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      name: trimmed,
      altitude: Math.max(0, regionForm.altitude),
      color: regionForm.color,
      isNoFlyZone: false,
    };
    onAddRegion(newRegion);
    onSelectRegion(newRegion.id);
    setRegionForm({ name: '', altitude: 50, color: '#7c3aed' });
    setRegionError('');
    setShowAddRegion(false);
  };

  const isTabbed = activeTab !== undefined && onTabChange !== undefined;

  return (
    <aside className="flex h-full w-full flex-col overflow-hidden bg-slate-950/80 text-xs backdrop-blur-md">
      {isTabbed && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/10 px-4 py-3">
          <div className="grid flex-1 grid-cols-3 gap-1 rounded-lg bg-slate-900/90 p-1">
            <button
              onClick={() => onTabChange('drones')}
              className={`rounded-md py-1 text-[11px] font-medium transition ${
                activeTab === 'drones'
                  ? 'bg-teal-500 text-slate-950 shadow'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Fleet ({drones.length})
            </button>
            <button
              onClick={() => onTabChange('tasks')}
              className={`rounded-md py-1 text-[11px] font-medium transition ${
                activeTab === 'tasks'
                  ? 'bg-teal-500 text-slate-950 shadow'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Tasks ({tasks.length})
            </button>
            <button
              onClick={() => onTabChange('regions')}
              className={`rounded-md py-1 text-[11px] font-medium transition ${
                activeTab === 'regions'
                  ? 'bg-teal-500 text-slate-950 shadow'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Layers ({regions.length})
            </button>
          </div>
          {onClose && (
            <button
              onClick={onClose}
              title="Close drawer (Esc)"
              className="rounded-md p-1 text-slate-400 transition hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      )}

      <div className="flex flex-1 flex-col gap-3 overflow-y-auto p-3">
      {/* Table 1: Drones */}
      {(!isTabbed || activeTab === 'drones') && (
      <section className="rounded-xl border border-white/10 bg-slate-900/60">
        <div className="flex items-center justify-between border-b border-slate-800/80 px-2.5 py-1.5">
          <button
            onClick={() => setOpenDrones((v) => !v)}
            className="flex items-center gap-1.5 font-semibold text-slate-200 hover:text-white"
          >
            {openDrones ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            <Plane className="h-3.5 w-3.5 text-sky-400" />
            <span>Drones ({drones.length})</span>
          </button>
          <button
            onClick={() => {
              setEditingDroneId(null);
              setDroneError('');
              setDroneForm({
                name: `Drone-${drones.length + 1}`,
                payload: 3,
                maxBattery: 220,
                battery: 220,
                peakAltitude: 100,
                consumptionRate: 1.1,
                speed: 1,
                maxRange: 180,
                sensors: ['RGB'],
                color: DRONE_COLORS[drones.length % DRONE_COLORS.length],
              });
              setShowAddDrone((v) => !v);
            }}
            className="flex items-center gap-1 rounded bg-sky-600/20 px-1.5 py-0.5 text-[11px] font-medium text-sky-300 hover:bg-sky-600/30"
          >
            <Plus className="h-3 w-3" /> Add
          </button>
        </div>

        {openDrones && (
          <div className="p-2">
            {(showAddDrone || editingDroneId) && (
              <div className="mb-2 space-y-1.5 rounded border border-sky-800/60 bg-slate-900 p-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-sky-300">
                    {editingDroneId ? 'Edit Drone' : 'New Drone'}
                  </span>
                  <button
                    onClick={() => {
                      setShowAddDrone(false);
                      setEditingDroneId(null);
                      setDroneError('');
                    }}
                    className="text-slate-400 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <label className="col-span-2 flex flex-col gap-0.5">
                    <span className="text-[10px] text-slate-400">Name (DName)</span>
                    <input
                      value={droneForm.name}
                      onChange={(e) => setDroneForm((f) => ({ ...f, name: e.target.value }))}
                      className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-[11px] text-white"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] text-slate-400">Payload (kg)</span>
                    <input
                      type="number"
                      step="0.5"
                      min="0.5"
                      value={droneForm.payload}
                      onChange={(e) => setDroneForm((f) => ({ ...f, payload: Number(e.target.value) }))}
                      className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-[11px]"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] text-slate-400">Peak Alt (m)</span>
                    <input
                      type="number"
                      step="10"
                      min="0"
                      value={droneForm.peakAltitude}
                      onChange={(e) => setDroneForm((f) => ({ ...f, peakAltitude: Number(e.target.value) }))}
                      className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-[11px]"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] text-slate-400">Battery</span>
                    <input
                      type="number"
                      min="0"
                      value={droneForm.battery}
                      onChange={(e) => setDroneForm((f) => ({ ...f, battery: Number(e.target.value) }))}
                      className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-[11px]"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] text-slate-400">Max Battery</span>
                    <input
                      type="number"
                      min="1"
                      value={droneForm.maxBattery}
                      onChange={(e) => setDroneForm((f) => ({ ...f, maxBattery: Number(e.target.value) }))}
                      className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-[11px]"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] text-slate-400">Drain/Cell</span>
                    <input
                      type="number"
                      step="0.1"
                      min="0.1"
                      value={droneForm.consumptionRate}
                      onChange={(e) => setDroneForm((f) => ({ ...f, consumptionRate: Number(e.target.value) }))}
                      className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-[11px]"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] text-slate-400">Speed (cells/tick)</span>
                    <select
                      value={droneForm.speed}
                      onChange={(e) => setDroneForm((f) => ({ ...f, speed: Number(e.target.value) }))}
                      className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-[11px]"
                    >
                      <option value={0.5}>0.5</option>
                      <option value={1}>1</option>
                      <option value={2}>2</option>
                      <option value={3}>3</option>
                    </select>
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] text-slate-400">Max Range</span>
                    <input
                      type="number"
                      min="10"
                      value={droneForm.maxRange}
                      onChange={(e) => setDroneForm((f) => ({ ...f, maxRange: Number(e.target.value) }))}
                      className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-[11px]"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] text-slate-400">Color</span>
                    <input
                      type="color"
                      value={droneForm.color}
                      onChange={(e) => setDroneForm((f) => ({ ...f, color: e.target.value }))}
                      className="h-6 w-full cursor-pointer rounded border border-slate-700 bg-slate-950"
                    />
                  </label>
                </div>
                <div className="flex items-center gap-1.5 pt-0.5">
                  <span className="text-[10px] text-slate-400">Sensors:</span>
                  {ALL_SENSORS.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => toggleSensor(s)}
                      className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                        droneForm.sensors.includes(s)
                          ? 'bg-sky-600 text-white'
                          : 'bg-slate-800 text-slate-400 hover:bg-slate-700'
                      }`}
                    >
                      {s}
                    </button>
                  ))}
                </div>
                {droneError && <p className="text-[10px] text-rose-400">{droneError}</p>}
                <button
                  onClick={handleSaveDrone}
                  className="flex w-full items-center justify-center gap-1 rounded bg-sky-600 py-1 text-[11px] font-medium text-white hover:bg-sky-500"
                >
                  <Check className="h-3 w-3" /> {editingDroneId ? 'Save Changes' : 'Add Drone'}
                </button>
              </div>
            )}

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-[11px]">
                <thead>
                  <tr className="border-b border-slate-800 text-[10px] text-slate-400">
                    <th className="py-1 pr-1.5">Name</th>
                    <th className="py-1 pr-1">kg</th>
                    <th className="py-1 pr-1">Bat</th>
                    <th className="py-1 pr-1">Alt</th>
                    <th className="py-1 pr-1">Drn</th>
                    <th className="py-1 pr-1">Spd</th>
                    <th className="py-1 pr-1">Rng</th>
                    <th className="py-1 pr-1">Sensors</th>
                    <th className="py-1 text-right">Act</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {drones.map((d) => (
                    <tr key={d.id} className="hover:bg-slate-900/60">
                      <td className="whitespace-nowrap py-1.5 pr-1.5 font-medium text-slate-200">
                        <span
                          className="mr-1.5 inline-block h-2 w-2 rounded-full"
                          style={{ backgroundColor: d.color }}
                        />
                        {d.name}
                      </td>
                      <td className="py-1.5 pr-1 font-mono">{d.payload}</td>
                      <td className="whitespace-nowrap py-1.5 pr-1 font-mono text-[10px]">
                        {Math.round(d.battery)}/{d.maxBattery}
                      </td>
                      <td className="py-1.5 pr-1 font-mono">{d.peakAltitude}</td>
                      <td className="py-1.5 pr-1 font-mono">{d.consumptionRate}</td>
                      <td className="py-1.5 pr-1 font-mono">{d.speed}</td>
                      <td className="py-1.5 pr-1 font-mono">{d.maxRange}</td>
                      <td className="py-1.5 pr-1">
                        <div className="flex flex-wrap gap-0.5">
                          {d.sensors.map((s) => (
                            <span
                              key={s}
                              className="rounded bg-slate-800 px-1 py-0 text-[9px] text-slate-300"
                            >
                              {s === 'Thermal' ? 'THM' : s === 'LiDAR' ? 'LDR' : s}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="whitespace-nowrap py-1.5 text-right">
                        <div className="inline-flex items-center gap-0.5">
                          <button
                            title="Drain -25% battery"
                            onClick={() => onDrainDroneBattery(d.id)}
                            className="rounded p-0.5 text-amber-400 hover:bg-amber-900/40"
                          >
                            <BatteryCharging className="h-3 w-3" />
                          </button>
                          <button
                            title="Edit drone"
                            onClick={() => openEditDrone(d)}
                            className="rounded p-0.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                          >
                            <Edit3 className="h-3 w-3" />
                          </button>
                          <button
                            title="Delete drone"
                            onClick={() => onDeleteDrone(d.id)}
                            className="rounded p-0.5 text-slate-400 hover:bg-rose-900/40 hover:text-rose-400"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>
      )}

      {/* Table 2: Tasks */}
      {(!isTabbed || activeTab === 'tasks') && (
      <section className="rounded-xl border border-white/10 bg-slate-900/60">
        <div className="flex items-center justify-between border-b border-slate-800/80 px-2.5 py-1.5">
          <button
            onClick={() => setOpenTasks((v) => !v)}
            className="flex items-center gap-1.5 font-semibold text-slate-200 hover:text-white"
          >
            {openTasks ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            <Package className="h-3.5 w-3.5 text-emerald-400" />
            <span>Tasks ({tasks.length})</span>
          </button>
          <button
            onClick={() => {
              setEditingTaskId(null);
              setTaskError('');
              setTaskForm((f) => ({ ...f, tid: nextTaskTid(tasks) }));
              setShowAddTask((v) => !v);
            }}
            className="flex items-center gap-1 rounded bg-emerald-600/20 px-1.5 py-0.5 text-[11px] font-medium text-emerald-300 hover:bg-emerald-600/30"
          >
            <Plus className="h-3 w-3" /> Add
          </button>
        </div>

        {openTasks && (
          <div className="p-2">
            {(showAddTask || editingTaskId) && (
              <div className="mb-2 space-y-1.5 rounded border border-emerald-800/60 bg-slate-900 p-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-emerald-300">
                    {editingTaskId ? 'Edit Task' : 'New Task'}
                  </span>
                  <button
                    onClick={() => {
                      setShowAddTask(false);
                      setEditingTaskId(null);
                      setTaskError('');
                    }}
                    className="text-slate-400 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] text-slate-400">TID</span>
                    <input
                      value={taskForm.tid}
                      onChange={(e) => setTaskForm((f) => ({ ...f, tid: e.target.value }))}
                      className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-[11px]"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] text-slate-400">Priority</span>
                    <select
                      value={taskForm.priority}
                      onChange={(e) =>
                        setTaskForm((f) => ({
                          ...f,
                          priority: Number(e.target.value) as 1 | 2 | 3 | 4 | 5,
                        }))
                      }
                      className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-[11px]"
                    >
                      <option value={5}>5 - Crit</option>
                      <option value={4}>4 - High</option>
                      <option value={3}>3 - Med</option>
                      <option value={2}>2 - Low</option>
                      <option value={1}>1 - Min</option>
                    </select>
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] text-slate-400">Weight (kg)</span>
                    <input
                      type="number"
                      min="0"
                      step="0.5"
                      value={taskForm.weight}
                      onChange={(e) => setTaskForm((f) => ({ ...f, weight: Number(e.target.value) }))}
                      className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-[11px]"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] text-slate-400">Dest X</span>
                    <input
                      type="number"
                      min="0"
                      max={GRID_WIDTH - 1}
                      value={taskForm.destX}
                      onChange={(e) => setTaskForm((f) => ({ ...f, destX: Number(e.target.value) }))}
                      className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-[11px]"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] text-slate-400">Dest Y</span>
                    <input
                      type="number"
                      min="0"
                      max={GRID_HEIGHT - 1}
                      value={taskForm.destY}
                      onChange={(e) => setTaskForm((f) => ({ ...f, destY: Number(e.target.value) }))}
                      className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-[11px]"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] text-slate-400">Service (t)</span>
                    <input
                      type="number"
                      min="1"
                      value={taskForm.serviceTime}
                      onChange={(e) => setTaskForm((f) => ({ ...f, serviceTime: Number(e.target.value) }))}
                      className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-[11px]"
                    />
                  </label>
                  <label className="col-span-3 flex flex-col gap-0.5">
                    <span className="text-[10px] text-slate-400">Required Sensor</span>
                    <select
                      value={taskForm.requiredSensor}
                      onChange={(e) =>
                        setTaskForm((f) => ({ ...f, requiredSensor: e.target.value as RequiredSensor }))
                      }
                      className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-[11px]"
                    >
                      <option value="None">None</option>
                      <option value="RGB">RGB</option>
                      <option value="Thermal">Thermal</option>
                      <option value="LiDAR">LiDAR</option>
                    </select>
                  </label>
                </div>
                {taskError && <p className="text-[10px] text-rose-400">{taskError}</p>}
                <button
                  onClick={handleSaveTask}
                  className="flex w-full items-center justify-center gap-1 rounded bg-emerald-600 py-1 text-[11px] font-medium text-white hover:bg-emerald-500"
                >
                  <Check className="h-3 w-3" /> {editingTaskId ? 'Save Changes' : 'Add Task'}
                </button>
              </div>
            )}

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-[11px]">
                <thead>
                  <tr className="border-b border-slate-800 text-[10px] text-slate-400">
                    <th className="py-1 pr-1">TID</th>
                    <th className="py-1 pr-1">P</th>
                    <th className="py-1 pr-1">Dest (x,y)</th>
                    <th className="py-1 pr-1">kg</th>
                    <th className="py-1 pr-1" title="Service / hover ticks at destination">Svc(t)</th>
                    <th className="py-1 pr-1">Sensor</th>
                    <th className="py-1 pr-1">Assign</th>
                    <th className="py-1 pr-1">Status</th>
                    <th className="py-1"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {tasks.map((t) => {
                    const status = taskStatuses.get(t.id) ?? 'PENDING';
                    const isPicking = pickingTaskId === t.id;
                    return (
                      <tr
                        key={t.id}
                        className={`hover:bg-slate-900/60 ${isPicking ? 'bg-amber-950/30' : ''}`}
                      >
                        <td className="py-1.5 pr-1 font-semibold text-slate-200">{t.tid}</td>
                        <td className="py-1.5 pr-1">
                          <select
                            value={t.priority}
                            onChange={(e) =>
                              onUpdateTask({ ...t, priority: Number(e.target.value) as 1 | 2 | 3 | 4 | 5 })
                            }
                            className="w-9 rounded border border-slate-700 bg-slate-900 px-0.5 py-0.5 text-[10px]"
                          >
                            {[5, 4, 3, 2, 1].map((p) => (
                              <option key={p} value={p}>
                                {p}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="whitespace-nowrap py-1.5 pr-1">
                          <div className="inline-flex items-center gap-0.5">
                            <input
                              type="number"
                              min={0}
                              max={GRID_WIDTH - 1}
                              step={1}
                              value={t.destX}
                              onChange={(e) => {
                                const val = Number(e.target.value);
                                if (!Number.isFinite(val)) return;
                                onUpdateTask({
                                  ...t,
                                  destX: Math.max(0, Math.min(GRID_WIDTH - 1, Math.round(val))),
                                });
                              }}
                              className="w-8 rounded border border-slate-700 bg-slate-900 px-0.5 py-0.5 text-center font-mono text-[10px]"
                            />
                            <input
                              type="number"
                              min={0}
                              max={GRID_HEIGHT - 1}
                              step={1}
                              value={t.destY}
                              onChange={(e) => {
                                const val = Number(e.target.value);
                                if (!Number.isFinite(val)) return;
                                onUpdateTask({
                                  ...t,
                                  destY: Math.max(0, Math.min(GRID_HEIGHT - 1, Math.round(val))),
                                });
                              }}
                              className="w-8 rounded border border-slate-700 bg-slate-900 px-0.5 py-0.5 text-center font-mono text-[10px]"
                            />
                            <button
                              title="Pick destination on grid"
                              onClick={() => onPickTaskDest(isPicking ? null : t.id)}
                              className={`rounded p-0.5 ${
                                isPicking
                                  ? 'bg-amber-500 text-slate-950'
                                  : 'text-slate-400 hover:bg-slate-800 hover:text-amber-300'
                              }`}
                            >
                              <Crosshair className="h-3 w-3" />
                            </button>
                          </div>
                        </td>
                        <td className="py-1.5 pr-1 font-mono">{t.weight}</td>
                        <td className="py-1.5 pr-1">
                          <input
                            type="number"
                            min={1}
                            step={1}
                            title="Service / hover ticks at destination"
                            value={t.serviceTime}
                            onChange={(e) => {
                              const val = Number(e.target.value);
                              if (!Number.isFinite(val)) return;
                              onUpdateTask({
                                ...t,
                                serviceTime: Math.max(1, Math.round(val)),
                              });
                            }}
                            className="w-9 rounded border border-slate-700 bg-slate-900 px-0.5 py-0.5 text-center font-mono text-[10px]"
                          />
                        </td>
                        <td className="py-1.5 pr-1">
                          <select
                            value={t.requiredSensor}
                            onChange={(e) =>
                              onUpdateTask({ ...t, requiredSensor: e.target.value as RequiredSensor })
                            }
                            className="w-14 rounded border border-slate-700 bg-slate-900 px-0.5 py-0.5 text-[10px]"
                          >
                            <option value="None">None</option>
                            <option value="RGB">RGB</option>
                            <option value="Thermal">Thermal</option>
                            <option value="LiDAR">LiDAR</option>
                          </select>
                        </td>
                        <td className="py-1.5 pr-1">
                          <select
                            value={t.manualDroneId ?? ''}
                            onChange={(e) =>
                              onUpdateTask({
                                ...t,
                                manualDroneId: e.target.value === '' ? null : e.target.value,
                              })
                            }
                            className="max-w-[74px] rounded border border-slate-700 bg-slate-900 px-0.5 py-0.5 text-[10px]"
                          >
                            <option value="">Auto</option>
                            {drones.map((d) => (
                              <option key={d.id} value={d.id}>
                                {d.name}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="py-1.5 pr-1">
                          <span className={`inline-block rounded px-1 py-0 text-[9px] font-semibold ${STATUS_BADGE[status]}`}>
                            {status === 'IN_PROGRESS' ? 'ACTIVE' : status === 'COMPLETED' ? 'DONE' : status}
                          </span>
                        </td>
                        <td className="whitespace-nowrap py-1.5 text-right">
                          <div className="inline-flex items-center gap-0.5">
                            <button
                              title="Edit task"
                              onClick={() => openEditTask(t)}
                              className="rounded p-0.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                            >
                              <Edit3 className="h-3 w-3" />
                            </button>
                            <button
                              title="Delete task"
                              onClick={() => onDeleteTask(t.id)}
                              className="rounded p-0.5 text-slate-400 hover:bg-rose-900/40 hover:text-rose-400"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>
      )}

      {/* Table 3: Regions */}
      {(!isTabbed || activeTab === 'regions') && (
      <section className="rounded-xl border border-white/10 bg-slate-900/60">
        <div className="flex items-center justify-between border-b border-slate-800/80 px-2.5 py-1.5">
          <button
            onClick={() => setOpenRegions((v) => !v)}
            className="flex items-center gap-1.5 font-semibold text-slate-200 hover:text-white"
          >
            {openRegions ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            <Layers className="h-3.5 w-3.5 text-amber-400" />
            <span>Regions ({regions.length})</span>
          </button>
          <button
            onClick={() => {
              setRegionError('');
              setShowAddRegion((v) => !v);
            }}
            className="flex items-center gap-1 rounded bg-amber-600/20 px-1.5 py-0.5 text-[11px] font-medium text-amber-300 hover:bg-amber-600/30"
          >
            <Plus className="h-3 w-3" /> Add
          </button>
        </div>

        {openRegions && (
          <div className="p-2">
            {showAddRegion && (
              <div className="mb-2 space-y-1.5 rounded border border-amber-800/60 bg-slate-900 p-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-amber-300">New Region</span>
                  <button
                    onClick={() => {
                      setShowAddRegion(false);
                      setRegionError('');
                    }}
                    className="text-slate-400 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  <label className="col-span-3 flex flex-col gap-0.5">
                    <span className="text-[10px] text-slate-400">Region Name (RName)</span>
                    <input
                      value={regionForm.name}
                      onChange={(e) => setRegionForm((f) => ({ ...f, name: e.target.value }))}
                      className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-[11px]"
                    />
                  </label>
                  <label className="col-span-2 flex flex-col gap-0.5">
                    <span className="text-[10px] text-slate-400">Altitude (m)</span>
                    <input
                      type="number"
                      min="0"
                      step="10"
                      value={regionForm.altitude}
                      onChange={(e) => setRegionForm((f) => ({ ...f, altitude: Number(e.target.value) }))}
                      className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-[11px]"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] text-slate-400">Color</span>
                    <input
                      type="color"
                      value={regionForm.color}
                      onChange={(e) => setRegionForm((f) => ({ ...f, color: e.target.value }))}
                      className="h-6 w-full cursor-pointer rounded border border-slate-700 bg-slate-950"
                    />
                  </label>
                </div>
                {regionError && <p className="text-[10px] text-rose-400">{regionError}</p>}
                <button
                  onClick={handleSaveRegion}
                  className="flex w-full items-center justify-center gap-1 rounded bg-amber-600 py-1 text-[11px] font-medium text-white hover:bg-amber-500"
                >
                  <Check className="h-3 w-3" /> Add Region
                </button>
              </div>
            )}

            <table className="w-full border-collapse text-left text-[11px]">
              <thead>
                <tr className="border-b border-slate-800 text-[10px] text-slate-400">
                  <th className="py-1 pr-1">Region Name</th>
                  <th className="py-1 pr-1">Color</th>
                  <th className="py-1 pr-1">Alt (m)</th>
                  <th className="py-1 pr-1">Brush</th>
                  <th className="py-1 text-right"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {regions.map((r) => {
                  const active = selectedRegionId === r.id;
                  return (
                    <tr
                      key={r.id}
                      onClick={() => onSelectRegion(r.id)}
                      className={`cursor-pointer transition-colors ${
                        active ? 'bg-sky-950/60 ring-1 ring-inset ring-sky-500/60' : 'hover:bg-slate-900/60'
                      }`}
                    >
                      <td className="py-1.5 pr-1 font-medium text-slate-200">
                        <span className="inline-flex items-center gap-1">
                          {r.isNoFlyZone && <Lock className="h-3 w-3 text-rose-400" />}
                          {r.name}
                        </span>
                      </td>
                      <td className="py-1.5 pr-1" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="color"
                          disabled={r.isNoFlyZone}
                          value={r.color}
                          onChange={(e) => onUpdateRegion({ ...r, color: e.target.value })}
                          className="h-5 w-7 cursor-pointer rounded border border-slate-700 bg-transparent disabled:cursor-not-allowed disabled:opacity-70"
                        />
                      </td>
                      <td className="py-1.5 pr-1 font-mono" onClick={(e) => e.stopPropagation()}>
                        {r.isNoFlyZone ? (
                          <span className="text-[10px] font-semibold text-rose-400">NFZ</span>
                        ) : (
                          <input
                            type="number"
                            min="0"
                            step="10"
                            value={r.altitude}
                            onChange={(e) => {
                              const val = Number(e.target.value);
                              if (!Number.isFinite(val)) return;
                              onUpdateRegion({ ...r, altitude: Math.max(0, Math.round(val)) });
                            }}
                            className="w-12 rounded border border-slate-700 bg-slate-900 px-1 py-0.5 text-[10px]"
                          />
                        )}
                      </td>
                      <td className="py-1.5 pr-1">
                        {active ? (
                          <span className="rounded bg-sky-500/20 px-1.5 py-0.5 text-[9px] font-semibold text-sky-300">
                            ACTIVE
                          </span>
                        ) : (
                          <span className="text-[10px] text-slate-500">Select</span>
                        )}
                      </td>
                      <td className="py-1.5 text-right" onClick={(e) => e.stopPropagation()}>
                        {!r.isNoFlyZone && (
                          <button
                            title="Delete region"
                            onClick={() => onDeleteRegion(r.id)}
                            className="rounded p-0.5 text-slate-400 hover:bg-rose-900/40 hover:text-rose-400"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
      )}
      </div>
    </aside>
  );
}
