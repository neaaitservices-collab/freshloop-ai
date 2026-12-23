'use client';

import React, { useMemo, useState } from 'react';
import { USDA_YIELD_PRESETS, findUsdaYieldPreset } from '@/lib/domains/catalog/usdaYieldPresets';
import {
  normalizeYieldPct,
  trimLossPct,
  trueEpUnitCost,
  yieldPctFromApEpWeights,
} from '@/lib/domains/manufacturing/yieldMath';
import { formatCad } from '@/lib/utils/money';

const CATEGORIES = ['Produce', 'Meat & Poultry', 'Kitchen'] as const;

export function PrepTrimYieldPanel({
  yieldPct,
  apUnitCost,
  onYieldPctChange,
  idPrefix = 'prep-trim-yield',
}: {
  yieldPct: number;
  apUnitCost: number;
  onYieldPctChange: (value: number) => void;
  idPrefix?: string;
}) {
  const usableYield = normalizeYieldPct(yieldPct);
  const [presetId, setPresetId] = useState('');
  const [weightsOpen, setWeightsOpen] = useState(false);
  const [apWeight, setApWeight] = useState('');
  const [epWeight, setEpWeight] = useState('');
  const [weightError, setWeightError] = useState<string | null>(null);
  const trueEpCost = trueEpUnitCost(apUnitCost, usableYield);
  const grouped = useMemo(
    () =>
      CATEGORIES.map((category) => ({
        category,
        presets: USDA_YIELD_PRESETS.filter((preset) => preset.category === category),
      })),
    []
  );

  return (
    <section className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/60 px-4 py-4">
      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
        PREP / TRIM YIELD (RECIPES & BOM)
      </p>
      <p className="text-[11px] leading-snug text-slate-500">
        Floor counts and unit cost stay in as-purchased (AP) weight. Recipes use this yield to
        convert edible portion (EP) need into AP deduction.
      </p>

      <label className="grid gap-1 text-xs font-bold text-slate-300">
        USDA Preset
        <select
          id={`${idPrefix}-preset`}
          value={presetId}
          onChange={(event) => {
            const nextId = event.target.value;
            setPresetId(nextId);
            const preset = findUsdaYieldPreset(nextId);
            if (preset) onYieldPctChange(preset.yieldPct);
          }}
          className="min-h-11 w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 text-xs font-medium text-slate-200 focus:border-emerald-500/50"
        >
          <option value="">Choose a USDA Handbook 102 preset</option>
          {grouped.map((group) => (
            <optgroup key={group.category} label={group.category}>
              {group.presets.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.label} · {preset.yieldPct}%
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-xs font-bold text-slate-300">
          Usable Yield %
          <input
            id={`${idPrefix}-yield-pct`}
            type="number"
            min={1}
            max={100}
            step={0.1}
            value={usableYield}
            onChange={(event) => {
              setPresetId('');
              onYieldPctChange(normalizeYieldPct(Number(event.target.value)));
            }}
            className="min-h-11 rounded-lg border border-slate-800 bg-slate-950 px-2.5 font-mono text-sm tabular-nums text-slate-100 focus:border-emerald-500/50"
          />
        </label>
        <div className="grid gap-1">
          <span className="text-xs font-bold text-slate-300">Trim Loss %</span>
          <p className="flex min-h-11 items-center rounded-lg border border-slate-800 bg-slate-950 px-2.5 font-mono text-sm font-black tabular-nums text-amber-200">
            {trimLossPct(usableYield)}%
          </p>
        </div>
      </div>

      <button
        type="button"
        onClick={() => setWeightsOpen((open) => !open)}
        className="min-h-11 text-left text-xs font-bold text-emerald-300"
      >
        Calculate from AP / EP weights
      </button>
      {weightsOpen ? (
        <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <label className="grid gap-1 text-xs font-bold text-slate-300">
            AP raw weight
            <input
              id={`${idPrefix}-ap-weight`}
              type="number"
              min={0}
              step="0.01"
              value={apWeight}
              onChange={(event) => setApWeight(event.target.value)}
              className="min-h-11 rounded-lg border border-slate-800 bg-slate-950 px-2.5 font-mono text-sm tabular-nums text-slate-100"
            />
          </label>
          <label className="grid gap-1 text-xs font-bold text-slate-300">
            EP trimmed weight
            <input
              id={`${idPrefix}-ep-weight`}
              type="number"
              min={0}
              step="0.01"
              value={epWeight}
              onChange={(event) => setEpWeight(event.target.value)}
              className="min-h-11 rounded-lg border border-slate-800 bg-slate-950 px-2.5 font-mono text-sm tabular-nums text-slate-100"
            />
          </label>
          <button
            type="button"
            onClick={() => {
              const next = yieldPctFromApEpWeights(Number(apWeight), Number(epWeight));
              if (next == null) {
                setWeightError('Enter AP and EP weights greater than 0, with EP not above AP.');
                return;
              }
              setWeightError(null);
              setPresetId('');
              onYieldPctChange(next);
            }}
            className="min-h-11 rounded-xl border border-emerald-800/50 bg-emerald-950/40 px-3 text-xs font-bold text-emerald-300"
          >
            Apply
          </button>
          {weightError ? (
            <p className="sm:col-span-3 text-[11px] font-semibold text-amber-200" role="alert">
              {weightError}
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-3">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
            UNIT COST (FLOOR / AP)
          </p>
          <p className="mt-1 font-mono text-sm font-black tabular-nums text-slate-100">
            {formatCad(apUnitCost)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-3">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
            TRUE EP COST (RECIPES)
          </p>
          <p className="mt-1 font-mono text-sm font-black tabular-nums text-emerald-300">
            {formatCad(trueEpCost)}
          </p>
        </div>
      </div>
    </section>
  );
}
