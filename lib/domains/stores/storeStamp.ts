import { cache } from 'react';
import { prisma } from '@/lib/db/prisma';
import { getActiveStoreForRequest, getDefaultStoreId } from '@/lib/domains/stores/activeStore';
import { getSessionUser } from '@/lib/auth/session';
import { isKnownStoreId } from '@/lib/domains/stores/activeStoreCookie';

const cachedWriteStoreId = cache(async (): Promise<string | null> => {
  try {
    const ctx = await getActiveStoreForRequest();
    if (ctx.storeId) return ctx.storeId;
    return getDefaultStoreId(prisma);
  } catch {
    return getDefaultStoreId(prisma);
  }
});

const cachedStoreCount = cache(async (): Promise<number> => {
  try {
    return await prisma.store.count();
  } catch {
    return 0;
  }
});

/** Active store for operational writes; never throws. */
export async function storeIdForWrite(): Promise<string | null> {
  try {
    const count = await cachedStoreCount();
    if (count >= 2) {
      const sessionUser = await getSessionUser();
      if (sessionUser && sessionUser.role !== 'ADMIN') {
        const staff = await prisma.user.findUnique({
          where: { id: sessionUser.id },
          select: { storeId: true },
        });
        const stores = await prisma.store.findMany({ select: { id: true } });
        const knownIds = new Set(stores.map((s) => s.id));
        if (isKnownStoreId(staff?.storeId, knownIds)) {
          return staff!.storeId!.trim();
        }
      }
    }
    return await cachedWriteStoreId();
  } catch {
    try {
      return await getDefaultStoreId(prisma);
    } catch {
      return null;
    }
  }
}