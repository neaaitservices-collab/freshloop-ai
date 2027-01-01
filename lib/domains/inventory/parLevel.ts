import { computeMinOnHandOrder } from '@/lib/domains/orders/minOnHand';

export const DEFAULT_PAR_CASES = 2;

export function normalizeParCases(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_PAR_CASES;
  return Math.max(0, Math.min(999, Math.round(value)));
}

/** Effective par for a SKU: catalog value, or store default when unset/zero. */
export function resolveParCases(
  productParCases: number | null | undefined,
  storeDefaultParCases?: number | null
): number {
  const storeDefault = normalizeParCases(storeDefaultParCases ?? DEFAULT_PAR_CASES);
  if (productParCases === null || productParCases === undefined) return storeDefault;
  const normalized = normalizeParCases(productParCases);
  return normalized > 0 ? normalized : storeDefault;
}

export function stockFromPar(input: {
  onHand: number;
  casePackSize: number;
  unitCost: number;
  parCases: number;
  minOnHandUnits?: number | null;
}): {
  parCases: number;
  parUnits: number;
  onHandCases: number;
  low: boolean;
  orderCases: number;
  orderCost: number;
} {
  if (
    input.minOnHandUnits != null &&
    Number.isFinite(input.minOnHandUnits) &&
    input.minOnHandUnits >= 0 &&
    input.casePackSize > 0
  ) {
    return computeMinOnHandOrder({
      onHand: input.onHand,
      minOnHandUnits: input.minOnHandUnits,
      casePackSize: input.casePackSize,
      unitCost: input.unitCost,
      parCases: input.parCases,
    });
  }
  const casePackSize = input.casePackSize > 0 ? input.casePackSize : 1;
  const parCases = normalizeParCases(input.parCases);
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
