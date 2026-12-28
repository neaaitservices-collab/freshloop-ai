import { priceJumpGuardApplies } from '@/lib/domains/receiving/catalogItemPricing';
import { unitCostExceedsPriceChangeThreshold } from '@/lib/domains/receiving/receiveUnitMath';

/** Signed % change from prior receive case cost to invoice case cost. */
export function signedReceiveCaseCostChangePct(
  invoiceCaseCost: number,
  priorReceiveCaseCost: number
): number | null {
  if (!(priorReceiveCaseCost > 0) || !(invoiceCaseCost >= 0)) return null;
  return Number((((invoiceCaseCost - priorReceiveCaseCost) / priorReceiveCaseCost) * 100).toFixed(1));
}

export function isReceivePriceJump(input: {
  priorReceiveCaseCost: number | null | undefined;
  invoiceCaseCost: number;
  thresholdPct: number;
  createNew?: boolean;
}): boolean {
  if (input.createNew === true) return false;
  if (!priceJumpGuardApplies(input.priorReceiveCaseCost)) return false;
  return unitCostExceedsPriceChangeThreshold({
    newUnitCost: input.invoiceCaseCost,
    benchmarkUnitCost: input.priorReceiveCaseCost as number,
    thresholdPct: input.thresholdPct,
  });
}