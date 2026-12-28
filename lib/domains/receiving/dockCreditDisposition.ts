import type { LotTx } from '@/lib/domains/inventory/lots';
import { upsertOpenCreditForDisposition } from '@/lib/domains/suppliers/receivingDispositionCredit';
import { supplierRecordStoreStamp } from '@/lib/domains/stores/supplierRecordStoreScope';

export async function createDockCreditDisposition(
  tx: LotTx,
  input: {
    externalLogId: string;
    itemName: string;
    casesReceived: number;
    caseCost: number;
    supplierId: string;
    actorId: string;
    storeId?: string | null;
  }
): Promise<{ dispositionId: string }> {
  const writeData = {
    itemName: input.itemName,
    casesReceived: input.casesReceived,
    caseCost: input.caseCost,
    reason: 'NOT_RECEIVED',
    supplierId: input.supplierId,
    status: 'PENDING_CREDIT',
    note: null,
    resolvedAt: null as Date | null,
  };

  const existing = await tx.receivingDisposition.findUnique({
    where: { externalLogId: input.externalLogId },
    select: { id: true },
  });
  const row = existing
    ? await tx.receivingDisposition.update({
        where: { id: existing.id },
        data: writeData,
      })
    : await tx.receivingDisposition.create({
        data: {
          externalLogId: input.externalLogId,
          ...writeData,
          ...supplierRecordStoreStamp(input.storeId ?? null),
        },
      });

  const amount = Number((input.casesReceived * input.caseCost).toFixed(2));
  if (amount > 0) {
    await upsertOpenCreditForDisposition({
      tx,
      dispositionId: row.id,
      supplierId: input.supplierId,
      amount,
      invoiceRef: input.externalLogId,
      actorId: input.actorId,
      storeId: input.storeId ?? null,
    });
  }

  return { dispositionId: row.id };
}