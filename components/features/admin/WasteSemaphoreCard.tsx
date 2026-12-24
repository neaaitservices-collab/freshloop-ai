'use client';

import { cn } from '@/lib/utils/cn';
import { officialWastePctLabel } from '@/lib/domains/stats/wasteKpi';

export function salesWasteStatus(
  wastePct: number | null,
  targetPct: number
): 'over' | 'on' {
  if (wastePct != null && wastePct > targetPct) return 'over';
  return 'on';
}

/** Waste % of sales vs the store setting goal (default 2.5%). */
export function WasteSalesGoalCard({
  wastePct,
  targetWastePct,
  pending = false,
}: {
  wastePct: number | null;
  targetWastePct: number;
  pending?: boolean;
}) {
  const over = !pending && salesWasteStatus(wastePct, targetWastePct) === 'over';
  const onGoal = !pending && !over && wastePct !== null;
  const status = pending ? 'Updating…' : over ? 'Over goal' : onGoal ? 'On goal' : '—';
  const goalText = `≤ ${targetWastePct}%`;

  const dotClass = pending || wastePct === null
    ? 'bg-slate-600'
    : over
      ? 'bg-rose-400'
      : 'bg-emerald-400';

  return (
    <div
      className="flex items-center justify-between gap-3 px-4 py-2.5"
      aria-label={`Waste traffic light. ${status}. Sales waste goal ${goalText}.`}
    >
      <p className="text-[13px] font-bold text-slate-300">Waste vs sales</p>
      <div className="flex shrink-0 items-center gap-2">
        <span className={cn('h-2.5 w-2.5 shrink-0 rounded-full', dotClass)} aria-hidden />
        {pending ? (
          <p className="text-sm font-bold text-slate-400">Updating…</p>
        ) : (
          <p className="text-sm font-black tabular-nums text-slate-50">
            {officialWastePctLabel(wastePct)}
          </p>
        )}
        <p className="text-xs font-semibold text-slate-500">goal {goalText}</p>
      </div>
    </div>
  );
}