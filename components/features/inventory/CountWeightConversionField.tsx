'use client';

import React from 'react';
import { inverseFactor } from '@/lib/domains/inventory/countWeightConversion';
import { formatConversionFactor } from '@/lib/domains/receiving/units';

const INPUT =
  'min-h-11 w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 font-mono text-sm font-bold tabular-nums text-slate-200 outline-none transition focus:border-slate-500 focus:ring-1 focus:ring-slate-600';

export function CountWeightConversionField({
  id,
  packUnit,
  splitUnit,
  value,
  onChange,
}: {
  id: string;
  packUnit: string;
  splitUnit: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const parsed = Number(value);
  const inverse = inverseFactor(parsed);
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block min-w-0 space-y-1.5">
        <span className="block min-h-[15px] text-[10px] font-bold uppercase tracking-wider text-slate-400">
          1 {packUnit} =
        </span>
        <span className="flex min-w-0 items-center gap-2">
          <input
            id={id}
            type="number"
            inputMode="decimal"
            min="0"
            step="0.01"
            value={value}
            onChange={(event) => onChange(event.target.value)}
            className={INPUT}
          />
          <span className="shrink-0 text-sm font-bold text-slate-200">{splitUnit}</span>
        </span>
      </label>
      <p className="text-[11px] leading-snug text-slate-500">
        1 {splitUnit} = {inverse != null ? formatConversionFactor(inverse) : '—'} {packUnit}
      </p>
    </div>
  );
}
