import { useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Lightbulb,
  MessageSquareWarning,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  SlidersHorizontal,
  Wind,
  X,
  Zap,
} from 'lucide-react';
import { ObjectiveWeights, PlanResult, ViolationCode, WindSettings } from '../types';
import { OPTIMIZATION_PRESETS, OptimizationPresetId } from '../engine/constants';
import { windDirectionLabel } from '../engine/wind';
import { RouteOverlayMode } from './GridCanvas';

interface ResultsPanelProps {
  baselinePlan: PlanResult | null;
  optimizedPlan: PlanResult | null;
  manualPlan: PlanResult | null;
  overlayMode: RouteOverlayMode;
  pendingLiveEdit: boolean;
  weights: ObjectiveWeights;
  minSafetyDistance: number;
  minDroneAltitude: number;
  wind: WindSettings;
  canLiveReplan: boolean;
  onWeightsChange: (weights: ObjectiveWeights) => void;
  onMinSafetyDistanceChange: (val: number) => void;
  onMinDroneAltitudeChange: (val: number) => void;
  onWindChange: (wind: WindSettings) => void;
  onReplanStart: () => void;
  onReplanLive: () => void;
  onResetPreset: () => void;
  onClose?: () => void;
}

const VIOLATION_TITLES: Record<ViolationCode, string> = {
  TASK_IN_NFZ: 'Blocked Zone',
  ALTITUDE_EXCEEDED: 'Too High',
  PAYLOAD_EXCEEDED: 'Too Heavy',
  SENSOR_MISMATCH: 'Missing Sensor',
  UNREACHABLE: 'No Path',
  RETURN_PATH_BLOCKED: "Can't Return",
  INSUFFICIENT_BATTERY: 'Low Battery',
  RANGE_EXCEEDED: 'Too Far',
  BATTERY_CONFLICT_UNRESOLVED: 'Battery Ran Out',
  FLEET_CAPACITY_EXCEEDED: 'Fleet Full',
};

interface ComparisonRow {
  label: string;
  baseline: number;
  optimized: number;
  manual?: number;
  baselineTie?: number;
  optimizedTie?: number;
  manualTie?: number;
  lowerIsBetter: boolean;
  format: (v: number, plan: PlanResult | null) => string;
}

type AnalyticsTab = 'comparison' | 'diagnostics' | 'conflicts';

function detectActivePreset(weights: ObjectiveWeights): OptimizationPresetId | 'custom' {
  for (const [id, preset] of Object.entries(OPTIMIZATION_PRESETS) as Array<
    [OptimizationPresetId, (typeof OPTIMIZATION_PRESETS)[OptimizationPresetId]]
  >) {
    const pw = preset.weights;
    if (
      Math.abs(weights.wTime - pw.wTime) < 1e-6 &&
      Math.abs(weights.wBattery - pw.wBattery) < 1e-6 &&
      Math.abs(weights.wPriority - pw.wPriority) < 1e-6 &&
      Math.abs(weights.wSafety - pw.wSafety) < 1e-6
    ) {
      return id;
    }
  }
  return 'custom';
}

