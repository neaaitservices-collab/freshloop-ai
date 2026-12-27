import {
  normalizeRotationMode,
  type RotationMode,
} from '@/lib/domains/inventory/rotationMode';
import type { DepartmentShelfLifeDefaults } from '@/lib/domains/inventory/effectiveShelfLifeSettings';

/** Matches inventory backfill lots in `lots.ts` (sort after real expiries). */
export const SYNTHETIC_EXPIRATION = new Date(Date.UTC(9999, 11, 31));

export function isSyntheticExpiration(date: Date | null | undefined): boolean {
  return date != null && date.getUTCFullYear() >= 9999;
}

export function isLotExpired(
  lot: { expirationDate: Date | null },
  now: Date = new Date()
): boolean {
  return (
    lot.expirationDate !== null &&
    !isSyntheticExpiration(lot.expirationDate) &&
    lot.expirationDate.getTime() < now.getTime()
  );
}

export function prioritizeExpiredLotsFirst<
  T extends { expirationDate: Date | null; receivedAt: Date },
>(lots: readonly T[], now: Date = new Date()): T[] {
  const expired: T[] = [];
  const fresh: T[] = [];
  for (const lot of lots) {
    if (isLotExpired(lot, now)) expired.push(lot);
    else fresh.push(lot);
  }
  expired.sort((a, b) => {
    const aExp = a.expirationDate?.getTime() ?? 0;
    const bExp = b.expirationDate?.getTime() ?? 0;
    if (aExp !== bExp) return aExp - bExp;
    return a.receivedAt.getTime() - b.receivedAt.getTime();
  });
  return [...expired, ...fresh];
}

function parseDeptShelfDays(value: number | null | undefined): boolean {
  if (value === null || value === undefined) return false;
  const rounded = Math.round(value);
  return rounded >= 1 && rounded <= 365;
}

export function isDatedProduct(input: {
  rotationMode: string | null | undefined;
  shelfLifeDays: number | null | undefined;
  shelfLifeSetAt: Date | string | null | undefined;
  department: DepartmentShelfLifeDefaults | null | undefined;
  hasDatedOpenLot?: boolean;
}): boolean {
  if (normalizeRotationMode(input.rotationMode) === 'EXPIRATION_DATE') return true;
  if (input.shelfLifeSetAt != null && (input.shelfLifeDays ?? 0) > 0) return true;
  if (parseDeptShelfDays(input.department?.defaultShelfLifeDays ?? null)) return true;
  if (input.hasDatedOpenLot === true) return true;
  return false;
}

export function resolveRotationModeWithDatedRule(input: {
  rotationMode: string | null | undefined;
  rotationModeSetAt: Date | string | null | undefined;
  shelfLifeDays?: number | null;
  shelfLifeSetAt?: Date | string | null;
  department: DepartmentShelfLifeDefaults | null | undefined;
  hasDatedOpenLot?: boolean;
}): RotationMode {
  if (input.rotationModeSetAt != null) {
    return normalizeRotationMode(input.rotationMode);
  }
  if (input.department?.defaultRotationMode != null) {
    return normalizeRotationMode(input.department.defaultRotationMode);
  }
  if (
    isDatedProduct({
      rotationMode: input.rotationMode,
      shelfLifeDays: input.shelfLifeDays,
      shelfLifeSetAt: input.shelfLifeSetAt,
      department: input.department,
      hasDatedOpenLot: input.hasDatedOpenLot,
    })
  ) {
    return 'EXPIRATION_DATE';
  }
  return 'FRESHNESS_WINDOW';
}