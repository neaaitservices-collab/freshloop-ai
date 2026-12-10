import { prisma } from '@/lib/domains/inventory/ledger';
import { markCreditReceivedForDisposition } from '@/lib/domains/suppliers/receivingDispositionCredit';
import {
  recordReceivingDispositionAnalytics,
  resolveSupplierIdForProductName,
} from '@/lib/domains/suppliers/analyticsPersistence';
import {
  dispositionCreditAmount,
  upsertOpenCreditForDisposition,
} from '@/lib/domains/suppliers/receivingDispositionCredit';

export type ReceivingDispositionReason = 'NOT_RECEIVED' | 'REMOVED';
export type ReceivingDispositionStatus = 'PENDING_CREDIT' | 'RESOLVED';

export interface ReceivingDispositionRow {
  id: string;
  externalLogId: string;
  itemName: string;
  casesReceived: number;
  caseCost: number;
  reason: ReceivingDispositionReason;
  status: ReceivingDispositionStatus;
  note: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

function toRow(row: {
  id: string;
  externalLogId: string;
  itemName: string;
  casesReceived: number;
  caseCost: number;
  reason: string;
  status: string;
  note: string | null;
  createdAt: Date;
  resolvedAt: Date | null;
}): ReceivingDispositionRow {
  return {
    id: row.id,
    externalLogId: row.externalLogId,
    itemName: row.itemName,
    casesReceived: row.casesReceived,
    caseCost: row.caseCost,
    reason: row.reason as ReceivingDispositionReason,
    status: row.status as ReceivingDispositionStatus,
    note: row.note,
    createdAt: row.createdAt.toISOString(),
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
  };
}

export async function listPendingVendorCredits(): Promise<ReceivingDispositionRow[]> {
  const rows = await prisma.receivingDisposition.findMany({
    where: { reason: 'NOT_RECEIVED', status: 'PENDING_CREDIT' },
    orderBy: { createdAt: 'desc' },
  });
  return rows.map(toRow);
}

export async function listHiddenReceivingLogIds(): Promise<string[]> {
  const rows = await prisma.receivingDisposition.findMany({
    select: { externalLogId: true },
  });
  return rows.map((r) => r.externalLogId);
}

export async function createReceivingDisposition(input: {
  externalLogId: string;
  itemName: string;
  casesReceived: number;
  caseCost: number;
  reason: ReceivingDispositionReason;
  supplierId?: string | null;
  note?: string | null;
  actorId?: string | null;
}): Promise<ReceivingDispositionRow> {
  const isRemoved = input.reason === 'REMOVED';
  const supplierId =
    input.supplierId?.trim() ||
    (await resolveSupplierIdForProductName(input.itemName));
  const row = await prisma.receivingDisposition.upsert({
    where: { externalLogId: input.externalLogId },
    create: {
      externalLogId: input.externalLogId,
      itemName: input.itemName,
      casesReceived: input.casesReceived,
      caseCost: input.caseCost,
      reason: input.reason,
      supplierId,
      status: isRemoved ? 'RESOLVED' : 'PENDING_CREDIT',
      note: input.note ?? null,
      resolvedAt: isRemoved ? new Date() : null,
    },
    update: {
      itemName: input.itemName,
      casesReceived: input.casesReceived,
      caseCost: input.caseCost,
      reason: input.reason,
      supplierId,
      status: isRemoved ? 'RESOLVED' : 'PENDING_CREDIT',
      note: input.note ?? null,
      resolvedAt: isRemoved ? new Date() : null,
    },
  });
  void recordReceivingDispositionAnalytics({
    dispositionId: row.id,
    supplierId,
    itemName: input.itemName,
    reason: input.reason,
  }).catch(() => undefined);
  const mapped = toRow(row);
  if (input.reason === 'NOT_RECEIVED' && supplierId) {
    await upsertOpenCreditForDisposition({
      dispositionId: row.id,
      supplierId,
      amount: dispositionCreditAmount(mapped),
      invoiceRef: row.externalLogId,
      actorId: input.actorId?.trim() || 'system',
    });
  }
  return mapped;
}

export async function resolveVendorCredit(id: string): Promise<ReceivingDispositionRow | null> {
  try {
    const row = await prisma.receivingDisposition.update({
      where: { id },
      data: { status: 'RESOLVED', resolvedAt: new Date() },
    });
    await markCreditReceivedForDisposition(id);
    return toRow(row);
  } catch {
    return null;
  }
}
