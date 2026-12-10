import type { CountLineView } from '@/lib/domains/inventory/countSessions/countSessionTypes';

export const COUNT_REASON_CODES = [
  'DAMAGE',
  'MISRECEIVE',
  'THEFT_SUSPECTED',
  'UNLOGGED_WASTE',
  'OTHER',
] as const;

export type CountReasonCode = (typeof COUNT_REASON_CODES)[number];

export function countLineVarianceUnits(line: {
  countedQty: number;
  expectedQtyAtCount: number | null;
  pendingVendorCredit: boolean;
}): number | null {
  if (line.pendingVendorCredit || line.expectedQtyAtCount == null) return null;
  return Number((line.countedQty - line.expectedQtyAtCount).toFixed(4));
}

export function countLineVarianceDollars(line: {
  countedQty: number;
  expectedQtyAtCount: number | null;
  unitCostAtCount: number;
  pendingVendorCredit: boolean;
}): number | null {
  const units = countLineVarianceUnits(line);
  if (units == null) return null;
  return Number((units * line.unitCostAtCount).toFixed(2));
}

export function shouldRequestRecount(input: {
  varianceUnits: number | null;
  varianceDollars: number | null;
  expectedQty: number | null;
  thresholdPct: number;
  thresholdCad: number;
}): boolean {
  if (input.varianceUnits == null || input.varianceDollars == null || input.expectedQty == null) {
    return false;
  }
  if (Math.abs(input.varianceDollars) >= input.thresholdCad) return true;
  if (input.expectedQty <= 0) {
    return Math.abs(input.varianceUnits) > 0;
  }
  const pct = (Math.abs(input.varianceUnits) / input.expectedQty) * 100;
  return pct >= input.thresholdPct;
}

export type CountReviewLine = CountLineView & {
  varianceUnits: number | null;
  varianceDollars: number | null;
  needsRecount: boolean;
};

export function buildCountReviewLines(
  lines: CountLineView[],
  thresholds: { thresholdPct: number; thresholdCad: number }
): CountReviewLine[] {
  return lines
    .map((line) => {
      const varianceUnits = countLineVarianceUnits(line);
      const varianceDollars = countLineVarianceDollars(line);
      const needsRecount = shouldRequestRecount({
        varianceUnits,
        varianceDollars,
        expectedQty: line.expectedQtyAtCount,
        thresholdPct: thresholds.thresholdPct,
        thresholdCad: thresholds.thresholdCad,
      });
      return { ...line, varianceUnits, varianceDollars, needsRecount };
    })
    .sort((left, right) => {
      const a = Math.abs(right.varianceDollars ?? 0);
      const b = Math.abs(left.varianceDollars ?? 0);
      return a - b;
    });
}