/** BOM line subtitle: standard need, then on-hand at the prep location the batch consumes. */
export function formatBomIngredientNeedLine(input: {
  neededQty: number;
  unit: string;
  locationName: string;
  onHand: number;
  unitCost: number;
}): string {
  const cost = Number.isFinite(input.unitCost) ? input.unitCost.toFixed(2) : '0.00';
  return `Needs ${input.neededQty} ${input.unit} · On hand at ${input.locationName}: ${input.onHand} · $${cost}/unit`;
}
