import { randomUUID } from 'node:crypto';
import { prisma } from '@/lib/db/prisma';
import { storeIdForWrite } from '@/lib/domains/stores/storeStamp';
import type { OperationalStoreScope } from '@/lib/domains/stores/operationalStoreScope';
import {
  operationalStoreSql,
  operationalStoreWhere,
} from '@/lib/domains/stores/operationalStorePredicate';
import { resolveOperationalWriteStoreContext } from '@/lib/domains/stores/operationalWriteStoreScope';
import { PURCHASE_ORDER_OPEN_WINDOW_MS, purchaseOrderCycleIsOpen } from '@/components/features/orders/supplierMail';
import {
  coveredApprovedOrderIds,
  dedupePurchaseOrderLines,
  planPurchaseOrderSubmit,
  PURCHASE_ORDER_HISTORY_LIMIT,
  purchaseOrderRecipientBlock,
  dedupeSupplierIds,
  trimCoveredPurchaseOrder,
  type DurablePurchaseOrderStatus,
  type PurchaseOrderHistoryEntry,
  type PurchaseOrderLineRecord,
  type StoredPurchaseOrderStatus,
} from '@/lib/domains/orders/purchaseOrderSubmit';
import { Prisma } from '@prisma/client';
import { prismaErrorCode } from '@/lib/db/prismaErrorCode';

export interface PurchaseOrderOpenDraft {
  /** Required. A null id would not collide in the unique index, so a repeat open would not be detected. */
  supplierId: string;
  supplierName: string;
  toEmail: string;
  subject: string;
  body: string;
  lineKey: string;
  actorId: string | null;
  productIds?: readonly string[];
  lineQuantities?: Record<string, number>;
}

export type PurchaseOrderOpenResult =
  | { ok: true; id: string; openedAt: string }
  | { ok: false; id: string; openedAt: string };

export interface PurchaseOrderSubmitDraft {
  supplierId: string;
  supplierName: string;
  toEmail: string;
  subject: string;
  body: string;
  lineKey: string;
  productIds: readonly string[];
  actorId: string | null;
  status: DurablePurchaseOrderStatus;
  lineQuantities?: Record<string, number>;
}

export type PurchaseOrderSubmitResult =
  | {
      ok: true;
      id: string;
      status: StoredPurchaseOrderStatus;
      openedAt: string;
      updatedAt: string;
      duplicate: boolean;
      productIds: string[];
      lineKey: string;
      closedIds: string[];
    }
  | { ok: false; error: string };

const lineSelect = {
  id: true,
  createdAt: true,
  updatedAt: true,
  status: true,
  productIds: true,
  toEmail: true,
  cycleKey: true,
} as const;

type LineRow = {
  id: string;
  createdAt: Date;
  updatedAt: Date;
  status: StoredPurchaseOrderStatus;
  productIds: string[];
  toEmail: string;
  cycleKey: string;
};

type OrderTx = Prisma.TransactionClient;

function requiredSupplierId(supplierId: string): string {
  const id = typeof supplierId === 'string' ? supplierId.trim() : '';
  if (!id) throw new Error('supplierId is required.');
  return id;
}

function openData(draft: PurchaseOrderOpenDraft, supplierId: string) {
  return {
    supplierId,
    supplierName: draft.supplierName,
    toEmail: draft.toEmail,
    fromEmail: '',
    replyTo: null,
    subject: draft.subject,
    body: draft.body,
    lineKey: draft.lineKey,
    productIds: dedupePurchaseOrderLines(draft.productIds ?? []),
    lineQuantities: draft.lineQuantities ?? undefined,
    actorId: draft.actorId,
    status: 'OPENED' as const,
    providerId: null,
    error: null,
  };
}

function poQuantitiesJson(
  quantities: Record<string, number> | undefined
): Prisma.InputJsonValue | typeof Prisma.DbNull | undefined {
  if (!quantities || Object.keys(quantities).length === 0) return undefined;
  return quantities as Prisma.InputJsonValue;
}

