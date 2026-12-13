import { z } from 'zod';

export const ROTATION_MODES = ['FRESHNESS_WINDOW', 'EXPIRATION_DATE'] as const;
export type RotationMode = (typeof ROTATION_MODES)[number];

export const rotationModeSchema = z.enum(ROTATION_MODES);

export function normalizeRotationMode(value: unknown): RotationMode {
  const parsed = rotationModeSchema.safeParse(value);
  return parsed.success ? parsed.data : 'FRESHNESS_WINDOW';
}

function compareDatesNullsLast(a: Date | null, b: Date | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a.getTime() - b.getTime();
}

export function sortLotsForRotation<T extends { receivedAt: Date; expirationDate: Date | null }>(
  lots: readonly T[],
  mode: RotationMode
): T[] {
  const sorted = [...lots];
  if (mode === 'EXPIRATION_DATE') {
    sorted.sort((a, b) => {
      const byExpiry = compareDatesNullsLast(a.expirationDate, b.expirationDate);
      if (byExpiry !== 0) return byExpiry;
      return a.receivedAt.getTime() - b.receivedAt.getTime();
    });
    return sorted;
  }
  sorted.sort((a, b) => {
    const byReceived = a.receivedAt.getTime() - b.receivedAt.getTime();
    if (byReceived !== 0) return byReceived;
    return compareDatesNullsLast(a.expirationDate, b.expirationDate);
  });
  return sorted;
}

const MS_PER_DAY = 86_400_000;

export function effectiveLotDaysRemaining(input: {
  receivedAt: Date;
  expirationDate: Date | null;
  shelfLifeDays: number;
  mode: RotationMode;
  now?: Date;
}): number {
  const shelf = input.shelfLifeDays > 0 ? input.shelfLifeDays : 7;
  const now = input.now ?? new Date();
  if (input.mode === 'EXPIRATION_DATE') {
    if (input.expirationDate) {
      return Math.ceil((input.expirationDate.getTime() - now.getTime()) / MS_PER_DAY);
    }
    return Math.ceil(
      (input.receivedAt.getTime() + shelf * MS_PER_DAY - now.getTime()) / MS_PER_DAY
    );
  }
  return Math.ceil(
    (input.receivedAt.getTime() + shelf * MS_PER_DAY - now.getTime()) / MS_PER_DAY
  );
}