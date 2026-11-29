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

function Lamp({ on, tone }: { on: boolean; tone: 'red' | 'amber' | 'green' }) {
  const lit = {
    red: 'bg-rose-400 shadow-[0_0_8px_2px_rgba(248,113,113,0.65)]',
    amber: 'bg-amber-400 shadow-[0_0_8px_2px_rgba(251,191,36,0.65)]',
    green: 'bg-emerald-400 shadow-[0_0_8px_2px_rgba(52,211,153,0.65)]',
  } as const;
  const dim = {
    red: 'bg-rose-400/20',
    amber: 'bg-amber-400/20',
    green: 'bg-emerald-400/20',
  } as const;
  return <span className={cn('h-3.5 w-3.5 rounded-full', on ? lit[tone] : dim[tone])} />;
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

  return (
    <div
      className="flex items-start justify-between gap-3 border-t border-slate-800 py-3.5"
      aria-label={`Waste traffic light. ${status}. Sales waste goal ${goalText}.`}
    >
      <div>
        <p className="text-[13px] font-bold text-slate-300">Waste vs sales</p>
        <p className="pt-0.5 text-xs font-semibold text-slate-500">{status}</p>
      </div>
      <div className="flex items-center gap-2">
        <div
          className="flex items-center gap-1.5 rounded-full border border-slate-800 bg-black px-2 py-1"
          aria-hidden
        >
          <Lamp on={over} tone="red" />
          <Lamp on={false} tone="amber" />
          <Lamp on={onGoal} tone="green" />
        </div>
        <p className="text-[15px] font-black tracking-tight text-slate-50">
          {pending ? goalText : officialWastePctLabel(wastePct)} · {goalText}
        </p>
      </div>
    </div>
  );
}