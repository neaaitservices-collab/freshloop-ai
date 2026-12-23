import { apQtyFromEpQty, normalizeYieldPct } from '@/lib/domains/manufacturing/yieldMath';

/** BOM line subtitle: standard need, then on-hand at the prep location the batch consumes. */
export function formatBomIngredientNeedLine(input: {
  neededQty: number;
  unit: string;
  locationName: string;
  onHand: number;
  unitCost: number;
  epQty?: number;
  effectiveYieldPct?: number;
}): string {
  const cost = Number.isFinite(input.unitCost) ? input.unitCost.toFixed(2) : '0.00';
  const yieldPct = normalizeYieldPct(input.effectiveYieldPct);
  if (input.effectiveYieldPct != null && yieldPct < 100) {
    const epQty = input.epQty ?? input.neededQty;
    const apQty = apQtyFromEpQty(epQty, yieldPct);
    return `Need ${epQty} ${input.unit} (EP) → Deducts ${apQty} ${input.unit} (AP @ ${yieldPct}%) · On hand at ${input.locationName}: ${input.onHand} · $${cost}/unit`;
  }
  return `Needs ${input.neededQty} ${input.unit} · On hand at ${input.locationName}: ${input.onHand} · $${cost}/unit`;
}
