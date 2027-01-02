'use client';

import { formatCurrency } from '@/lib/domains/receiving/yieldPricing';
import { formatMarginPct } from '@/lib/domains/inventory/itemMargin';
import {
  bundleMarginBelowTarget,
  type BundleCatalogCardView,
} from '@/lib/domains/bundles/bundleCatalogView';
import { cn } from '@/lib/utils/cn';

export function BundleCatalogCard({
  bundle,
  onSelect,
}: {
  bundle: BundleCatalogCardView;
  onSelect: () => void;
}) {
  const marginLabel =
    bundle.costIncomplete || bundle.marginPct == null
      ? 'Cost incomplete'
      : formatMarginPct(bundle.marginPct);

  return (
    <button
      type="button"
      onClick={onSelect}
      className={cn(
        'w-full rounded-xl border border-slate-800/90 bg-slate-950/70 p-3 text-left transition hover:border-slate-700 hover:bg-slate-900/80 active:scale-[0.99]',
        !bundle.isActive && 'opacity-60'
      )}
    >
      <div className="flex min-w-0 items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <p className="truncate text-sm font-bold text-slate-100">{bundle.name}</p>
            <span className="shrink-0 rounded-md bg-purple-950/80 px-1.5 py-0.5 text-[10px] font-bold text-purple-300">
              BUNDLE
            </span>
            {!bundle.isActive ? (
              <span className="shrink-0 rounded-md bg-slate-800 px-1.5 py-0.5 text-[10px] font-bold text-slate-400">
                Inactive
              </span>
            ) : null}
          </div>
          <p className="truncate font-mono text-[11px] text-slate-500">{bundle.bundleSku}</p>
          <p className="mt-1 truncate text-[11px] text-slate-400">{bundle.partsSummary}</p>
        </div>
        <span
          className={cn(
            'shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-bold',
            bundle.linked ? 'bg-emerald-950/80 text-emerald-300' : 'bg-slate-800 text-slate-400'
          )}
        >
          {bundle.squareChip}
        </span>
      </div>

      <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-[11px]">
        <div className="min-w-0 sm:col-span-2">
          <dt className="text-[9px] font-bold uppercase tracking-wider text-slate-500">On hand</dt>
          <dd className="text-slate-300">Made to sell · parts come from stock</dd>
        </div>
        <div>
          <dt className="text-[9px] font-bold uppercase tracking-wider text-slate-500">Cost (parts)</dt>
          <dd className="font-mono tabular-nums text-slate-300">
            {bundle.costIncomplete || bundle.costTotal == null
              ? 'Cost incomplete'
              : formatCurrency(bundle.costTotal)}
          </dd>
        </div>
        <div>
          <dt className="text-[9px] font-bold uppercase tracking-wider text-slate-500">Price</dt>
          <dd className="font-mono tabular-nums text-slate-300">{formatCurrency(bundle.bundlePrice)}</dd>
        </div>
        <div>
          <dt className="text-[9px] font-bold uppercase tracking-wider text-slate-500">Margin</dt>
          {bundle.costIncomplete || bundle.marginPct == null ? (
            <dd className="text-slate-500">Cost incomplete</dd>
          ) : (
            <dd className="font-mono tabular-nums" title={marginLabel} aria-label={marginLabel}>
              <span
                className={
                  bundleMarginBelowTarget(bundle.marginPct) ? 'text-rose-300' : 'text-emerald-400'
                }
              >
                {formatMarginPct(bundle.marginPct)}
              </span>
            </dd>
          )}
        </div>
      </dl>
    </button>
  );
}
