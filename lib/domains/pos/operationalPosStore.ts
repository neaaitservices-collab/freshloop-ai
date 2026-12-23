import { prisma } from '@/lib/db/prisma';
import { callerStoreId } from '@/lib/domains/inventory/saleStoreScope';
import { getOperationalStoreForRequest } from '@/lib/domains/stores/operationalStoreScope';
import { isKnownStoreId } from '@/lib/domains/stores/activeStoreCookie';
import { squareOAuthStateCookie } from '@/lib/domains/pos/square/oauthState';

/** Admin POS routes: operational store in multi-store mode; otherwise legacy caller store. */
export async function posStoreIdForAdminRequest(): Promise<string> {
  const scope = await getOperationalStoreForRequest();
  if (!scope.multiStore) {
    return callerStoreId(prisma);
  }
  return scope.storeId;
}

export const posSquareOAuthStoreCookie = {
  name: 'pos_square_oauth_store',
  maxAgeSec: squareOAuthStateCookie.maxAgeSec,
};

export async function resolvePosOAuthStoreId(cookieStoreId: string | null | undefined): Promise<string> {
  if (cookieStoreId?.trim()) {
    const stores = await prisma.store.findMany({ select: { id: true } });
    const known = new Set(stores.map((s) => s.id));
    if (isKnownStoreId(cookieStoreId, known)) {
      return cookieStoreId.trim();
    }
  }
  return posStoreIdForAdminRequest();
}