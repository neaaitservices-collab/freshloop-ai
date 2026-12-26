import { prisma } from '@/lib/db/prisma';
import type { ReceivingDispositionRow } from '@/lib/domains/receiving/receivingDisposition';
import type { LotTx } from '@/lib/domains/inventory/lots';
import { supplierRecordStoreStamp } from '@/lib/domains/stores/supplierRecordStoreScope';

async function dispositionStoreId(
  client: LotTx | typeof prisma,
  dispositionId: string,
  explicitStoreId?: string | null
): Promise<string | null> {
  if (explicitStoreId !== undefined) return explicitStoreId;
  const disposition = await client.receivingDisposition.findUnique({
    where: { id: dispositionId },
    select: { storeId: true },
  });
  return disposition?.storeId ?? null;
}

function storeMatch(storeId: string | null): { storeId: string } | { storeId: null } | Record<string, never> {
  if (storeId) return { storeId };
  return {};
}

export async function upsertOpenCreditForDisposition(input: {
  tx?: LotTx;
  dispositionId: string;
  supplierId: string | null;
  amount: number;
  invoiceRef: string | null;
  actorId: string;
  storeId?: string | null;
}): Promise<void> {
  if (!(input.amount > 0) || !input.supplierId) return;
  const client = input.tx ?? prisma;
  const storeId = await dispositionStoreId(client, input.dispositionId, input.storeId);
  const existing = await client.supplierActivity.findFirst({
    where: {
      supplierId: input.supplierId,
      type: 'CREDIT',
      reason: 'SHORT',
      note: { contains: input.dispositionId },
      ...storeMatch(storeId),
    },
  });
  if (existing) return;
  await client.supplierActivity.create({
    data: {
      supplierId: input.supplierId,
      type: 'CREDIT',
      source: 'MANUAL',
      amount: Number(input.amount.toFixed(2)),
      invoiceRef: input.invoiceRef,
      reason: 'SHORT',
      creditStatus: 'OPEN',
      note: `Auto credit for disposition ${input.dispositionId}`,
      actorId: input.actorId,
      ...supplierRecordStoreStamp(storeId),
    },
  });
}

export async function markCreditReceivedForDisposition(dispositionId: string): Promise<void> {
  const disposition = await prisma.receivingDisposition.findUnique({
    where: { id: dispositionId },
    select: { id: true, supplierId: true, externalLogId: true, storeId: true },
  });
  if (!disposition?.supplierId) return;
  await prisma.supplierActivity.updateMany({
    where: {
      supplierId: disposition.supplierId,
      type: 'CREDIT',
      creditStatus: 'OPEN',
      note: { contains: dispositionId },
      ...storeMatch(disposition.storeId),
    },
    data: { creditStatus: 'RECEIVED', resolvedAt: new Date() },
  });
}

export function dispositionCreditAmount(row: ReceivingDispositionRow): number {
  return Number((row.casesReceived * row.caseCost).toFixed(2));
}

export async function resolveDispositionFromCreditNote(note: string | null | undefined): Promise<void> {
  const value = note?.trim() ?? '';
  const match = /disposition\s+(\S+)/i.exec(value);
  if (!match?.[1]) return;
  const { resolveVendorCredit } = await import('@/lib/domains/receiving/receivingDisposition');
  await resolveVendorCredit(match[1]);
}
