'use client';

import {
  caseCostChangeAccessibleLabel,
  computeCaseCostChange,
  formatPreviousCaseCost,
} from '@/lib/domains/inventory/caseCostChange';
import { cn } from '@/lib/utils/cn';

/** FreshLoop previous case cost, struck through beside the current CASE COST. */
export function PreviousCaseCost({
  current,
  previous,
}: {
  current: number | null;
  previous?: number | null;
}) {
  const change = computeCaseCostChange({
    currentCaseCost: current,
    previousCaseCost: previous ?? null,
  });
  if (change.kind === 'none') return null;
  const label = caseCostChangeAccessibleLabel(change);
  const up = change.kind === 'up';
  return (
    <span
      className={cn(
        'mb-0.5 whitespace-nowrap font-mono text-[10px] tabular-nums',
        up ? 'text-[#f87171]' : 'text-[#4ade80]'
      )}
      title={label}
      aria-label={label}
    >
      <span className="line-through">{formatPreviousCaseCost(change.previous)}</span>{' '}
      <span className="text-[7px]" aria-hidden>
        {up ? '▲' : '▼'}
      </span>
    </span>
  );
}
