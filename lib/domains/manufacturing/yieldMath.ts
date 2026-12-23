export const DEFAULT_YIELD_PCT = 100;
export const MIN_YIELD_PCT = 1;
export const MAX_YIELD_PCT = 100;

export function normalizeYieldPct(raw: number | null | undefined): number {
  if (raw == null || !Number.isFinite(raw) || raw <= 0) return DEFAULT_YIELD_PCT;
  const clamped = Math.min(MAX_YIELD_PCT, Math.max(MIN_YIELD_PCT, raw));
  return Number(clamped.toFixed(1));
}

export function trimLossPct(yieldPct: number | null | undefined): number {
  return Number((100 - normalizeYieldPct(yieldPct)).toFixed(1));
}

export function resolveEffectiveYieldPct(input: {
  catalogYieldPct?: number | null;
  lineYieldPctOverride?: number | null;
}): number {
  if (
    typeof input.lineYieldPctOverride === 'number' &&
    Number.isFinite(input.lineYieldPctOverride) &&
    input.lineYieldPctOverride > 0
  ) {
    return normalizeYieldPct(input.lineYieldPctOverride);
  }
  return normalizeYieldPct(input.catalogYieldPct);
}

export function apQtyFromEpQty(epQty: number, yieldPct: number | null | undefined): number {
  if (!(epQty > 0)) return 0;
  const y = normalizeYieldPct(yieldPct);
  if (y === 100) return epQty;
  return Number((epQty / (y / 100)).toFixed(6));
}

export function trueEpUnitCost(apUnitCost: number, yieldPct: number | null | undefined): number {
  if (!(apUnitCost > 0)) return 0;
  const y = normalizeYieldPct(yieldPct);
  if (y === 100) return apUnitCost;
  return Number((apUnitCost / (y / 100)).toFixed(4));
}

export function apLineCostFromEpQty(input: {
  epQty: number;
  apUnitCost: number;
  yieldPct?: number | null;
}): number {
  return apQtyFromEpQty(input.epQty, input.yieldPct) * Math.max(0, input.apUnitCost);
}

export function yieldPctFromApEpWeights(apWeight: number, epWeight: number): number | null {
  if (!Number.isFinite(apWeight) || !Number.isFinite(epWeight)) return null;
  if (!(apWeight > 0) || !(epWeight > 0) || epWeight > apWeight) return null;
  return normalizeYieldPct((epWeight / apWeight) * 100);
}
