'use client';

import React from 'react';
import type { UnitPickerOption } from '@/lib/domains/receiving/units';
import { CurrencyField, NumberField, UnitSelect } from '@/components/ui/YieldFields';

/** Catalog: Pack | Unit | Case price on row 1; Split | Into (+ unit price) below. */
export const YIELD_PACK_GRID_CLASS =
  'grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(5.75rem,7.25rem)_minmax(0,1fr)] sm:gap-x-3 sm:gap-y-4';

/** Receive: Pack · Unit · Split · Into — one aligned row on tablet+, 2×2 on phone. */
export const YIELD_PACK_FOUR_FIELD_GRID_CLASS =
  'grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-3 sm:items-end';

const DEFAULT_IDS = {
  packSize: 'pack-size',
  packUnit: 'pack-unit',
  caseFloor: 'case-floor-price',
  unitFloor: 'unit-floor-price',
  splitFactor: 'split-factor',
  multiplier: 'yield-multiplier',
  yieldInto: 'yield-into-unit',
} as const;

export function YieldPackInputs<U extends string>({
  packSize,
  splitFactor,
  multiplier,
  packUnit,
  yieldUnit,
  onPackSize,
  onSplitFactor,
  onMultiplier,
  onPackUnit,
  onYieldUnit,
  unitGroups,
  caseFloorPrice,
  onCaseFloorPrice,
  unitFloorPrice,
  onUnitFloorPrice,
  caseFloorReadOnly = false,
  unitFloorReadOnly = false,
  showCaseFloor = true,
  unitOptions,
  ids = DEFAULT_IDS,
  conversionField,
}: {
  unitOptions?: UnitPickerOption[];
  packSize: string;
  splitFactor: string;
  multiplier?: string;
  packUnit: U;
  yieldUnit: U;
  onPackSize: (value: string) => void;
  onSplitFactor: (value: string) => void;
  onMultiplier?: (value: string) => void;
  onPackUnit: (value: U) => void;
  onYieldUnit: (value: U) => void;
  unitGroups?: ReadonlyArray<{ label: string; options: ReadonlyArray<{ value: U; label: string }> }>;
  caseFloorPrice?: string;
  onCaseFloorPrice?: (value: string) => void;
  unitFloorPrice?: string;
  onUnitFloorPrice?: (value: string) => void;
  caseFloorReadOnly?: boolean;
  unitFloorReadOnly?: boolean;
  showCaseFloor?: boolean;
  ids?: Partial<Record<keyof typeof DEFAULT_IDS, string>>;
  conversionField?: {
    label: string;
    suffix: string;
    value: string;
    onChange: (value: string) => void;
  };
}) {
  const fieldIds = { ...DEFAULT_IDS, ...ids };
  const caseValue = caseFloorPrice ?? '';
  const unitValue = unitFloorPrice ?? '';
  const dualPrice = onUnitFloorPrice != null;
  const caseLabel = dualPrice ? 'Case price ($)' : 'Floor price';
  const fourFieldLayout = !showCaseFloor && !dualPrice;
  const fieldShell = 'block min-w-0 space-y-1.5';
  const intoLabel = unitGroups ? 'Split INTO' : 'Into';
  const multiplierField =
    conversionField != null ? (
      <label htmlFor={fieldIds.multiplier} className={fieldShell}>
        <span className="block min-h-[15px] text-[10px] font-bold uppercase tracking-wider text-slate-400">
          {conversionField.label}
        </span>
        <span className="flex min-w-0 items-center gap-2">
          <input
            id={fieldIds.multiplier}
            type="number"
            inputMode="decimal"
            min="0"
            step="any"
            value={conversionField.value}
            onChange={(event) => conversionField.onChange(event.target.value)}
            className="min-h-11 w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 font-mono text-sm font-bold tabular-nums text-slate-200 outline-none transition focus:border-slate-500 focus:ring-1 focus:ring-slate-600"
          />
          <span className="shrink-0 text-sm font-bold text-slate-200">{conversionField.suffix}</span>
        </span>
      </label>
    ) : onMultiplier != null ? (
      <NumberField
        id={fieldIds.multiplier}
        label="Multiply by"
        value={multiplier ?? '1'}
        onChange={onMultiplier}
        step="any"
        className={fieldShell}
      />
    ) : null;

  if (fourFieldLayout) {
    return (
      <div
        className={
          onMultiplier || conversionField
            ? 'grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5 lg:items-end'
            : YIELD_PACK_FOUR_FIELD_GRID_CLASS
        }
      >
        <NumberField
          id={fieldIds.packSize}
          label="Pack size"
          value={packSize}
          onChange={onPackSize}
          className={fieldShell}
        />
        <UnitSelect
          id={fieldIds.packUnit}
          label="Unit"
          aria-label="Pack size unit"
          value={packUnit}
          onChange={onPackUnit}
          groups={unitGroups}
          options={unitOptions}
        />
        {multiplierField}
        <NumberField
          id={fieldIds.splitFactor}
          label="Split factor"
          value={splitFactor}
          onChange={onSplitFactor}
          step="0.001"
          className={fieldShell}
        />
        <UnitSelect
          id={fieldIds.yieldInto}
          label={intoLabel}
          aria-label="Split INTO"
          value={yieldUnit}
          onChange={onYieldUnit}
          groups={unitGroups}
          options={unitOptions}
        />
      </div>
    );
  }

  return (
    <div className={YIELD_PACK_GRID_CLASS}>
      <NumberField
        id={fieldIds.packSize}
        label="Pack size"
        value={packSize}
        onChange={onPackSize}
        className={fieldShell}
      />
      <UnitSelect
        id={fieldIds.packUnit}
        label="Unit"
        aria-label="Pack size unit"
        value={packUnit}
        onChange={onPackUnit}
        groups={unitGroups}
        options={unitOptions}
      />
      {showCaseFloor ? (
        <CurrencyField
          id={fieldIds.caseFloor}
          label={caseLabel}
          value={caseValue}
          onChange={onCaseFloorPrice ?? (() => {})}
          readOnly={caseFloorReadOnly || !onCaseFloorPrice}
        />
      ) : null}

      {multiplierField}
      <NumberField
        id={fieldIds.splitFactor}
        label="Split factor"
        value={splitFactor}
        onChange={onSplitFactor}
        step="0.001"
        className={fieldShell}
      />
      <UnitSelect
        id={fieldIds.yieldInto}
        label={intoLabel}
        aria-label="Split INTO"
        value={yieldUnit}
        onChange={onYieldUnit}
        groups={unitGroups}
        options={unitOptions}
      />
      {dualPrice ? (
        <CurrencyField
          id={fieldIds.unitFloor}
          label="Unit price ($)"
          value={unitValue}
          onChange={onUnitFloorPrice}
          readOnly={unitFloorReadOnly}
        />
      ) : null}
    </div>
  );
}
