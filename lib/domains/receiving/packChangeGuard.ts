export type PackChangeChoice = 'keep_saved' | 'update_pack';

export const PACK_CHANGE_CONFIRMATION_REQUIRED_CODE = 'PACK_CHANGE_CONFIRMATION_REQUIRED';

export interface PackChangeMismatch {
  productId: string;
  productName: string;
  savedPackSize: number;
  incomingPackSize: number;
}

function positiveOr(value: number | null | undefined, fallback: number): number {
  return value != null && Number.isFinite(value) && value > 0 ? value : fallback;
}

function sellableUnits(
  packSize: number,
  splitFactor: number,
  multiplier: number
): number {
  if (!(packSize > 0) || !(splitFactor > 0) || !(multiplier > 0)) return 0;
  return (packSize * multiplier) / splitFactor;
}

export function detectPackSizeMismatch(input: {
  productId: string;
  productName: string;
  savedReceivePackSize?: number | null;
  savedCasePackSize?: number | null;
  savedSplitFactor?: number | null;
  savedYieldMultiplier?: number | null;
  incomingPackSize: number;
  incomingSplitFactor?: number | null;
  preserveCasePack?: boolean;
  createdInThisReceipt?: boolean;
}): PackChangeMismatch | null {
  if (input.createdInThisReceipt === true || input.preserveCasePack === true) return null;
  const savedPack =
    input.savedReceivePackSize != null && input.savedReceivePackSize > 0
      ? input.savedReceivePackSize
      : input.savedCasePackSize;
  if (savedPack == null || !(savedPack > 0)) return null;
  if (!Number.isFinite(input.incomingPackSize) || !(input.incomingPackSize > 0)) return null;
  const multiplier = positiveOr(input.savedYieldMultiplier, 1);
  const savedSellable = positiveOr(
    input.savedCasePackSize,
    sellableUnits(savedPack, positiveOr(input.savedSplitFactor, 1), multiplier)
  );
  const incomingSellable = sellableUnits(
    input.incomingPackSize,
    positiveOr(input.incomingSplitFactor, 1),
    multiplier
  );
  if (!(savedSellable > 0) || !(incomingSellable > 0)) return null;
  if (Math.abs(incomingSellable - savedSellable) <= 0.0001) return null;
  return {
    productId: input.productId,
    productName: input.productName,
    savedPackSize: savedPack,
    incomingPackSize: input.incomingPackSize,
  };
}

export function parsePackChangeChoice(value: unknown): PackChangeChoice | undefined {
  if (value === 'keep_saved' || value === 'update_pack') return value;
  return undefined;
}

/** True when a positive case cost divides down to $0.0000 at 4 decimal places. */
export function unitCostRoundsToZero(caseCost: number, unitCost: number): boolean {
  return caseCost > 0 && Number(unitCost.toFixed(4)) <= 0;
}
