import {
  getOperationalStoreForRequest,
  type OperationalStoreScope,
} from '@/lib/domains/stores/operationalStoreScope';

/** Map a concrete store id into the operational filter shape (multi-store aware). */
export function scopeForStoreId(
  storeId: string,
  base: OperationalStoreScope
): OperationalStoreScope {
  if (!base.multiStore) {
    return base;
  }
  return {
    storeId,
    defaultStoreId: base.defaultStoreId,
    isDefaultStore: storeId === base.defaultStoreId,
    multiStore: true,
  };
}

export async function operationalScopeForStoreId(storeId: string): Promise<OperationalStoreScope> {
  const base = await getOperationalStoreForRequest();
  return scopeForStoreId(storeId, base);
}