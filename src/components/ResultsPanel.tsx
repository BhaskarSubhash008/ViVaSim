import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  SlidersHorizontal,
  Zap,
} from 'lucide-react';
import { ObjectiveWeights, PlanResult } from '../types';

interface ResultsPanelProps {
  baselinePlan: PlanResult | null;
  optimizedPlan: PlanResult | null;
  manualPlan: PlanResult | null;
  weights: ObjectiveWeights;
  minSafetyDistance: number;
  canLiveReplan: boolean;
  onWeightsChange: (weights: ObjectiveWeights) => void;
  onMinSafetyDistanceChange: (val: number) => void;
  onReplanStart: () => void;
  onReplanLive: () => void;
  onResetPreset: () => void;
}

interface ComparisonRow {
  label: string;
  baseline: number;
  optimized: number;
  manual?: number;
  lowerIsBetter: boolean;
  format: (v: number, plan: PlanResult | null) => string;
}

export function ResultsPanel({
  baselinePlan,
  optimizedPlan,
  manualPlan,
  weights,
  minSafetyDistance,
  canLiveReplan,
  onWeightsChange,
  onMinSafetyDistanceChange,
  onReplanStart,
  onReplanLive,
  onResetPreset,
}: ResultsPanelProps) {
  const showManual = Boolean(manualPlan);

  const rows: ComparisonRow[] = baselinePlan && optimizedPlan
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
          format: (v, p) => `${v}/${p?.metrics.totalTasks ?? 0} (${p?.metrics.coveragePct.toFixed(0) ?? 0}%)`,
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

  const getWinnerClass = (val: number, row: ComparisonRow) => {
    const candidates = [row.baseline, row.optimized];
    if (showManual && row.manual !== undefined) candidates.push(row.manual);
    const best = row.lowerIsBetter ? Math.min(...candidates) : Math.max(...candidates);
    return Math.abs(val - best) < 1e-6 ? 'text-emerald-400 font-semibold' : 'text-slate-300';
  };

  // Merge violations & efficiency warnings from active plans (Manual if present, plus Optimized)
  const displayPlan = manualPlan ?? optimizedPlan;
  const allViolations = displayPlan?.violations ?? [];
  const allWarnings = displayPlan?.efficiencyWarnings ?? [];
  const allConflicts = displayPlan?.conflicts ?? [];

  return (
    <aside className="flex h-full flex-col gap-2.5 overflow-y-auto border-l border-slate-800 bg-slate-900/70 p-2.5 text-xs">
      {/* Action Bar */}
      <section className="space-y-2 rounded-lg border border-slate-800 bg-slate-950/70 p-2.5">
        <div className="flex flex-col gap-1.5">
          <button
            onClick={onReplanStart}
            className="flex w-full items-center justify-center gap-1.5 rounded-md bg-sky-600 py-1.5 text-xs font-semibold text-white shadow hover:bg-sky-500"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Re-Plan Now
          </button>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              onClick={onReplanLive}
              disabled={!canLiveReplan}
              title={
                canLiveReplan
                  ? 'Re-plan remaining tasks from current paused positions'
                  : 'Pause simulation mid-run (tick > 0) to enable'
              }
              className="flex items-center justify-center gap-1 rounded bg-emerald-600/80 py-1 text-[11px] font-medium text-white hover:bg-emerald-500 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500"
            >
              <Zap className="h-3 w-3" /> Pause & Re-Plan Live
            </button>
            <button
              onClick={onResetPreset}
              className="flex items-center justify-center gap-1 rounded bg-slate-800 py-1 text-[11px] font-medium text-slate-300 hover:bg-slate-700"
            >
              <RotateCcw className="h-3 w-3" /> Reset Preset
            </button>
          </div>
        </div>
        {optimizedPlan && baselinePlan && (
          <div className="rounded bg-slate-900 px-2 py-1 text-center font-mono text-[10px] text-slate-400">
            Optimized: <span className="text-emerald-400">{optimizedPlan.metrics.runtimeMs.toFixed(1)} ms</span>
            {' | '}
            Baseline: <span className="text-sky-400">{baselinePlan.metrics.runtimeMs.toFixed(1)} ms</span>
          </div>
        )}
      </section>

      {/* Objective & Safety Sliders */}
      <section className="space-y-1.5 rounded-lg border border-slate-800 bg-slate-950/70 p-2.5">
        <div className="flex items-center gap-1.5 font-semibold text-slate-200">
          <SlidersHorizontal className="h-3.5 w-3.5 text-sky-400" />
          <span>Objective & Safety Weights</span>
        </div>

        {(
          [
            ['wTime', 'Time (w1)'],
            ['wBattery', 'Battery (w2)'],
            ['wPriority', 'Priority (w3)'],
            ['wSafety', 'Safety (w4)'],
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
              className="h-1.5 w-full cursor-pointer accent-sky-500"
            />
          </div>
        ))}

        <div className="space-y-0.5 pt-1">
          <div className="flex justify-between text-[10px] text-slate-400">
            <span>Min Safety Distance (cells)</span>
            <span className="font-mono text-amber-300">{minSafetyDistance.toFixed(1)}</span>
          </div>
          <input
            type="range"
            min={0}
            max={3}
            step={0.5}
            value={minSafetyDistance}
            onChange={(e) => onMinSafetyDistanceChange(Number(e.target.value))}
            className="h-1.5 w-full cursor-pointer accent-amber-500"
          />
        </div>
      </section>

      {/* Side-by-Side Comparison Table */}
      <section className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5">
        <div className="mb-1.5 font-semibold text-slate-200">Planner Comparison</div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-[10.5px]">
            <thead>
              <tr className="border-b border-slate-800 text-[10px] text-slate-400">
                <th className="py-1 pr-1">Metric</th>
                <th className="py-1 pr-1 text-right">Baseline</th>
                <th className="py-1 pr-1 text-right">Optimized</th>
                {showManual && <th className="py-1 text-right">Manual</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 font-mono">
              {rows.map((row) => (
                <tr key={row.label} className="hover:bg-slate-900/50">
                  <td className="py-1 pr-1 font-sans text-slate-400">{row.label}</td>
                  <td className={`py-1 pr-1 text-right ${getWinnerClass(row.baseline, row)}`}>
                    {row.format(row.baseline, baselinePlan)}
                  </td>
                  <td className={`py-1 pr-1 text-right ${getWinnerClass(row.optimized, row)}`}>
                    {row.format(row.optimized, optimizedPlan)}
                  </td>
                  {showManual && row.manual !== undefined && (
                    <td className={`py-1 text-right ${getWinnerClass(row.manual, row)}`}>
                      {row.format(row.manual, manualPlan)}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Violations & Over-Allocation Warnings */}
      <section className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5">
        <div className="mb-1.5 flex items-center gap-1.5 font-semibold text-slate-200">
          <ShieldAlert className="h-3.5 w-3.5 text-rose-400" />
          <span>Violations & Efficiency ({allViolations.length + allWarnings.length})</span>
        </div>

        {allViolations.length === 0 && allWarnings.length === 0 ? (
          <div className="flex items-center gap-1.5 text-[11px] text-emerald-400">
            <CheckCircle2 className="h-3.5 w-3.5" /> No constraint violations or warnings.
          </div>
        ) : (
          <div className="max-h-36 space-y-1.5 overflow-y-auto pr-0.5">
            {allViolations.map((v, i) => (
              <div
                key={`v-${i}`}
                className="rounded border border-rose-800/60 bg-rose-950/40 p-1.5 text-[10px]"
              >
                <div className="flex items-center gap-1 font-mono font-semibold text-rose-300">
                  <AlertCircle className="h-3 w-3 shrink-0" />
                  <span>{v.code}</span>
                </div>
                <p className="mt-0.5 text-rose-200/90">{v.message}</p>
              </div>
            ))}
            {allWarnings.map((w, i) => (
              <div
                key={`w-${i}`}
                className="rounded border border-amber-800/60 bg-amber-950/40 p-1.5 text-[10px]"
              >
                <div className="flex items-center gap-1 font-semibold text-amber-300">
                  <AlertTriangle className="h-3 w-3 shrink-0" />
                  <span>
                    {w.tid}: {w.assignedDroneName} → {w.betterDroneName}
                  </span>
                </div>
                <p className="mt-0.5 text-amber-200/90">{w.reason}</p>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Conflict Detection & Resolution Log */}
      <section className="flex min-h-[120px] flex-1 flex-col rounded-lg border border-slate-800 bg-slate-950/70 p-2.5">
        <div className="mb-1.5 flex items-center justify-between font-semibold text-slate-200">
          <span>Conflict Resolution Log ({allConflicts.length})</span>
          <span className="text-[10px] font-normal text-slate-400">
            {displayPlan?.label ?? ''}
          </span>
        </div>

        {allConflicts.length === 0 ? (
          <p className="text-[11px] text-slate-500">No inter-drone conflicts detected.</p>
        ) : (
          <div className="flex-1 space-y-1.5 overflow-y-auto pr-0.5">
            {allConflicts.map((c) => (
              <div
                key={c.id}
                className="rounded border border-slate-800 bg-slate-900/70 p-1.5 text-[10px]"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="font-mono font-semibold text-slate-200">
                    t={c.tick} ({c.x},{c.y}) • {c.type}
                  </span>
                  <span
                    className={`rounded px-1 py-0 text-[9px] font-bold ${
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
            ))}
          </div>
        )}
      </section>
    </aside>
  );
}
