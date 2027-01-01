export type PackChangeChoice = 'keep_saved' | 'update_pack';

export const PACK_CHANGE_CONFIRMATION_REQUIRED_CODE = 'PACK_CHANGE_CONFIRMATION_REQUIRED';

export interface PackChangeMismatch {
  productId: string;
  productName: string;
  savedPackSize: number;
  incomingPackSize: number;
}

export function detectPackSizeMismatch(input: {
  productId: string;
  productName: string;
  savedReceivePackSize?: number | null;
  savedCasePackSize?: number | null;
  incomingPackSize: number;
  preserveCasePack?: boolean;
  catalogCreateNew?: boolean;
}): PackChangeMismatch | null {
  if (input.catalogCreateNew === true || input.preserveCasePack === true) return null;
  const savedPack =
    input.savedReceivePackSize != null && input.savedReceivePackSize > 0
      ? input.savedReceivePackSize
      : input.savedCasePackSize;
  if (savedPack == null || !(savedPack > 0)) return null;
  if (!Number.isFinite(input.incomingPackSize) || !(input.incomingPackSize > 0)) return null;
  if (Math.abs(input.incomingPackSize - savedPack) <= 0.0001) return null;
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
