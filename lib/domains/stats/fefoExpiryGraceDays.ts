import { prisma, prismaErrorCode } from '@/lib/db/prisma';
import type { OperationalStoreScope } from '@/lib/domains/stores/operationalStoreScope';
import { getOperationalStoreSettings } from '@/lib/domains/stores/storeSettingsForStore';

export const DEFAULT_FEFO_EXPIRY_GRACE_DAYS = 2;
export const MIN_FEFO_EXPIRY_GRACE_DAYS = 0;
export const MAX_FEFO_EXPIRY_GRACE_DAYS = 30;

export function normalizeFefoExpiryGraceDays(value: unknown): number {
  if (value == null || value === '') return DEFAULT_FEFO_EXPIRY_GRACE_DAYS;
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN;
  if (!Number.isFinite(parsed)) return DEFAULT_FEFO_EXPIRY_GRACE_DAYS;
  const rounded = Math.round(parsed);
  if (rounded < MIN_FEFO_EXPIRY_GRACE_DAYS) return MIN_FEFO_EXPIRY_GRACE_DAYS;
  if (rounded > MAX_FEFO_EXPIRY_GRACE_DAYS) return MAX_FEFO_EXPIRY_GRACE_DAYS;
  return rounded;
}

export function isMissingFefoExpiryGraceDaysColumn(error: unknown): boolean {
  const message = error instanceof Error ? error.message : '';
  if (!/fefo_expiry_grace_days|fefoExpiryGraceDays/.test(message)) return false;
  if (prismaErrorCode(error) === 'P2022') return true;
  return /does not exist|not available/i.test(message);
}

type FefoExpiryGraceDaysRow = { fefoExpiryGraceDays?: number | null } | null;

async function readStoredFefoExpiryGraceDays(): Promise<FefoExpiryGraceDaysRow> {
  return prisma.storeSetting.findFirst({
    orderBy: { updatedAt: 'desc' },
    select: { fefoExpiryGraceDays: true },
  });
}

export async function getFefoExpiryGraceDays(
  read: () => Promise<FefoExpiryGraceDaysRow> = readStoredFefoExpiryGraceDays,
  operationalScope?: OperationalStoreScope
): Promise<number> {
  const readFn =
    operationalScope?.multiStore === true
      ? async (): Promise<FefoExpiryGraceDaysRow> => {
          const row = await getOperationalStoreSettings(operationalScope);
          return row ? { fefoExpiryGraceDays: row.fefoExpiryGraceDays } : null;
        }
      : read;
  try {
    const row = await readFn();
    return normalizeFefoExpiryGraceDays(row?.fefoExpiryGraceDays);
  } catch (error) {
    if (isMissingFefoExpiryGraceDaysColumn(error)) return DEFAULT_FEFO_EXPIRY_GRACE_DAYS;
    throw error;
  }
}

type FefoExpiryGraceDaysWrite = (args: {
  where: { id: string };
  data: { fefoExpiryGraceDays: number };
  select: { id: true };
}) => Promise<{ id: string }>;

export async function saveFefoExpiryGraceDays(
  storeSettingId: string,
  value: number,
  write: FefoExpiryGraceDaysWrite = (args) => prisma.storeSetting.update(args)
): Promise<void> {
  try {
    await write({
      where: { id: storeSettingId },
      data: { fefoExpiryGraceDays: value },
      select: { id: true },
    });
  } catch (error) {
    if (isMissingFefoExpiryGraceDaysColumn(error)) {
      throw new Error(
        'FEFO expiration grace days needs the latest database update. Ask your admin to apply it.'
      );
    }
    throw error;
  }
}
