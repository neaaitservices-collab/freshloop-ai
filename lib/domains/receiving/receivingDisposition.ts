import type { Prisma } from '@prisma/client';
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
import type { OperationalStoreScope } from '@/lib/domains/stores/operationalStoreScope';
import {
  mergeSupplierRecordWhere,
  resolveSupplierRecordOperationalScope,
  storeIdForSupplierRecordWrite,
  supplierRecordOperationalWhere,
  supplierRecordOwnsRow,
  supplierRecordStoreStamp,
} from '@/lib/domains/stores/supplierRecordStoreScope';

export type ReceivingDispositionReason = 'NOT_RECEIVED' | 'REMOVED';
export type ReceivingDispositionStatus = 'PENDING_CREDIT' | 'RESOLVED';

export class ReceivingDispositionNotFoundError extends Error {
  readonly statusCode = 404;

  constructor() {
    super('Disposition not found.');
    this.name = 'ReceivingDispositionNotFoundError';
  }
}

function isUniqueConflict(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: string }).code === 'P2002'
  );
}

export interface ReceivingDispositionRow {
  id: string;
  externalLogId: string;
  itemName: string;
  casesReceived: number;
  caseCost: number;
  reason: ReceivingDispositionReason;
  status: ReceivingDispositionStatus;
  note: string | null;
  creditReason: string | null;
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
  creditReason: string | null;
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
    creditReason: row.creditReason,
    createdAt: row.createdAt.toISOString(),
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
  };
}

async function operationalScope(
  scope?: OperationalStoreScope
): Promise<OperationalStoreScope> {
  return scope ?? (await resolveSupplierRecordOperationalScope());
}

export async function listPendingVendorCredits(
  scope?: OperationalStoreScope
): Promise<ReceivingDispositionRow[]> {
  const resolved = await operationalScope(scope);
  const rows = await prisma.receivingDisposition.findMany({
    where: mergeSupplierRecordWhere<Prisma.ReceivingDispositionWhereInput>(
      { reason: 'NOT_RECEIVED', status: 'PENDING_CREDIT' },
      supplierRecordOperationalWhere(resolved)
    ),
    orderBy: { createdAt: 'desc' },
  });
  return rows.map(toRow);
}

export async function listHiddenReceivingLogIds(
  scope?: OperationalStoreScope
): Promise<string[]> {
  const resolved = await operationalScope(scope);
  const rows = await prisma.receivingDisposition.findMany({
    where: mergeSupplierRecordWhere<Prisma.ReceivingDispositionWhereInput>(
      {},
      supplierRecordOperationalWhere(resolved)
    ),
    select: { externalLogId: true },
  });
  return rows.map((r) => r.externalLogId);
}

export async function createReceivingDisposition(
  input: {
    externalLogId: string;
    itemName: string;
    casesReceived: number;
    caseCost: number;
    reason: ReceivingDispositionReason;
    supplierId?: string | null;
    note?: string | null;
    actorId?: string | null;
  },
  scope?: OperationalStoreScope
): Promise<ReceivingDispositionRow> {
  const isRemoved = input.reason === 'REMOVED';
  const supplierId =
    input.supplierId?.trim() ||
    (await resolveSupplierIdForProductName(input.itemName));
  const resolved = await operationalScope(scope);
  const storeId = scope?.storeId ?? (await storeIdForSupplierRecordWrite());
  const writeData = {
    itemName: input.itemName,
    casesReceived: input.casesReceived,
    caseCost: input.caseCost,
    reason: input.reason,
    supplierId,
    status: isRemoved ? 'RESOLVED' : 'PENDING_CREDIT',
    note: input.note ?? null,
    resolvedAt: isRemoved ? new Date() : null,
  };

  const rejectIfForeign = (rowStoreId: string | null) => {
    if (!supplierRecordOwnsRow(rowStoreId, resolved)) {
      throw new ReceivingDispositionNotFoundError();
    }
  };

  let row;
  try {
    row = await prisma.$transaction(async (tx) => {
      const existing = await tx.receivingDisposition.findUnique({
        where: { externalLogId: input.externalLogId },
        select: { id: true, storeId: true },
      });
      if (existing) {
        rejectIfForeign(existing.storeId);
        return tx.receivingDisposition.update({
          where: { id: existing.id },
          data: writeData,
        });
      }
      return tx.receivingDisposition.create({
        data: {
          externalLogId: input.externalLogId,
          ...writeData,
          ...supplierRecordStoreStamp(storeId),
        },
      });
    });
  } catch (error) {
    if (error instanceof ReceivingDispositionNotFoundError) throw error;
    if (!isUniqueConflict(error)) throw error;
    const raced = await prisma.receivingDisposition.findUnique({
      where: { externalLogId: input.externalLogId },
      select: { id: true, storeId: true },
    });
    if (!raced) throw error;
    rejectIfForeign(raced.storeId);
    row = await prisma.receivingDisposition.update({
      where: { id: raced.id },
      data: writeData,
    });
  }

  void recordReceivingDispositionAnalytics({
    dispositionId: row.id,
    supplierId,
    itemName: input.itemName,
    reason: input.reason,
    storeId: row.storeId,
  }).catch(() => undefined);
  const mapped = toRow(row);
  if (input.reason === 'NOT_RECEIVED' && supplierId) {
    await upsertOpenCreditForDisposition({
      dispositionId: row.id,
      supplierId,
      amount: dispositionCreditAmount(mapped),
      invoiceRef: row.externalLogId,
      actorId: input.actorId?.trim() || 'system',
      storeId: row.storeId,
    });
  }
  return mapped;
}

export async function resolveVendorCredit(
  id: string,
  scope?: OperationalStoreScope,
  creditReason?: string | null
): Promise<ReceivingDispositionRow | null> {
  try {
    const resolved = await operationalScope(scope);
    const existing = await prisma.receivingDisposition.findUnique({
      where: { id },
      select: { id: true, storeId: true },
    });
    if (!existing || !supplierRecordOwnsRow(existing.storeId, resolved)) {
      return null;
    }
    const reason = creditReason?.trim();
    const row = await prisma.receivingDisposition.update({
      where: { id },
      data: {
        status: 'RESOLVED',
        resolvedAt: new Date(),
        ...(reason ? { creditReason: reason } : {}),
      },
    });
    await markCreditReceivedForDisposition(id);
    return toRow(row);
  } catch {
    return null;
  }
}