export function ResultsPanel({
  baselinePlan,
  optimizedPlan,
  manualPlan,
  overlayMode,
  pendingLiveEdit,
  weights,
  minSafetyDistance,
  minDroneAltitude,
  wind,
  canLiveReplan,
  onWeightsChange,
  onMinSafetyDistanceChange,
  onMinDroneAltitudeChange,
  onWindChange,
  onReplanStart,
  onReplanLive,
  onResetPreset,
  onClose,
}: ResultsPanelProps) {
  const [activeTab, setActiveTab] = useState<AnalyticsTab>('comparison');
  const [showAdvanced, setShowAdvanced] = useState(false);

  const activePreset = detectActivePreset(weights);
  const showManual = Boolean(manualPlan);

  const rows: ComparisonRow[] =
    baselinePlan && optimizedPlan
      ? [
          {
            label: 'Makespan (ticks)',
            baseline: baselinePlan.metrics.makespan,
            optimized: optimizedPlan.metrics.makespan,
            manual: manualPlan?.metrics.makespan,
            lowerIsBetter: true,
            format: (v) => `${v}`,
          },
          {
            label: 'Tasks Completed',
            baseline: baselinePlan.metrics.tasksCompleted,
            optimized: optimizedPlan.metrics.tasksCompleted,
            manual: manualPlan?.metrics.tasksCompleted,
            lowerIsBetter: false,
            format: (v, p) =>
              `${v}/${p?.metrics.totalTasks ?? 0} (${p?.metrics.coveragePct.toFixed(0) ?? 0}%)`,
          },
          {
            label: 'Priority Captured',
            baseline: baselinePlan.metrics.priorityCapturedPct,
            optimized: optimizedPlan.metrics.priorityCapturedPct,
            manual: manualPlan?.metrics.priorityCapturedPct,
            lowerIsBetter: false,
            format: (v) => `${v.toFixed(1)}%`,
          },
          {
            label: 'Battery Consumed',
            baseline: baselinePlan.metrics.totalBatteryUsed,
            optimized: optimizedPlan.metrics.totalBatteryUsed,
            manual: manualPlan?.metrics.totalBatteryUsed,
            lowerIsBetter: true,
            format: (v) => v.toFixed(1),
          },
          {
            label: 'Distance (cells)',
            baseline: baselinePlan.metrics.totalDistance,
            optimized: optimizedPlan.metrics.totalDistance,
            manual: manualPlan?.metrics.totalDistance,
            lowerIsBetter: true,
            format: (v) => `${v}`,
          },
          {
            label: 'Violations',
            baseline: baselinePlan.metrics.constraintViolations,
            optimized: optimizedPlan.metrics.constraintViolations,
            manual: manualPlan?.metrics.constraintViolations,
            lowerIsBetter: true,
            format: (v) => `${v}`,
          },
          {
            label: 'Conflicts (D/R/U)',
            baseline: baselinePlan.metrics.unresolvedConflicts,
            optimized: optimizedPlan.metrics.unresolvedConflicts,
            manual: manualPlan?.metrics.unresolvedConflicts,
            baselineTie: baselinePlan.metrics.conflictsDetected,
            optimizedTie: optimizedPlan.metrics.conflictsDetected,
            manualTie: manualPlan?.metrics.conflictsDetected,
            lowerIsBetter: true,
            format: (_, p) =>
              p
                ? `${p.metrics.conflictsDetected}/${p.metrics.conflictsResolved}/${p.metrics.unresolvedConflicts}`
                : '0/0/0',
          },
          {
            label: 'Objective Score',
            baseline: baselinePlan.metrics.objectiveScore,
            optimized: optimizedPlan.metrics.objectiveScore,
            manual: manualPlan?.metrics.objectiveScore,
            lowerIsBetter: true,
            format: (v) => v.toFixed(3),
          },
          {
            label: 'Runtime (ms)',
            baseline: baselinePlan.metrics.runtimeMs,
            optimized: optimizedPlan.metrics.runtimeMs,
            manual: manualPlan?.metrics.runtimeMs,
            lowerIsBetter: true,
            format: (v) => `${v.toFixed(2)}`,
          },
        ]
      : [];

  const getWinnerClass = (val: number, tieVal: number | undefined, row: ComparisonRow) => {
    const entries: { v: number; t: number }[] = [
      { v: row.baseline, t: row.baselineTie ?? 0 },
      { v: row.optimized, t: row.optimizedTie ?? 0 },
    ];
    if (showManual && row.manual !== undefined) {
      entries.push({ v: row.manual, t: row.manualTie ?? 0 });
    }

    const bestPrimary = row.lowerIsBetter
      ? Math.min(...entries.map((e) => e.v))
      : Math.max(...entries.map((e) => e.v));
    if (Math.abs(val - bestPrimary) >= 1e-6) return 'text-slate-300';

    if (row.baselineTie !== undefined) {
      const tied = entries.filter((e) => Math.abs(e.v - bestPrimary) < 1e-6);
      const bestTie = Math.min(...tied.map((e) => e.t));
      return (tieVal ?? 0) === bestTie ? 'text-emerald-400 font-semibold' : 'text-slate-300';
    }

    return 'text-emerald-400 font-semibold';
  };

  const displayPlan =
    overlayMode === 'Baseline'
      ? baselinePlan
      : overlayMode === 'Manual' && manualPlan
      ? manualPlan
      : optimizedPlan;

  const violations = displayPlan?.violations ?? [];
  const tips = displayPlan?.efficiencyWarnings ?? [];
  const conflicts = displayPlan?.conflicts ?? [];
  const autoSkippedCount = displayPlan?.autoSkippedTaskIds?.length ?? 0;

  return (
    <aside className="flex h-full w-full flex-col overflow-hidden bg-slate-950/80 text-xs backdrop-blur-md">
      {/* Drawer Header */}
      <div className="flex shrink-0 items-center justify-between border-b border-white/10 px-4 py-3">
        <div>
          <h2 className="text-sm font-semibold text-white">Analytics &amp; Settings</h2>
          <p className="text-[10.5px] text-slate-400">
            Active plan: <span className="text-slate-200">{displayPlan?.label ?? '—'}</span>
          </p>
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

      {/* Scrollable Body */}
      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        {/* Optimization Mode Presets */}
        <section className="space-y-2 rounded-xl border border-white/10 bg-slate-900/60 p-3">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-300">
              Optimization Mode
            </span>
            {activePreset === 'custom' && (
              <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[9.5px] font-semibold text-amber-300">
                Custom
              </span>
            )}
          </div>

          <div className="grid grid-cols-3 gap-1 rounded-lg bg-slate-950/80 p-1">
            {(['balanced', 'fastest', 'max_safety'] as OptimizationPresetId[]).map((id) => {
              const preset = OPTIMIZATION_PRESETS[id];
              const isSelected = activePreset === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => onWeightsChange({ ...preset.weights })}
                  className={`rounded-md px-2 py-1.5 text-[11px] font-medium transition ${
                    isSelected
                      ? 'bg-teal-500 text-slate-950 shadow'
                      : 'text-slate-300 hover:bg-white/5 hover:text-white'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          <p className="text-[10.5px] leading-snug text-slate-400">
            {activePreset === 'custom'
              ? 'Custom solver weights active. Select a preset to reset.'
              : OPTIMIZATION_PRESETS[activePreset].description}
          </p>
        </section>

        {/* Physical Safety & Environment Limits */}
        <section className="space-y-3 rounded-xl border border-white/10 bg-slate-900/60 p-3">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-300">
            Physical Safety &amp; Environment
          </div>

          <div className="space-y-1">
            <div
              className="flex items-center justify-between text-[11px]"
              title="Minimum flight floor (meters AGL). Drones whose peak altitude is below this floor cannot fly."
            >
              <span className="text-slate-300">Min Drone Altitude (m)</span>
              <span className="font-mono font-semibold text-teal-300">{minDroneAltitude}m</span>
            </div>
            <input
              type="range"
              min={0}
              max={150}
              step={5}
              value={minDroneAltitude}
              onChange={(e) => onMinDroneAltitudeChange(Number(e.target.value))}
              className="h-1.5 w-full cursor-pointer accent-teal-400"
            />
          </div>

          <div className="space-y-1">
            <div
              className="flex items-center justify-between text-[11px]"
              title="Triggers SEPARATION_VIOLATION whenever Euclidean distance <= this value (1.0 enforces a 1-cell clearance gap)."
            >
              <span className="text-slate-300">Min Cell Gap</span>
              <span className="font-mono font-semibold text-amber-300">
                {minSafetyDistance.toFixed(1)} cells
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={3}
              step={0.5}
              value={minSafetyDistance}
              onChange={(e) => onMinSafetyDistanceChange(Number(e.target.value))}
              className="h-1.5 w-full cursor-pointer accent-amber-400"
            />
          </div>

          {/* Safe Manual Wind Speed & Direction */}
          <div className="space-y-2 border-t border-white/10 pt-2">
            <div className="flex items-center justify-between text-[11px]">
              <span className="flex items-center gap-1.5 text-slate-300">
                <Wind className="h-3.5 w-3.5 text-sky-300" />
                Wind Speed
              </span>
              <span className="font-mono font-semibold text-sky-300">{wind.speed} m/s</span>
            </div>
            <input
              type="range"
              min={0}
              max={20}
              step={1}
              value={wind.speed}
              onChange={(e) => onWindChange({ ...wind, speed: Number(e.target.value) })}
              className="h-1.5 w-full cursor-pointer accent-sky-400"
            />

            {wind.speed > 0 && (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[10.5px]">
                  <span className="text-slate-400">From Direction</span>
                  <span className="font-mono text-slate-200">
                    {wind.direction}° ({windDirectionLabel(wind.direction)})
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={355}
                  step={5}
                  value={wind.direction}
                  onChange={(e) => onWindChange({ ...wind, direction: Number(e.target.value) })}
                  className="h-1.5 w-full cursor-pointer accent-sky-400"
                />
              </div>
            )}
          </div>

          {/* Hidden Advanced Tuning Accordion (collapsed by default) */}
          <div className="border-t border-white/10 pt-2">
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="flex w-full items-center justify-between rounded-md py-1 text-[11px] font-medium text-slate-400 transition hover:text-slate-200"
            >
              <span className="flex items-center gap-1.5">
                <SlidersHorizontal className="h-3.5 w-3.5" />
                Advanced Tuning
              </span>
              {showAdvanced ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
            </button>

            {showAdvanced && (
              <div className="mt-2 space-y-2 rounded-lg border border-white/5 bg-slate-950/60 p-2.5">
                {(
                  [
                    ['wTime', 'Time (w1)'],
                    ['wBattery', 'Battery (w2)'],
                    ['wPriority', 'Missed Priority (w3)'],
                    ['wSafety', 'Safety / Conflicts (w4)'],
                  ] as const
                ).map(([key, label]) => (
                  <div key={key} className="space-y-0.5">
                    <div className="flex justify-between text-[10px] text-slate-400">
                      <span>{label}</span>
                      <span className="font-mono text-slate-200">{weights[key].toFixed(1)}</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={5}
                      step={0.5}
                      value={weights[key]}
                      onChange={(e) => onWeightsChange({ ...weights, [key]: Number(e.target.value) })}
                      className="h-1.5 w-full cursor-pointer accent-sky-400"
                    />
                  </div>
                ))}
                <div className="flex justify-end pt-1">
                  <button
                    type="button"
                    onClick={() => onWeightsChange({ ...OPTIMIZATION_PRESETS.balanced.weights })}
                    className="text-[10.5px] font-medium text-teal-400 hover:text-teal-300"
                  >
                    Reset to Balanced
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Actions */}
        <section className="space-y-2 rounded-xl border border-white/10 bg-slate-900/60 p-3">
          <div className="grid grid-cols-2 gap-1.5">
            <button
              onClick={onReplanStart}
              className="col-span-2 flex items-center justify-center gap-1.5 rounded-lg bg-teal-500 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-teal-400"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Re-Plan Now
            </button>
            <button
              onClick={onReplanLive}
              disabled={!canLiveReplan}
              title={
                canLiveReplan
                  ? 'Re-plan remaining tasks from current paused positions'
                  : 'Pause simulation mid-run (tick > 0) to enable'
              }
              className={`flex items-center justify-center gap-1 rounded-lg py-1.5 text-[11px] font-medium text-white transition disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500 ${
                pendingLiveEdit && canLiveReplan
                  ? 'animate-pulse bg-emerald-500 ring-1 ring-emerald-300'
                  : 'bg-emerald-600/80 hover:bg-emerald-500'
              }`}
            >
              <Zap className="h-3 w-3" /> Live Re-Plan
            </button>
            <button
              onClick={onResetPreset}
              className="flex items-center justify-center gap-1 rounded-lg bg-slate-800 py-1.5 text-[11px] font-medium text-slate-300 transition hover:bg-slate-700"
            >
              <RotateCcw className="h-3 w-3" /> Reset Preset
            </button>
          </div>
          {pendingLiveEdit && canLiveReplan && (
            <div className="rounded-lg border border-emerald-500/40 bg-emerald-950/50 px-2.5 py-1.5 text-center text-[10.5px] text-emerald-300">
              Pending edits — click <strong>Live Re-Plan</strong> to apply.
            </div>
          )}
        </section>

        {/* Sub-tabs: Comparison / Diagnostics / Conflicts */}
        <div className="grid grid-cols-3 gap-1 rounded-lg bg-slate-950/80 p-1">
          <button
            onClick={() => setActiveTab('comparison')}
            className={`flex items-center justify-center gap-1 rounded-md py-1.5 text-[10.5px] font-medium transition ${
              activeTab === 'comparison'
                ? 'bg-white/10 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <BarChart3 className="h-3 w-3" /> Compare
          </button>
          <button
            onClick={() => setActiveTab('diagnostics')}
            className={`flex items-center justify-center gap-1 rounded-md py-1.5 text-[10.5px] font-medium transition ${
              activeTab === 'diagnostics'
                ? 'bg-white/10 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <ShieldAlert className="h-3 w-3" /> Issues
            {violations.length + tips.length > 0 && (
              <span
                className={`rounded-full px-1 font-mono text-[9px] font-bold ${
                  violations.length > 0 ? 'bg-rose-500 text-white' : 'bg-sky-500 text-slate-950'
                }`}
              >
                {violations.length + tips.length}
              </span>
            )}
          </button>
          <button
            onClick={() => setActiveTab('conflicts')}
            className={`flex items-center justify-center gap-1 rounded-md py-1.5 text-[10.5px] font-medium transition ${
              activeTab === 'conflicts'
                ? 'bg-white/10 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <MessageSquareWarning className="h-3 w-3" /> Conflicts
            {conflicts.length > 0 && (
              <span className="rounded-full bg-amber-500 px-1 font-mono text-[9px] font-bold text-slate-950">
                {conflicts.length}
              </span>
            )}
          </button>
        </div>

        {/* Tab: Comparison Table */}
        {activeTab === 'comparison' && (
          <section className="rounded-xl border border-white/10 bg-slate-900/60 p-3">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-[10.5px]">
                <thead>
                  <tr className="border-b border-white/10 text-[10px] text-slate-400">
                    <th className="py-1.5 pr-1">Metric</th>
                    <th className="py-1.5 pr-1 text-right">Baseline</th>
                    <th className="py-1.5 pr-1 text-right">Optimized</th>
                    {showManual && <th className="py-1.5 text-right">Manual</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5 font-mono">
                  {rows.map((row) => (
                    <tr key={row.label} className="hover:bg-white/5">
                      <td className="py-1.5 pr-1 font-sans text-slate-400">{row.label}</td>
                      <td
                        className={`py-1.5 pr-1 text-right ${getWinnerClass(
                          row.baseline,
                          row.baselineTie,
                          row
                        )}`}
                      >
                        {row.format(row.baseline, baselinePlan)}
                      </td>
                      <td
                        className={`py-1.5 pr-1 text-right ${getWinnerClass(
                          row.optimized,
                          row.optimizedTie,
                          row
                        )}`}
                      >
                        {row.format(row.optimized, optimizedPlan)}
                      </td>
                      {showManual && row.manual !== undefined && (
                        <td
                          className={`py-1.5 text-right ${getWinnerClass(
                            row.manual,
                            row.manualTie,
                            row
                          )}`}
                        >
                          {row.format(row.manual, manualPlan)}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* Tab: Diagnostics (Hard Violations + Efficiency Tips) */}
        {activeTab === 'diagnostics' && (
          <section className="space-y-3 rounded-xl border border-white/10 bg-slate-900/60 p-3">
            <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
              <span className="rounded border border-rose-500/40 bg-rose-500/20 px-1.5 py-0.5 font-semibold text-rose-300">
                {violations.length} {violations.length === 1 ? 'Violation' : 'Violations'}
              </span>
              <span className="rounded border border-sky-500/40 bg-sky-500/20 px-1.5 py-0.5 font-semibold text-sky-300">
                {tips.length} {tips.length === 1 ? 'Tip' : 'Tips'}
              </span>
              {autoSkippedCount > 0 && (
                <span className="rounded border border-white/10 bg-white/5 px-1.5 py-0.5 text-slate-400">
                  {autoSkippedCount} Auto (unassigned)
                </span>
              )}
            </div>

            {violations.length === 0 && tips.length === 0 ? (
              <div className="flex items-center gap-1.5 text-[11px] text-emerald-400">
                <CheckCircle2 className="h-3.5 w-3.5" /> All clear — no violations or tips.
              </div>
            ) : (
              <div className="space-y-2.5">
                {violations.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-rose-300">
                      <ShieldAlert className="h-3 w-3 text-rose-400" />
                      <span>Hard Violations</span>
                    </div>
                    {violations.map((v, i) => (
                      <div
                        key={`v-${i}`}
                        className="rounded-lg border border-rose-700/70 bg-rose-950/45 p-2 text-[10px] text-rose-100"
                      >
                        <div className="flex items-center justify-between gap-1">
                          <div className="flex items-center gap-1 font-semibold text-rose-200">
                            <AlertCircle className="h-3 w-3 shrink-0 text-rose-400" />
                            <span>{VIOLATION_TITLES[v.code] ?? 'Blocked'}</span>
                          </div>
                          <span
                            className="rounded bg-rose-950 px-1 py-0 font-mono text-[8.5px] text-rose-300/70"
                            title={v.code}
                          >
                            {v.code}
                          </span>
                        </div>
                        <p className="mt-1 leading-snug text-rose-100/90">{v.message}</p>
                        {v.details && (
                          <details className="mt-1">
                            <summary className="cursor-pointer text-[9.5px] text-rose-300/80 hover:text-rose-200">
                              Show per-drone breakdown
                            </summary>
                            <p className="mt-0.5 font-mono text-[9px] leading-snug text-rose-200/80">
                              {v.details}
                            </p>
                          </details>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {tips.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-sky-300">
                      <Lightbulb className="h-3 w-3 text-sky-400" />
                      <span>Efficiency Tips</span>
                    </div>
                    {tips.map((w, i) => (
                      <div
                        key={`w-${i}`}
                        className="rounded-lg border border-sky-700/60 bg-sky-950/35 p-2 text-[10px] text-sky-100"
                      >
                        <div className="flex items-center gap-1 font-semibold text-sky-200">
                          <Lightbulb className="h-3 w-3 shrink-0 text-sky-400" />
                          <span>
                            {w.tid}: Swap {w.assignedDroneName} → {w.betterDroneName}
                          </span>
                        </div>
                        <p className="mt-0.5 leading-snug text-sky-100/85">{w.reason}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        {/* Tab: Conflict Resolution Log */}
        {activeTab === 'conflicts' && (
          <section className="space-y-2 rounded-xl border border-white/10 bg-slate-900/60 p-3">
            {conflicts.length === 0 ? (
              <p className="text-[11px] text-slate-400">No inter-drone conflicts detected.</p>
            ) : (
              conflicts.map((c) => (
                <div
                  key={c.id}
                  className="rounded-lg border border-white/10 bg-slate-950/70 p-2 text-[10px]"
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-mono font-semibold text-slate-200">
                      t={c.tick} ({c.x},{c.y}) • {c.type}
                    </span>
                    <span
                      className={`rounded px-1.5 py-0 text-[9px] font-bold ${
                        c.resolved
                          ? 'bg-emerald-900/70 text-emerald-300'
                          : 'bg-rose-900/70 text-rose-300'
                      }`}
                    >
                      {c.resolved ? 'RESOLVED' : 'UNRESOLVED'}
                    </span>
                  </div>
                  <div className="mt-0.5 text-slate-300">
                    {c.droneA} vs {c.droneB}
                  </div>
                  <div className="mt-0.5 text-slate-400">{c.resolution}</div>
                </div>
              ))
            )}
          </section>
        )}
      </div>
    </aside>
  );
}
