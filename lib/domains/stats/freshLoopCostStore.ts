import 'server-only';

import { prisma } from '@/lib/db/prisma';
import { invalidateInventoryCaches } from '@/lib/domains/inventory/inventoryCache';
import {
  decodeStoreSettingName,
  encodeStoreSettingName,
  resolveFreshLoopMonthlyCost,
} from '@/lib/domains/executive/freshLoopMoney';
import { findLatestStoreSetting } from '@/lib/domains/stats/storeSettingSelect';

export async function saveFreshLoopMonthlyCost(cost: number): Promise<number> {
  const existing = await findLatestStoreSetting();
  if (!existing) {
    throw new Error('Save store settings before setting the FreshLoop monthly cost.');
  }
  const decoded = decodeStoreSettingName(existing.storeName);
  const normalized = resolveFreshLoopMonthlyCost(cost);
  await prisma.storeSetting.update({
    where: { id: existing.id },
    data: { storeName: encodeStoreSettingName(decoded.storeName, normalized) },
  });
  invalidateInventoryCaches();
  return normalized;
}
