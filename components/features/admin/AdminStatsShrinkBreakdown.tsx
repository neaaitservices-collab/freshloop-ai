'use client';

import { formatStatsMoney } from '@/lib/domains/stats/adminStatsProfitability';
import type { AdminStatsShrinkBreakdown as ShrinkBreakdown } from '@/lib/domains/stats/adminStatsShrinkBreakdown';
import { formatStatsItemQty } from '@/lib/domains/stats/statsItemBreakdowns';

export function AdminStatsShrinkBreakdown({
  breakdown,
  panelId,
}: {
  breakdown: ShrinkBreakdown;
  panelId: string;
}) {
  const countDetail =
    breakdown.countLoss != null && breakdown.countGain != null
      ? `Count loss ${formatStatsMoney(breakdown.countLoss)} · Count gain ${formatStatsMoney(breakdown.countGain)}`
      : null;

  return (
    <div
      id={panelId}
      className="mt-1 mb-3 rounded-xl border border-slate-800 bg-slate-950/50 px-3 py-2"
    >
      <p className="pt-1 text-[11px] font-black uppercase tracking-wider text-slate-500">
        Discarded items
      </p>
      {breakdown.discards.length === 0 ? (
        <p className="py-2 text-sm text-slate-400">
          {!breakdown.itemDetailsAvailable && (breakdown.total ?? 0) > 0
            ? 'Item details unavailable'
            : 'No discards in this period.'}
        </p>
      ) : (
        <ul role="list" className="divide-y divide-slate-800">
          {breakdown.discards.map((item, index) => (
            <li
              key={`${item.id}-${index}`}
              className="flex min-h-11 items-start justify-between gap-3 py-2"
            >
              <div className="min-w-0">
                <p className="min-w-0 truncate text-sm font-semibold text-slate-200">{item.name}</p>
                <p className="text-xs font-semibold text-slate-500">
                  {formatStatsItemQty(item.qty, item.unit)}
                </p>
              </div>
              <p className="shrink-0 text-right text-sm font-bold tabular-nums text-slate-100">
                {formatStatsMoney(item.cost)}
              </p>
            </li>
          ))}
        </ul>
      )}

      <div className="flex items-start justify-between gap-3 border-t border-slate-800 py-2.5">
        <div className="min-w-0">
          <p className="text-[13px] font-bold text-slate-300">Scraps total</p>
          <p className="pt-0.5 text-xs font-semibold text-slate-500">Scrap buckets</p>
        </div>
        <p className="shrink-0 text-right text-sm font-bold tabular-nums text-slate-100">
          {formatStatsMoney(breakdown.scrapsTotal)}
        </p>
      </div>

      <div className="flex items-start justify-between gap-3 border-t border-slate-800 py-2.5">
        <div className="min-w-0">
          <p className="text-[13px] font-bold text-slate-300">Net count loss</p>
          {countDetail ? (
            <p className="pt-0.5 text-xs font-semibold text-slate-500">{countDetail}</p>
          ) : null}
        </div>
        <p className="shrink-0 text-right text-sm font-bold tabular-nums text-slate-100">
          {formatStatsMoney(breakdown.netCountLoss)}
        </p>
      </div>
    </div>
  );
}
