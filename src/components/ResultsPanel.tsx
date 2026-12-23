import { useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  CheckCircle2,
  ChevronRight,
  Lightbulb,
  MessageSquareWarning,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  SlidersHorizontal,
  Zap,
} from 'lucide-react';
import { ObjectiveWeights, PlanResult, ViolationCode } from '../types';
import { RouteOverlayMode } from './GridCanvas';

export type ResultsSection = 'actions' | 'weights' | 'comparison' | 'diagnostics' | 'conflicts';

interface ResultsPanelProps {
  baselinePlan: PlanResult | null;
  optimizedPlan: PlanResult | null;
  manualPlan: PlanResult | null;
  overlayMode: RouteOverlayMode;
  pendingLiveEdit: boolean;
  weights: ObjectiveWeights;
  minSafetyDistance: number;
  minDroneAltitude: number;
  canLiveReplan: boolean;
  onWeightsChange: (weights: ObjectiveWeights) => void;
  onMinSafetyDistanceChange: (val: number) => void;
  onMinDroneAltitudeChange: (val: number) => void;
  onReplanStart: () => void;
  onReplanLive: () => void;
  onResetPreset: () => void;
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

export function ResultsPanel({
  baselinePlan,
  optimizedPlan,
  manualPlan,
  overlayMode,
  pendingLiveEdit,
  weights,
  minSafetyDistance,
  minDroneAltitude,
  canLiveReplan,
  onWeightsChange,
  onMinSafetyDistanceChange,
  onMinDroneAltitudeChange,
  onReplanStart,
  onReplanLive,
  onResetPreset,
}: ResultsPanelProps) {
  // Sidebar-controlled panel visibility (starts collapsed to the icon rail)
  const [activeSection, setActiveSection] = useState<ResultsSection | null>(null);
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

  // Tie-break Conflicts (D/R/U) winner highlighting by fewer total conflictsDetected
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

  // Sync diagnostics with currently active overlay plan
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

  const toggleSection = (sec: ResultsSection) => {
    setActiveSection((prev) => (prev === sec ? null : sec));
  };

  const navItems: Array<{
    id: ResultsSection;
    label: string;
    icon: typeof RefreshCw;
    badge?: number;
    badgeTone?: 'rose' | 'sky' | 'amber';
  }> = [
    { id: 'actions', label: 'Actions & Re-Plan', icon: RefreshCw },
    { id: 'weights', label: 'Objective & Safety Weights', icon: SlidersHorizontal },
    { id: 'comparison', label: 'Planner Comparison', icon: BarChart3 },
    {
      id: 'diagnostics',
      label: 'Diagnostics (Violations & Tips)',
      icon: ShieldAlert,
      badge: violations.length + tips.length || undefined,
      badgeTone: violations.length > 0 ? 'rose' : 'sky',
    },
    {
      id: 'conflicts',
      label: 'Conflict Resolution Log',
      icon: MessageSquareWarning,
      badge: conflicts.length || undefined,
      badgeTone: 'amber',
    },
  ];

  const badgeClass = (tone?: 'rose' | 'sky' | 'amber') => {
    if (tone === 'rose') return 'bg-rose-500 text-white';
    if (tone === 'sky') return 'bg-sky-500 text-white';
    return 'bg-amber-500 text-slate-950';
  };

  return (
    <aside className="flex h-full overflow-hidden border-l border-slate-800 bg-slate-900/70 text-xs">
      {/* Drawer content — visible only after clicking a sidebar icon */}
      {activeSection && (
        <div className="flex h-full w-[308px] flex-col gap-2.5 overflow-y-auto border-r border-slate-800 p-2.5">
          <div className="flex items-center justify-between border-b border-slate-800/80 pb-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-300">
              {navItems.find((n) => n.id === activeSection)?.label}
            </span>
            <button
              onClick={() => setActiveSection(null)}
              title="Collapse panel"
              className="rounded p-0.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Action Bar */}
          {activeSection === 'actions' && (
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
                    className={`flex items-center justify-center gap-1 rounded py-1 text-[11px] font-medium text-white disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500 ${
                      pendingLiveEdit && canLiveReplan
                        ? 'animate-pulse bg-emerald-500 ring-1 ring-emerald-300'
                        : 'bg-emerald-600/80 hover:bg-emerald-500'
                    }`}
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
              {pendingLiveEdit && canLiveReplan && (
                <div className="rounded border border-emerald-700/60 bg-emerald-950/40 px-2 py-1 text-center text-[10px] text-emerald-300">
                  Pending changes — click <strong>Pause &amp; Re-Plan Live</strong> to apply.
                </div>
              )}
              {optimizedPlan && baselinePlan && (
                <div className="rounded bg-slate-900 px-2 py-1 text-center font-mono text-[10px] text-slate-400">
                  Optimized:{' '}
                  <span className="text-emerald-400">{optimizedPlan.metrics.runtimeMs.toFixed(1)} ms</span>
                  {' | '}
                  Baseline:{' '}
                  <span className="text-sky-400">{baselinePlan.metrics.runtimeMs.toFixed(1)} ms</span>
                </div>
              )}
            </section>
          )}

          {/* Objective & Safety Sliders */}
          {activeSection === 'weights' && (
            <section className="space-y-1.5 rounded-lg border border-slate-800 bg-slate-950/70 p-2.5">
              <div className="flex items-center gap-1.5 font-semibold text-slate-200">
                <SlidersHorizontal className="h-3.5 w-3.5 text-sky-400" />
                <span>Objective &amp; Safety Weights</span>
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
                <div
                  className="flex justify-between text-[10px] text-slate-400"
                  title="Triggers SEPARATION_VIOLATION whenever Euclidean distance <= this value (1.0 enforces a 1-cell clearance gap)"
                >
                  <span>Min Cell Gap (≤ cells)</span>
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

              <div className="space-y-0.5 pt-1">
                <div
                  className="flex justify-between text-[10px] text-slate-400"
                  title="Minimum flight floor (meters AGL). Drones whose peak altitude is below this floor cannot fly."
                >
                  <span>Min Drone Altitude (m AGL)</span>
                  <span className="font-mono text-sky-300">{minDroneAltitude}m</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={150}
                  step={10}
                  value={minDroneAltitude}
                  onChange={(e) => onMinDroneAltitudeChange(Number(e.target.value))}
                  className="h-1.5 w-full cursor-pointer accent-sky-400"
                />
              </div>
            </section>
          )}

          {/* Side-by-Side Comparison Table */}
          {activeSection === 'comparison' && (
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
                        <td className={`py-1 pr-1 text-right ${getWinnerClass(row.baseline, row.baselineTie, row)}`}>
                          {row.format(row.baseline, baselinePlan)}
                        </td>
                        <td className={`py-1 pr-1 text-right ${getWinnerClass(row.optimized, row.optimizedTie, row)}`}>
                          {row.format(row.optimized, optimizedPlan)}
                        </td>
                        {showManual && row.manual !== undefined && (
                          <td className={`py-1 text-right ${getWinnerClass(row.manual, row.manualTie, row)}`}>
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

          {/* Separated Hard Violations (Rose) & Efficiency Tips (Sky) */}
          {activeSection === 'diagnostics' && (
            <section className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-1">
                <span className="font-semibold text-slate-200">Diagnostics</span>
                <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[9px] font-medium text-slate-300">
                  {displayPlan?.label ?? '—'}
                </span>
              </div>

              <div className="mb-2 flex flex-wrap items-center gap-1.5 text-[10px]">
                <span className="rounded border border-rose-500/40 bg-rose-500/20 px-1.5 py-0.5 font-semibold text-rose-300">
                  {violations.length} {violations.length === 1 ? 'Violation' : 'Violations'}
                </span>
                <span className="rounded border border-sky-500/40 bg-sky-500/20 px-1.5 py-0.5 font-semibold text-sky-300">
                  {tips.length} {tips.length === 1 ? 'Tip' : 'Tips'}
                </span>
                {autoSkippedCount > 0 && (
                  <span className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-slate-400">
                    {autoSkippedCount} Auto (unassigned)
                  </span>
                )}
              </div>

              {violations.length === 0 && tips.length === 0 ? (
                <div className="flex items-center gap-1.5 text-[11px] text-emerald-400">
                  <CheckCircle2 className="h-3.5 w-3.5" /> All clear — no violations or tips.
                </div>
              ) : (
                <div className="space-y-2">
                  {/* Hard Violations Subsection */}
                  {violations.length > 0 && (
                    <div>
                      <div className="mb-1 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-rose-300">
                        <ShieldAlert className="h-3 w-3 text-rose-400" />
                        <span>Hard Violations</span>
                      </div>
                      <div className="space-y-1.5 pr-0.5">
                        {violations.map((v, i) => (
                          <div
                            key={`v-${i}`}
                            className="rounded border border-rose-700/70 bg-rose-950/45 p-1.5 text-[10px] text-rose-100"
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
                            <p className="mt-0.5 leading-snug text-rose-100/90">{v.message}</p>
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
                    </div>
                  )}

                  {violations.length > 0 && tips.length > 0 && (
                    <div className="border-t border-slate-800/80" />
                  )}

                  {/* Efficiency Tips Subsection */}
                  {tips.length > 0 && (
                    <div>
                      <div className="mb-1 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-sky-300">
                        <Lightbulb className="h-3 w-3 text-sky-400" />
                        <span>Efficiency Tips</span>
                      </div>
                      <div className="space-y-1.5 pr-0.5">
                        {tips.map((w, i) => (
                          <div
                            key={`w-${i}`}
                            className="rounded border border-sky-700/60 bg-sky-950/35 p-1.5 text-[10px] text-sky-100"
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
                    </div>
                  )}
                </div>
              )}
            </section>
          )}

          {/* Conflict Detection & Resolution Log */}
          {activeSection === 'conflicts' && (
            <section className="flex min-h-[160px] flex-1 flex-col rounded-lg border border-slate-800 bg-slate-950/70 p-2.5">
              <div className="mb-1.5 flex items-center justify-between font-semibold text-slate-200">
                <span>Conflict Resolution Log ({conflicts.length})</span>
                <span className="text-[10px] font-normal text-slate-400">
                  {displayPlan?.label ?? ''}
                </span>
              </div>

              {conflicts.length === 0 ? (
                <p className="text-[11px] text-slate-500">No inter-drone conflicts detected.</p>
              ) : (
                <div className="flex-1 space-y-1.5 overflow-y-auto pr-0.5">
                  {conflicts.map((c) => (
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
          )}
        </div>
      )}

      {/* Persistent Vertical Sidebar Rail */}
      <nav
        aria-label="Analysis Panels"
        className="flex h-full w-11 shrink-0 flex-col items-center gap-1.5 bg-slate-950/90 py-2"
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeSection === item.id;
          return (
            <button
              key={item.id}
              onClick={() => toggleSection(item.id)}
              title={item.label}
              aria-label={item.label}
              className={`relative flex h-8 w-8 items-center justify-center rounded-md transition ${
                isActive
                  ? 'bg-sky-600 text-white shadow'
                  : 'text-slate-400 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <Icon className="h-4 w-4" />
              {item.badge !== undefined && item.badge > 0 && (
                <span
                  className={`absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 font-mono text-[9px] font-bold ${badgeClass(
                    item.badgeTone
                  )}`}
                >
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>
    </aside>
  );
}
