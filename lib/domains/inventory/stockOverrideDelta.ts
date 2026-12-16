/** Physical count override: delta from unit ledger only (never case-column sums). */
export function computePhysicalCountOverride(input: {
  countedCases: number;
  currentShelfUnits: number;
  sellablePerCase: number;
}): {
  targetUnits: number;
  shelfDelta: number;
  currentCases: number;
} {
  const sellable = input.sellablePerCase > 0 ? input.sellablePerCase : 1;
  const currentShelfUnits = Number(input.currentShelfUnits.toFixed(4));
  const targetUnits = Number((input.countedCases * sellable).toFixed(4));
  const shelfDelta = Number((targetUnits - currentShelfUnits).toFixed(4));
  const currentCases = Number((currentShelfUnits / sellable).toFixed(4));
  return { targetUnits, shelfDelta, currentCases };
}