async function lockLine(db: OrderTx, supplierId: string, lineKey: string) {
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${supplierId}), hashtext(${lineKey}))`;
}

async function latestReceipts(
  db: OrderTx,
  productIds: readonly string[],
  scope?: OperationalStoreScope
): Promise<Record<string, Date | null>> {
  const ids = [...new Set(productIds.map((id) => id.trim()).filter(Boolean))];
  const receipts: Record<string, Date | null> = {};
  if (ids.length === 0) return receipts;
  const storeFilter = operationalStoreWhere(scope);
  const groups = await db.inventoryTransaction.groupBy({
    by: ['productId'],
    where: {
      AND: [
        ...(storeFilter ? [storeFilter] : []),
        { productId: { in: ids }, transactionType: 'Receive' },
      ],
    },
    _max: { timestamp: true },
  });
  for (const group of groups) receipts[group.productId] = group._max.timestamp;
  return receipts;
}

async function findOpenCycle(
  db: OrderTx,
  supplierId: string,
  lineKey: string,
  productIds: readonly string[],
  now: Date,
  scope?: OperationalStoreScope
): Promise<LineRow | null> {
  const storeFilter = operationalStoreWhere(scope);
  const rows = await db.purchaseOrderEmail.findMany({
    where: {
      supplierId,
      lineKey,
      ...(storeFilter ?? {}),
    },
    orderBy: { updatedAt: 'desc' },
    select: lineSelect,
  });
  const receipts = await latestReceipts(
    db,
    [...productIds, ...rows.flatMap((row) => row.productIds)],
    scope
  );
  return (
    rows.find((row) => {
      // FreshLoop receive-against-order closes the cycle so a new order can start.
      if (row.status === 'RECEIVED' || row.status === 'PARTIALLY_RECEIVED') return false;
      return purchaseOrderCycleIsOpen({
        updatedAt: row.updatedAt,
        productIds: row.productIds.length > 0 ? row.productIds : productIds,
        now,
        lastReceiptAt: receipts,
      });
    }) ?? null
  );
}

/** The open cycle for this supplier and line key, using the server clock. */
export async function findOpenPurchaseOrder(
  supplierId: string,
  lineKey: string,
  productIds: readonly string[]
): Promise<{ id: string; createdAt: Date; status: StoredPurchaseOrderStatus } | null> {
  const { storeScope } = await resolveOperationalWriteStoreContext();
  const scope = storeScope?.multiStore ? storeScope : undefined;
  const open = await findOpenCycle(prisma, supplierId, lineKey, productIds, new Date(), scope);
  if (!open) return null;
  return { id: open.id, createdAt: open.createdAt, status: open.status };
}

/** Insert unless this supplier and lineKey already exist. A conflict does not throw. */
async function insertLine(
  db: OrderTx,
  data: Prisma.PurchaseOrderEmailCreateManyInput,
  writeStoreId?: string
): Promise<boolean> {
  const stamp =
    writeStoreId ?? (await storeIdForWrite()) ?? data.storeId ?? undefined;
  const row = { ...data, storeId: stamp };
  try {
    const created = await db.purchaseOrderEmail.createMany({
      data: [row],
      skipDuplicates: true,
    });
    return created.count === 1;
  } catch (error) {
    if (prismaErrorCode(error) !== 'P2022') throw error;
    const { lineQuantities: _omit, ...withoutQty } = row;
    const created = await db.purchaseOrderEmail.createMany({
      data: [withoutQty],
      skipDuplicates: true,
    });
    return created.count === 1;
  }
}

function asLineRecord(row: LineRow): PurchaseOrderLineRecord {
  return {
    id: row.id,
    status: row.status,
    productIds: row.productIds,
    toEmail: row.toEmail,
  };
}

async function insertCycle(
  db: OrderTx,
  data: Prisma.PurchaseOrderEmailCreateManyInput,
  writeStoreId?: string
): Promise<LineRow> {
  const cycleKey = typeof data.cycleKey === 'string' ? data.cycleKey : randomUUID();
  await insertLine(db, { ...data, cycleKey }, writeStoreId);
  const row = await db.purchaseOrderEmail.findFirst({
    where: { supplierId: data.supplierId, lineKey: data.lineKey, cycleKey },
    select: lineSelect,
  });
  if (!row) throw new Error('Purchase order could not be saved.');
  return row;
}

/** Record that this supplier's order was opened. A closed cycle does not block the next one. */
export async function recordPurchaseOrderOpen(
  draft: PurchaseOrderOpenDraft,
  reopen: boolean
): Promise<PurchaseOrderOpenResult> {
  const supplierId = requiredSupplierId(draft.supplierId);
  const data = openData(draft, supplierId);
  const { storeId: writeStoreId, storeScope } = await resolveOperationalWriteStoreContext();
  const scope = storeScope?.multiStore ? storeScope : undefined;
  const stampStoreId = scope ? writeStoreId : undefined;
  return prisma.$transaction(async (tx) => {
    await lockLine(tx, supplierId, draft.lineKey);
    const now = new Date();
    const existing = await findOpenCycle(tx, supplierId, draft.lineKey, data.productIds, now, scope);
    if (!existing) {
      const row = await insertCycle(tx, data, stampStoreId);
      return { ok: true, id: row.id, openedAt: row.createdAt.toISOString() };
    }
    // Approved is saved, not mailed. The first mailto of this cycle is still the first open.
    if (!reopen && existing.status !== 'APPROVED') {
      return { ok: false, id: existing.id, openedAt: existing.createdAt.toISOString() };
    }
    return { ok: true, id: existing.id, openedAt: existing.createdAt.toISOString() };
  });
}

function savedResult(
  row: {
    id: string;
    status: StoredPurchaseOrderStatus;
    createdAt: Date;
    updatedAt: Date;
    productIds: string[];
  },
  lineKey: string,
  duplicate: boolean,
  closedIds: string[]
): PurchaseOrderSubmitResult {
  return {
    ok: true,
    id: row.id,
    status: row.status,
    openedAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    duplicate,
    productIds: row.productIds,
    lineKey,
    closedIds,
  };
}

async function closeCoveredApproved(
  db: OrderTx,
  supplierId: string,
  sentProductIds: readonly string[],
  keepId: string,
  now: Date,
  scope?: OperationalStoreScope
): Promise<string[]> {
  const windowStart = new Date(now.getTime() - PURCHASE_ORDER_OPEN_WINDOW_MS);
  const storeFilter = operationalStoreWhere(scope);
  const approved = await db.purchaseOrderEmail.findMany({
    where: {
      supplierId,
      status: 'APPROVED',
      updatedAt: { gte: windowStart },
      id: { not: keepId },
      ...(storeFilter ?? {}),
    },
    select: {
      id: true,
      status: true,
      productIds: true,
      updatedAt: true,
      supplierName: true,
      body: true,
      lineKey: true,
    },
  });
  const receipts = await latestReceipts(db, approved.flatMap((row) => row.productIds), scope);
  const stillOpen = approved.filter((row) =>
    purchaseOrderCycleIsOpen({
      updatedAt: row.updatedAt,
      productIds: row.productIds,
      now,
      lastReceiptAt: receipts,
    })
  );
  const sent = new Set(dedupePurchaseOrderLines(sentProductIds));
  const fullIds = coveredApprovedOrderIds(stillOpen, sentProductIds);
  const closedIds: string[] = [];
  if (fullIds.length > 0) {
    await db.purchaseOrderEmail.updateMany({
      where: {
        id: { in: fullIds },
        status: 'APPROVED',
        updatedAt: { gte: windowStart },
        ...(storeFilter ?? {}),
      },
      data: { status: 'SENT' },
    });
    closedIds.push(...fullIds);
  }
  for (const row of stillOpen) {
    if (fullIds.includes(row.id)) continue;
    const lines = dedupePurchaseOrderLines(row.productIds);
    if (!lines.some((id) => sent.has(id))) continue;
    const trimmed = trimCoveredPurchaseOrder({
      supplier: row.supplierName,
      productIds: lines,
      body: row.body,
      sentProductIds,
    });
    if (!trimmed) continue;
    const sameLines = (left: readonly string[], right: readonly string[]) =>
      dedupePurchaseOrderLines(left).join('\n') === dedupePurchaseOrderLines(right).join('\n');
    const alreadyOpen = stillOpen.some(
      (other) =>
        other.id !== row.id &&
        !fullIds.includes(other.id) &&
        (other.lineKey === trimmed.lineKey || sameLines(other.productIds, trimmed.productIds))
    );
    if (alreadyOpen) {
      // The leftover products already have an open order. An empty Approved row would sit for the whole window.
      await db.purchaseOrderEmail.deleteMany({
        where: {
          id: row.id,
          status: 'APPROVED',
          updatedAt: { gte: windowStart },
          ...(storeFilter ?? {}),
        },
      });
      continue;
    }
    await db.purchaseOrderEmail.updateMany({
      where: {
        id: row.id,
        status: 'APPROVED',
        updatedAt: { gte: windowStart },
        ...(storeFilter ?? {}),
      },
      data: {
        productIds: trimmed.productIds,
        body: trimmed.body,
        lineKey: trimmed.lineKey,
        updatedAt: row.updatedAt,
      },
    });
  }
  return closedIds;
}

async function writePurchaseOrder(
  db: OrderTx,
  draft: PurchaseOrderSubmitDraft,
  supplierId: string,
  existing: LineRow | null,
  writeStoreId?: string
): Promise<PurchaseOrderSubmitResult> {
  const plan = planPurchaseOrderSubmit({
    requested: draft.status,
    toEmail: draft.toEmail,
    productIds: draft.productIds,
    existing: existing ? asLineRecord(existing) : null,
  });
  if (!plan.ok) return plan;

  if (!existing) {
    const row = await insertCycle(
      db,
      {
        supplierId,
        supplierName: draft.supplierName,
        toEmail: plan.decision.toEmail,
        fromEmail: '',
        replyTo: null,
        subject: draft.subject,
        body: draft.body,
        lineKey: draft.lineKey,
        productIds: plan.decision.productIds,
        lineQuantities: poQuantitiesJson(draft.lineQuantities),
        actorId: draft.actorId,
        status: plan.decision.status ?? draft.status,
        providerId: null,
        error: null,
        cycleKey: randomUUID(),
      },
      writeStoreId
    );
    return savedResult(row, draft.lineKey, false, []);
  }

  const statusChanged = plan.decision.status !== null && plan.decision.status !== existing.status;
  const linesChanged = existing.productIds.join('\n') !== plan.decision.productIds.join('\n');
  const emailChanged = plan.decision.status === 'SENT' && existing.toEmail !== plan.decision.toEmail;
  if (!statusChanged && !linesChanged && !emailChanged) {
    return savedResult(existing, draft.lineKey, true, []);
  }

  const lineQuantities = poQuantitiesJson(draft.lineQuantities);
  const data: Prisma.PurchaseOrderEmailUpdateManyMutationInput = {
    ...(statusChanged && plan.decision.status ? { status: plan.decision.status } : {}),
    ...(linesChanged ? { productIds: plan.decision.productIds } : {}),
    ...(emailChanged ? { toEmail: plan.decision.toEmail } : {}),
    ...(lineQuantities !== undefined ? { lineQuantities } : {}),
  };
  try {
    await db.purchaseOrderEmail.updateMany({
      where: { id: existing.id, status: { not: 'SENT' } },
      data,
    });
  } catch (error) {
    if (prismaErrorCode(error) !== 'P2022') throw error;
    const { lineQuantities: _drop, ...withoutQty } = data;
    await db.purchaseOrderEmail.updateMany({
      where: { id: existing.id, status: { not: 'SENT' } },
      data: withoutQty,
    });
  }
  const row = await db.purchaseOrderEmail.findUnique({
    where: { id: existing.id },
    select: lineSelect,
  });
  if (!row) throw new Error('Purchase order could not be saved.');
  return savedResult(row, draft.lineKey, true, []);
}

/** Save Approved or Sent for this supplier and lineKey. A repeat call updates that row. */
export async function submitPurchaseOrder(
  draft: PurchaseOrderSubmitDraft
): Promise<PurchaseOrderSubmitResult> {
  const supplierId = requiredSupplierId(draft.supplierId);
  const blocked = purchaseOrderRecipientBlock(draft.toEmail);
  if (blocked) return { ok: false, error: blocked };

  const { storeId: writeStoreId, storeScope } = await resolveOperationalWriteStoreContext();
  const scope = storeScope?.multiStore ? storeScope : undefined;
  const stampStoreId = scope ? writeStoreId : undefined;

  return prisma.$transaction(async (tx) => {
    await lockLine(tx, supplierId, draft.lineKey);
    const now = new Date();
    const existing = await findOpenCycle(tx, supplierId, draft.lineKey, draft.productIds, now, scope);
    const written = await writePurchaseOrder(tx, draft, supplierId, existing, stampStoreId);
    if (!written.ok || written.status !== 'SENT') return written;
    const closedIds = await closeCoveredApproved(
      tx,
      supplierId,
      written.productIds,
      written.id,
      now,
      scope
    );
    return { ...written, closedIds };
  });
}

type HistoryRow = {
  id: string;
  supplierId: string | null;
  supplierName: string;
  toEmail: string;
  subject: string;
  status: StoredPurchaseOrderStatus;
  lineKey: string;
  productIds: string[];
  createdAt: Date;
  updatedAt: Date;
};

/** At most 50 newest rows per supplier. One indexed lookup on (supplier_id, updated_at) per id. Repeated ids are ignored. */
export async function listPurchaseOrders(
  supplierIds: readonly string[],
  scope?: OperationalStoreScope
): Promise<PurchaseOrderHistoryEntry[]> {
  const ids = dedupeSupplierIds(supplierIds);
  if (ids.length === 0) return [];
  const { storeScope: writeScope } = await resolveOperationalWriteStoreContext();
  const effectiveScope =
    scope?.multiStore ? scope : writeScope?.multiStore ? writeScope : undefined;
  const storeSql = operationalStoreSql(effectiveScope, 'po');
  const rows = await prisma.$queryRaw<HistoryRow[]>`
    SELECT
      po.id,
      po.supplier_id AS "supplierId",
      po.supplier_name AS "supplierName",
      po.to_email AS "toEmail",
      po.subject,
      po.status::text AS status,
      po.line_key AS "lineKey",
      po.product_ids AS "productIds",
      po.created_at AS "createdAt",
      po.updated_at AS "updatedAt"
    FROM jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb) AS requested(supplier_id)
    CROSS JOIN LATERAL (
      SELECT
        id,
        supplier_id,
        supplier_name,
        to_email,
        subject,
        status,
        line_key,
        product_ids,
        created_at,
        updated_at
      FROM purchase_order_emails po
      WHERE po.supplier_id = requested.supplier_id
        ${storeSql}
      ORDER BY po.updated_at DESC
      LIMIT ${PURCHASE_ORDER_HISTORY_LIMIT}
    ) AS po
  `;
  const now = new Date();
  const receipts = await latestReceipts(
    prisma,
    rows.flatMap((row) => row.productIds),
    effectiveScope
  );
  return rows.map((row) => ({
    id: row.id,
    supplierId: row.supplierId,
    supplierName: row.supplierName,
    toEmail: row.toEmail,
    subject: row.subject,
    status: row.status,
    lineKey: row.lineKey,
    productIds: row.productIds,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    open:
      row.status !== 'RECEIVED' &&
      row.status !== 'PARTIALLY_RECEIVED' &&
      purchaseOrderCycleIsOpen({
        updatedAt: row.updatedAt,
        productIds: row.productIds,
        now,
        lastReceiptAt: receipts,
      }),
  }));
}
