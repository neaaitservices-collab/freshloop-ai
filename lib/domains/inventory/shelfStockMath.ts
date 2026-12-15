/** Pure shelf/case math for client preview and server overrides (no Prisma). */

export type ShopperShelfSnapshot = {
  onHand: number;
  productionQty?: number;
  casePackSize: number;
};

/** Shopper-facing shelf units (retail floor + deli grab-and-go). Kitchen prep is excluded. */
export function shopperShelfUnits(
  level: Pick<ShopperShelfSnapshot, 'onHand' | 'productionQty'>
): number {
  return Number(((level.onHand ?? 0) + (level.productionQty ?? 0)).toFixed(4));
}

/** Shopper-facing case balance from shelf units ÷ current case pack size. */
export function shopperShelfCases(level: ShopperShelfSnapshot): number {
  const pack = level.casePackSize > 0 ? level.casePackSize : 1;
  return Number((shopperShelfUnits(level) / pack).toFixed(4));
}

/**
 * How a case-count override moves shopper-facing stock.
 * Adds land on the retail floor. Shrink comes off the floor first, then deli.
 */
export function planShelfAdjustment(input: {
  targetUnits: number;
  floorOnHand: number;
  deliOnHand: number;
}): { floorDelta: number; deliDelta: number } {
  const floor = Number(input.floorOnHand.toFixed(4));
  const deli = Number(input.deliOnHand.toFixed(4));
  const target = Number(input.targetUnits.toFixed(4));
  const delta = Number((target - (floor + deli)).toFixed(4));
  if (Math.abs(delta) < 0.0001) return { floorDelta: 0, deliDelta: 0 };
  if (delta > 0) return { floorDelta: delta, deliDelta: 0 };

  let remaining = Math.abs(delta);
  const floorTake = Number(Math.min(Math.max(0, floor), remaining).toFixed(4));
  remaining = Number((remaining - floorTake).toFixed(4));
  const deliTake = Number(Math.min(Math.max(0, deli), remaining).toFixed(4));
  return {
    floorDelta: Number((-floorTake).toFixed(4)),
    deliDelta: Number((-deliTake).toFixed(4)),
  };
}