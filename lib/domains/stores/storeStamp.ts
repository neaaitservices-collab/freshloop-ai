import { cache } from 'react';
import { prisma } from '@/lib/db/prisma';
import { getActiveStoreForRequest, getDefaultStoreId } from '@/lib/domains/stores/activeStore';

const cachedWriteStoreId = cache(async (): Promise<string | null> => {
  try {
    const ctx = await getActiveStoreForRequest();
    if (ctx.storeId) return ctx.storeId;
    return getDefaultStoreId(prisma);
  } catch {
    return getDefaultStoreId(prisma);
  }
});

/** Active store for operational writes; never throws. */
export async function storeIdForWrite(): Promise<string | null> {
  try {
    return await cachedWriteStoreId();
  } catch {
    try {
      return await getDefaultStoreId(prisma);
    } catch {
      return null;
    }
  }
}