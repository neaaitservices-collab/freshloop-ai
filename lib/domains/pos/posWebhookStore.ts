import type { Prisma } from '@prisma/client';
import { InventoryLedgerError } from '@/lib/domains/inventory/ledger';
import { posSaleIdempotencyKey } from '@/lib/domains/inventory/saleIdempotency';
import { operationalStoreWhere } from '@/lib/domains/stores/operationalStorePredicate';
import type { OperationalStoreScope } from '@/lib/domains/stores/operationalStoreScope';

type StoreLookup = {
  store: Prisma.TransactionClient['store'];
};

export type PosWebhookStoreContext = {
  storeId: string | undefined;
  storeScope: OperationalStoreScope | undefined;
};

/**
 * Optional webhook storeId. Omitted keeps today's default-store posting.
 * Provided ids must exist or the batch is rejected with 422.
 */
export async function resolvePosWebhookStore(
  db: StoreLookup,
  storeId: string | undefined
): Promise<PosWebhookStoreContext> {
  const trimmed = storeId?.trim();
  if (!trimmed) {
    return { storeId: undefined, storeScope: undefined };
  }

  const stores = await db.store.findMany({
    select: { id: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const known = stores.find((row) => row.id === trimmed);
  if (!known) {
    throw new InventoryLedgerError(
      'POS webhook storeId does not match an existing store.',
      'POS_WEBHOOK_STORE_NOT_FOUND',
      422
    );
  }

  const defaultStoreId = stores[0]?.id ?? trimmed;
  const multiStore = stores.length >= 2;
  return {
    storeId: trimmed,
    storeScope: multiStore
      ? {
          storeId: trimmed,
          defaultStoreId,
          isDefaultStore: trimmed === defaultStoreId,
          multiStore: true,
        }
      : undefined,
  };
}

export function posWebhookIdempotencyKey(externalRef: string, storeId: string | undefined): string {
  if (!storeId) return posSaleIdempotencyKey(externalRef);
  return `sale:pos:${storeId}:${externalRef.trim()}`;
}

export function posWebhookLockKey(externalRef: string, storeId: string | undefined): string {
  if (!storeId) return externalRef;
  return `${externalRef}:${storeId}`;
}

export function posWebhookReplayWhere(
  externalRef: string,
  storeScope: OperationalStoreScope | undefined
): Prisma.InventoryTransactionWhereInput {
  const storeFilter = operationalStoreWhere(storeScope);
  if (!storeFilter) return { referenceId: externalRef };
  return { AND: [{ referenceId: externalRef }, storeFilter] };
}
