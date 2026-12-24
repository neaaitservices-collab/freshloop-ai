import { prisma } from '@/lib/db/prisma';
import { PLATFORM_DEFAULTS } from '@/lib/domains/stats/platformSettingsDefaults';
import type { OperationalStoreScope } from '@/lib/domains/stores/operationalStoreScope';

export function isOperationalSettingsFallback(
  scope: OperationalStoreScope,
  row: { storeId: string | null } | null
): boolean {
  if (!scope.multiStore || scope.isDefaultStore) return false;
  return row == null || row.storeId !== scope.storeId;
}

export async function applyAdminSettingsStoreIdentity(
  scope: OperationalStoreScope,
  row: { storeId: string | null; storeName: string } | null,
  countReportEmail: string | null
): Promise<{ storeName: string; countReportEmail: string | null }> {
  const baseName = row?.storeName ?? PLATFORM_DEFAULTS.storeName;
  if (!isOperationalSettingsFallback(scope, row)) {
    return { storeName: baseName, countReportEmail };
  }
  const store = await prisma.store.findUnique({
    where: { id: scope.storeId },
    select: { name: true },
  });
  return {
    storeName: store?.name?.trim() || PLATFORM_DEFAULTS.storeName,
    countReportEmail: null,
  };
}