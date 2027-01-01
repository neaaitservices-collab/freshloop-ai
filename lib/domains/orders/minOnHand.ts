/**
 * FreshLoop optional per-SKU minimum on hand, in sellable units.
 * Whole-case ordering stays the fallback when the unit minimum is blank.
 */
import { formatUnits } from '@/lib/domains/receiving/yieldPricing';

const DEFAULT_PAR_CASES = 2;
const MAX_MIN_ON_HAND_UNITS = 100_000;

export type MinOnHandParseResult =
  | { ok: true; value: number | null }
  | { ok: false; error: string };

export type MinOnHandOrder = {
  parCases: number;
  parUnits: number;
  onHandCases: number;
  low: boolean;
  orderCases: number;
  orderCost: number;
};

function normalizeParCasesLocal(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_PAR_CASES;
  return Math.max(0, Math.min(999, Math.round(value)));
}

function minOnHandActive(
  minOnHandUnits: number | null | undefined,
  casePackSize: number
): minOnHandUnits is number {
  return (
    minOnHandUnits != null &&
    Number.isFinite(minOnHandUnits) &&
    minOnHandUnits >= 0 &&
    casePackSize > 0
  );
}

export function parseMinOnHandUnitsInput(raw: string): MinOnHandParseResult {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: null };
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value < 0 || value > MAX_MIN_ON_HAND_UNITS) {
    return { ok: false, error: 'Minimum on hand must be a number from 0 to 100,000.' };
  }
  return { ok: true, value: Number(value.toFixed(2)) };
}

export function effectiveMinUnits(input: {
  minOnHandUnits?: number | null;
  parCases: number;
  casePackSize: number;
}): number {
  if (minOnHandActive(input.minOnHandUnits, input.casePackSize)) {
    return input.minOnHandUnits;
  }
  const pack = input.casePackSize > 0 ? input.casePackSize : 1;
  return input.parCases * pack;
}

function stockFromCasePar(input: {
  onHand: number;
  casePackSize: number;
  unitCost: number;
  parCases: number;
}): MinOnHandOrder {
  const casePackSize = input.casePackSize > 0 ? input.casePackSize : 1;
  const parCases = normalizeParCasesLocal(input.parCases);
  const onHand = Number(input.onHand.toFixed(2));
  const parUnits = parCases * casePackSize;
  const onHandCases = Number((onHand / casePackSize).toFixed(2));
  const low = onHand < parUnits;
  const orderCases = low ? Math.max(1, Math.ceil((parUnits - onHand) / casePackSize)) : 0;
  const unitCost = input.unitCost > 0 ? input.unitCost : 0;
  return {
    parCases,
    parUnits,
    onHandCases,
    low,
    orderCases,
    orderCost: Number((orderCases * casePackSize * unitCost).toFixed(2)),
  };
}

export function computeMinOnHandOrder(input: {
  onHand: number;
  minOnHandUnits?: number | null;
  casePackSize: number;
  unitCost: number;
  parCases: number;
}): MinOnHandOrder {
  if (!minOnHandActive(input.minOnHandUnits, input.casePackSize)) {
    return stockFromCasePar(input);
  }
  const casePackSize = input.casePackSize;
  const minOnHandUnits = input.minOnHandUnits;
  const parCases = normalizeParCasesLocal(input.parCases);
  const onHand = Number(input.onHand.toFixed(2));
  const onHandCases = Number((onHand / casePackSize).toFixed(2));
  const low = onHand < minOnHandUnits;
  const orderCases = low
    ? Math.max(1, Math.ceil((minOnHandUnits - onHand) / casePackSize))
    : 0;
  const unitCost = input.unitCost > 0 ? input.unitCost : 0;
  return {
    parCases,
    parUnits: minOnHandUnits,
    onHandCases,
    low,
    orderCases,
    orderCost: Number((orderCases * casePackSize * unitCost).toFixed(2)),
  };
}

export function minOnHandOrderHint(input: {
  minOnHandUnits: number | null | undefined;
  casePackSize: number;
  containerSingular: string;
  containerPlural: string;
  unitLabel: string;
}): string | null {
  const minOnHandUnits = input.minOnHandUnits;
  const casePackSize = input.casePackSize;
  if (
    minOnHandUnits == null ||
    !Number.isFinite(minOnHandUnits) ||
    minOnHandUnits <= 0 ||
    !Number.isFinite(casePackSize) ||
    casePackSize <= 0
  ) {
    return null;
  }
  const cases = Math.max(1, Math.ceil(minOnHandUnits / casePackSize));
  const noun = cases === 1 ? input.containerSingular : input.containerPlural;
  const units = cases * casePackSize;
  return `Orders ${formatUnits(cases)} ${noun} (${formatUnits(units)} ${input.unitLabel}) when on hand drops below ${formatUnits(minOnHandUnits)} ${input.unitLabel}`;
}
