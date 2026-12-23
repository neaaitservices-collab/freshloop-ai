'use client';

import React, { Suspense, useEffect, useMemo, useState, useTransition } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { InvoiceDateField } from '@/components/features/receive/InvoiceDateField';
import { capAdminDateBounds, resolveAdminDateRange } from '@/lib/domains/stats/adminDateRange';
import {
  ADMIN_DATE_PRESETS,
  torontoToday,
  type AdminDatePreset,
} from '@/lib/domains/stats/storeTime';
import {
  resolveDisplaySelection,
  settlePendingSelection,
} from '@/lib/domains/ui/adminPendingSelection';
import { statsRangeQuerySchema } from '@/lib/security/schemas/statsRange';
import { cn } from '@/lib/utils/cn';

const CHIP_LABELS: Record<AdminDatePreset, string> = {
  today: 'Today',
  last7: '7 days',
  last30: '30 days',
  last90: '90 days',
  mtd: 'Month to date',
};

/** Short chip text; MTD uses aria-label="Month to date" via CHIP_ARIA_LABELS. */
const CHIP_VISIBLE_LABELS: Record<AdminDatePreset, string> = {
  today: 'Today',
  last7: '7d',
  last30: '30d',
  last90: '90d',
  mtd: 'MTD',
};

const CHIP_ARIA_LABELS: Partial<Record<AdminDatePreset, string>> = {
  last7: '7 days',
  last30: '30 days',
  last90: '90 days',
  mtd: 'Month to date',
};

type DateChipSelection = AdminDatePreset | 'custom';

function isAdminChipPreset(
  preset: AdminDatePreset | string | null
): preset is AdminDatePreset {
  return (
    preset !== null && (ADMIN_DATE_PRESETS as readonly string[]).includes(preset as AdminDatePreset)
  );
}

function StatsDateFilter() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ from: string; to: string } | null>(null);
  const [pending, setPending] = useState<DateChipSelection | null>(null);
  const [isPending, startTransition] = useTransition();
  const presetParam = params.get('preset');
  const fromParam = params.get('from');
  const toParam = params.get('to');
  const resolved = useMemo(
    () => resolveAdminDateRange({ preset: presetParam, from: fromParam, to: toParam }),
    [presetParam, fromParam, toParam]
  );
  const custom = resolved.mode === 'custom';
  const committedSelection: DateChipSelection = custom
    ? 'custom'
    : isAdminChipPreset(resolved.preset)
      ? resolved.preset
      : 'mtd';
  const displayedSelection = resolveDisplaySelection(committedSelection, pending);
  const fromValue = draft?.from ?? resolved.from;
  const toValue = draft?.to ?? resolved.to;
  const storeToday = torontoToday();
  const chipGroupBusy = pending !== null && pending !== committedSelection;

  useEffect(() => {
    setPending((current) => settlePendingSelection(committedSelection, current));
  }, [committedSelection]);

  useEffect(() => {
    if (!isPending) {
      setPending((current) => settlePendingSelection(committedSelection, current));
    }
  }, [isPending, committedSelection]);

  const replace = (next: URLSearchParams) => {
    const query = next.toString();
    startTransition(() => {
      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
    });
  };

  const selectPreset = (id: AdminDatePreset) => {
    setError(null);
    setDraft(null);
    setPending(id);
    const next = new URLSearchParams(params.toString());
    next.delete('from');
    next.delete('to');
    next.set('preset', id);
    replace(next);
  };

  const selectCustom = () => {
    setError(null);
    setDraft(null);
    setPending('custom');
    const next = new URLSearchParams(params.toString());
    next.delete('preset');
    next.set('from', resolved.from);
    next.set('to', resolved.to);
    replace(next);
  };

  const commitCustom = (from: string, to: string) => {
    const capped = capAdminDateBounds(from, to);
    const parsed = statsRangeQuerySchema.safeParse({ from: capped.from, to: capped.to });
    if (!parsed.success) {
      setDraft({ from, to });
      setError(parsed.error.issues[0]?.message ?? 'Invalid date range.');
      setPending(null);
      return;
    }
    setError(null);
    setDraft(null);
    setPending('custom');
    const next = new URLSearchParams(params.toString());
    next.delete('preset');
    next.set('from', capped.from);
    next.set('to', capped.to);
    replace(next);
  };

  return (
    <div className="mt-3 space-y-2">
      <div
        className="flex flex-nowrap gap-1 rounded-xl border border-slate-800 bg-slate-950 p-0.5"
        role="group"
        aria-label="Stats range"
        aria-busy={chipGroupBusy}
      >
        {ADMIN_DATE_PRESETS.map((id) => {
          const active = displayedSelection === id;
          const showSpinner = pending === id && (isPending || pending !== committedSelection);
          return (
            <button
              key={id}
              type="button"
              aria-pressed={active}
              aria-label={CHIP_ARIA_LABELS[id]}
              onClick={() => selectPreset(id)}
              className={cn(
                'inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-black sm:flex-none sm:px-3',
                active ? 'bg-blue-900/70 text-blue-50' : 'text-slate-300 hover:bg-slate-800'
              )}
            >
              {CHIP_VISIBLE_LABELS[id]}
              {showSpinner ? (
                <Loader2 className="size-3.5 shrink-0 animate-spin opacity-80" aria-hidden />
              ) : null}
            </button>
          );
        })}
        <button
          type="button"
          aria-pressed={displayedSelection === 'custom'}
          onClick={selectCustom}
          className={cn(
            'inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-black sm:flex-none sm:px-3',
            displayedSelection === 'custom'
              ? 'bg-blue-900/70 text-blue-50'
              : 'text-slate-300 hover:bg-slate-800'
          )}
        >
          Custom
          {pending === 'custom' && (isPending || pending !== committedSelection) ? (
            <Loader2 className="size-3.5 shrink-0 animate-spin opacity-80" aria-hidden />
          ) : null}
        </button>
      </div>
      <p className="text-xs font-semibold text-slate-400">{resolved.label}</p>
      {custom ? (
        <div className="grid max-w-md grid-cols-2 gap-2">
          <InvoiceDateField
            label="From"
            value={fromValue}
            max={storeToday}
            onChange={(ymd) => commitCustom(ymd, toValue)}
          />
          <InvoiceDateField
            label="To"
            value={toValue}
            max={storeToday}
            onChange={(ymd) => commitCustom(fromValue, ymd)}
          />
        </div>
      ) : null}
      {error ? <p className="text-sm text-rose-300">{error}</p> : null}
    </div>
  );
}

export function AdminDateFilter() {
  return (
    <Suspense fallback={<div className="mt-3 h-16" aria-hidden />}>
      <StatsDateFilter />
    </Suspense>
  );
}