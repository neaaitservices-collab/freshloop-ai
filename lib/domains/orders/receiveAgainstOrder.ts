import { Prisma, type UnitType } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { prismaErrorCode } from '@/lib/db/prismaErrorCode';
import { InventoryLedgerError } from '@/lib/domains/inventory/ledger';
import {
  normalizeProductPackFields,
  postReceipt,
} from '@/lib/domains/inventory/stock';
import type { LotTx } from '@/lib/domains/inventory/lots';
import { parseLegacyPoBodyQuantities } from '@/lib/domains/orders/openPoIncoming';
import { buildOrderInvoiceMatch, type OrderInvoiceMatch } from '@/lib/domains/orders/orderInvoiceMatch';
import {
  computeOrderReceiveStatus,
  isOpenOrderForReceiving,
  poCreditExternalLogId,
  poLineReceiptExternalLogId,
} from '@/lib/domains/orders/receiveAgainstOrderMath';
import { createDockCreditDisposition } from '@/lib/domains/receiving/dockCreditDisposition';
import { receivingDeliveryPayloadHash } from '@/lib/domains/receiving/deliveryIdentityHash';
import { draftPostingBlockers } from '@/lib/domains/receiving/invoiceOcrDraft';
import type { OcrDraftPayload } from '@/lib/domains/receiving/invoiceOcrCommit';
import { vendorInvoiceDuplicateKey } from '@/lib/domains/receiving/invoiceOcrCommit';
import { gateStoredOcrDraft } from '@/lib/domains/receiving/sampleReceivingGuard';
import type { OperationalStoreScope } from '@/lib/domains/stores/operationalStoreScope';
import { operationalStoreWhere } from '@/lib/domains/stores/operationalStorePredicate';
import { resolveOperationalWriteStoreContext } from '@/lib/domains/stores/operationalWriteStoreScope';
import { PURCHASE_ORDER_OPEN_WINDOW_MS } from '@/components/features/orders/supplierMail';

export const RECEIVE_AGAINST_ORDER_MIGRATION_PENDING =
  'Receive-against-order database migration is pending.';

export type OpenOrderLine = {
  productId: string;
  itemName: string;
  orderedCases: number;
  lastKnownCaseCost: number;
  packSize: number;
  splitFactor: number;
};

export type OpenOrderForReceiving = {
  id: string;
  supplierId: string | null;
  supplierName: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  itemCount: number;
  lines: OpenOrderLine[];
};

export type InvoiceMatchLineInput = {
  productId: string | null;
  itemName: string;
  invoicedCases: number;
  caseCost: number;
};

export type LinkedInvoiceInput = {
  vendorInvoiceId?: string;
  ocrDraftId?: string;
  invoiceNumber?: string;
  invoiceDate?: string;
  /** Ignored. FreshLoop derives invoice lines on the server. */
  invoiceLines?: InvoiceMatchLineInput[];
};

export type ConfirmOrderDeliveryInput = {
  purchaseOrderId: string;
  receivedLines: { productId: string; receivedCases: number }[];
  linkedInvoice?: LinkedInvoiceInput;
  actorId: string;
  actorIsManager?: boolean;
  manualReviewOverride?: boolean;
  closeWithoutInvoice?: boolean;
};

export type ConfirmOrderDeliveryResult = {
  alreadyPosted: boolean;
  postedCount: number;
  orderStatus: string;
  match: OrderInvoiceMatch;
  purchaseOrderId: string;
};

type OrderRow = {
  id: string;
  supplierId: string | null;
  supplierName: string;
  status: string;
  body: string;
  productIds: string[];
  lineQuantities: unknown;
  receivedQuantities: unknown;
  receivedAt: Date | null;
  receivedBy: string | null;
  linkedVendorInvoiceId: string | null;
  linkedInvoiceNumber: string | null;
  linkedInvoiceDate: string | null;
  linkedOcrDraftId: string | null;
  storeId: string | null;
  createdAt: Date;
  updatedAt: Date;
};

type ResolvedInvoice = {
  invoiceNumber: string | null;
  invoiceDate: string | null;
  vendorInvoiceId: string | null;
  ocrDraftId: string | null;
  supplierId: string | null;
  storeId: string | null;
  consumedAt: Date | null;
  alreadyPosted: boolean;
  lines: InvoiceMatchLineInput[];
};

const orderSelect = {
  id: true,
  supplierId: true,
  supplierName: true,
  status: true,
  body: true,
  productIds: true,
  lineQuantities: true,
  receivedQuantities: true,
  receivedAt: true,
  receivedBy: true,
  linkedVendorInvoiceId: true,
  linkedInvoiceNumber: true,
  linkedInvoiceDate: true,
  linkedOcrDraftId: true,
  storeId: true,
  createdAt: true,
  updatedAt: true,
} as const;

const TX_OPTIONS = { timeout: 60_000, maxWait: 10_000 } as const;

export function isReceiveAgainstOrderMigrationPending(error: unknown): boolean {
  if (prismaErrorCode(error) === 'P2022') return true;
  const message = error instanceof Error ? error.message : String(error);
  return (
    message.includes('received_at') ||
    message.includes('received_quantities') ||
    message.includes('linked_vendor_invoice_id') ||
    message.includes('linked_ocr_draft_id') ||
    message.includes('purchase_order_id')
  );
}

function migrationPendingError(): InventoryLedgerError {
  return new InventoryLedgerError(RECEIVE_AGAINST_ORDER_MIGRATION_PENDING, 'MIGRATION_PENDING', 503);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function readQuantityMap(value: unknown): Record<string, number> {
  const record = asRecord(value);
  if (!record) return {};
  const out: Record<string, number> = {};
  for (const [key, raw] of Object.entries(record)) {
    const id = key.trim();
    if (!id) continue;
    const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN;
    if (Number.isFinite(n) && n >= 0) out[id] = n;
  }
  return out;
}

function lastKnownCaseCost(product: {
  receiveCaseCost: number | null;
  standardCost: number | null;
  casePackSize: number | null;
}): number {
  if (product.receiveCaseCost != null && product.receiveCaseCost > 0) return product.receiveCaseCost;
  const unit = product.standardCost ?? 0;
  const pack = product.casePackSize && product.casePackSize > 0 ? product.casePackSize : 1;
  return Number((unit * pack).toFixed(4));
}

function retailUnitForProduct(unitType: UnitType): string {
  if (unitType === 'LBS') return 'lbs';
  if (unitType === 'KG') return 'kg';
  if (unitType === 'LITER') return 'L';
  if (unitType === 'ML') return 'ml';
  if (unitType === 'BUNCH') return 'bunch';
  if (unitType === 'CASE') return 'case';
  if (unitType === 'LOAF') return 'loaf';
  if (unitType === 'TUB') return 'tub';
  return 'units';
}

function orderedQuantities(
  order: { productIds: string[]; lineQuantities: unknown; body: string },
  productNames: ReadonlyMap<string, string>
): Record<string, number> {
  const stored = readQuantityMap(order.lineQuantities);
  if (order.lineQuantities != null && Object.keys(stored).length > 0) return stored;
  return parseLegacyPoBodyQuantities(order.body, order.productIds, productNames).quantities;
}

async function loadProducts(productIds: readonly string[], db: LotTx | typeof prisma = prisma) {
  const ids = [...new Set(productIds.map((id) => id.trim()).filter(Boolean))];
  if (ids.length === 0) return [];
  return db.product.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      name: true,
      receiveCaseCost: true,
      standardCost: true,
      casePackSize: true,
      receivePackSize: true,
      splitFactor: true,
      retailPrice: true,
      unitType: true,
    },
  });
}

function storeOwnsOrder(
  orderStoreId: string | null,
  scope: OperationalStoreScope | undefined
): boolean {
  if (!scope?.multiStore) return true;
  if (scope.isDefaultStore) return orderStoreId === scope.storeId || orderStoreId == null;
  return orderStoreId === scope.storeId;
}

function sameStore(left: string | null, right: string | null): boolean {
  if (!left || !right) return true;
  return left === right;
}

export function receiveAgainstOrderLockKeys(input: {
  purchaseOrderId?: string | null;
  draftId?: string | null;
  supplierId?: string | null;
  invoiceNumber?: string | null;
}): string[] {
  const keys = [
    input.purchaseOrderId?.trim() ? `po:${input.purchaseOrderId.trim()}` : '',
    input.draftId?.trim() ? `draft:${input.draftId.trim()}` : '',
    input.supplierId?.trim() && input.invoiceNumber?.trim()
      ? `inv:${input.supplierId.trim()}:${input.invoiceNumber.trim().toLowerCase()}`
      : '',
  ].filter(Boolean);
  return [...new Set(keys)].sort();
}

export async function lockReceiveAgainstOrderTx(
  tx: LotTx,
  input: {
    purchaseOrderId?: string | null;
    draftId?: string | null;
    supplierId?: string | null;
    invoiceNumber?: string | null;
  }
): Promise<void> {
  for (const key of receiveAgainstOrderLockKeys(input)) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`freshloop-rao:${key}`}))`;
  }
}

function asDraftPayload(value: unknown): OcrDraftPayload | null {
  const record = asRecord(value);
  if (!record || !Array.isArray(record.lines)) return null;
  const scanStatus =
    record.scanStatus === 'scanning' || record.scanStatus === 'ready' || record.scanStatus === 'failed'
      ? record.scanStatus
      : undefined;
  return {
    vendorName: typeof record.vendorName === 'string' ? record.vendorName : '',
    invoiceNumber: typeof record.invoiceNumber === 'string' ? record.invoiceNumber : '',
    invoiceDate: typeof record.invoiceDate === 'string' ? record.invoiceDate : '',
    invoiceDateNeedsConfirm: record.invoiceDateNeedsConfirm === true,
    invoiceDateConfirmReason:
      typeof record.invoiceDateConfirmReason === 'string' ? record.invoiceDateConfirmReason : undefined,
    totalAmount: typeof record.totalAmount === 'number' ? record.totalAmount : 0,
    departmentBreakdown:
      record.departmentBreakdown && typeof record.departmentBreakdown === 'object'
        ? (record.departmentBreakdown as Record<string, number>)
        : {},
    lines: record.lines as OcrDraftPayload['lines'],
    scanStatus,
    scanAudited: record.scanAudited === true,
    pageScanBlockers: Array.isArray(record.pageScanBlockers)
      ? record.pageScanBlockers.filter((row): row is string => typeof row === 'string')
      : undefined,
    pageScanReviewFlags: Array.isArray(record.pageScanReviewFlags)
      ? record.pageScanReviewFlags.filter((row): row is string => typeof row === 'string')
      : undefined,
  };
}

function linesFromDraftPayload(payload: OcrDraftPayload): InvoiceMatchLineInput[] {
  const lines: InvoiceMatchLineInput[] = [];
  for (const line of payload.lines) {
    const productId = line.product_id?.trim() ?? '';
    const itemName = line.line_name?.trim() || line.printed_name?.trim() || 'Invoice line';
    const pack = line.case_pack_size && line.case_pack_size > 0 ? line.case_pack_size : 1;
    const qty = Number.isFinite(line.quantity) ? line.quantity : 0;
    const cost = Number.isFinite(line.unit_cost) ? line.unit_cost : 0;
    const units = line.quantity_kind === 'units';
    lines.push({
      productId: productId || null,
      itemName,
      invoicedCases: units ? qty / pack : qty,
      caseCost: units ? cost * pack : cost,
    });
  }
  return lines;
}

function assertDraftGates(
  payload: OcrDraftPayload,
  actorIsManager: boolean,
  manualReviewOverride: boolean
) {
  const gate = gateStoredOcrDraft({
    expiresAt: new Date(Date.now() + 60_000),
    payload: { invoiceNumber: payload.invoiceNumber },
  });
  if (!gate.ok) {
    throw new InventoryLedgerError(gate.error, 'DRAFT_BLOCKED', gate.status);
  }
  const blockers = draftPostingBlockers(payload, {
    actorIsManager,
    manualReviewOverride: manualReviewOverride && actorIsManager,
  });
  if (blockers.length > 0) {
    throw new InventoryLedgerError(blockers[0] ?? 'This invoice cannot be posted.', 'DRAFT_BLOCKED', 409);
  }
}

async function findPostedVendorInvoice(
  db: LotTx,
  supplierId: string | null,
  invoiceNumber: string | null,
  order: OrderRow,
  scope?: OperationalStoreScope
): Promise<{ id: string; storeId: string | null; supplierId: string | null } | null> {
  if (!supplierId || !invoiceNumber) return null;
  const duplicate = vendorInvoiceDuplicateKey({
    supplierId,
    invoiceNumber,
    invoiceDate: new Date(),
  });
  if (duplicate.invoiceNumbers.length === 0) return null;
  const storeFilter = operationalStoreWhere(scope);
  const invoice = await db.vendorInvoice.findFirst({
    where: {
      supplierId,
      invoiceNumber: { in: duplicate.invoiceNumbers },
      ...(storeFilter ?? {}),
    },
    select: { id: true, storeId: true, supplierId: true },
  });
  if (!invoice) return null;
  if (!storeOwnsOrder(invoice.storeId, scope) || !sameStore(order.storeId, invoice.storeId)) {
    throw new InventoryLedgerError('That invoice was not found.', 'INVOICE_NOT_FOUND', 404);
  }
  if (invoice.supplierId && order.supplierId && invoice.supplierId !== order.supplierId) {
    throw new InventoryLedgerError(
      'That invoice belongs to a different supplier.',
      'SUPPLIER_MISMATCH',
      409
    );
  }
  return invoice;
}

async function assertInvoiceNotOnAnotherReceivedOrder(
  db: LotTx,
  order: OrderRow,
  invoiceNumber: string | null
) {
  if (!order.supplierId || !invoiceNumber) return;
  const duplicate = vendorInvoiceDuplicateKey({
    supplierId: order.supplierId,
    invoiceNumber,
    invoiceDate: new Date(),
  });
  const numbers = duplicate.invoiceNumbers.length ? duplicate.invoiceNumbers : [invoiceNumber];
  const other = await db.purchaseOrderEmail.findFirst({
    where: {
      id: { not: order.id },
      supplierId: order.supplierId,
      receivedAt: { not: null },
      linkedInvoiceNumber: { in: numbers },
    },
    select: { id: true },
  });
  if (other) {
    throw new InventoryLedgerError(
      'That invoice is already linked to another received order.',
      'INVOICE_LINK_CONFLICT',
      409
    );
  }
}

async function resolveDraftSupplierId(db: LotTx, vendorName: string): Promise<string | null> {
  const { matchSupplierByName } = await import('@/lib/domains/suppliers/supplierInvoiceMatch');
  const suppliers = await db.supplier.findMany({ select: { id: true, name: true } });
  const match = matchSupplierByName(vendorName, suppliers);
  return match.status === 'matched' ? match.supplier.id : null;
}

async function peekStoredInvoiceNumber(
  db: LotTx,
  linked: LinkedInvoiceInput | undefined
): Promise<string | null> {
  const draftId = linked?.ocrDraftId?.trim() ?? '';
  if (draftId) {
    const draft = await db.invoiceOcrDraft.findUnique({
      where: { id: draftId },
      select: { payload: true },
    });
    const payload = asDraftPayload(draft?.payload);
    return payload?.invoiceNumber.trim() || null;
  }
  const vendorInvoiceId = linked?.vendorInvoiceId?.trim() ?? '';
  if (!vendorInvoiceId) return null;
  const invoice = await db.vendorInvoice.findUnique({
    where: { id: vendorInvoiceId },
    select: { invoiceNumber: true },
  });
  return invoice?.invoiceNumber?.trim() || null;
}

async function readInvoiceLines(
  db: LotTx,
  linked: LinkedInvoiceInput | undefined,
  order: OrderRow,
  options: {
    forPosting: boolean;
    actorIsManager: boolean;
    manualReviewOverride: boolean;
    scope?: OperationalStoreScope;
  }
): Promise<ResolvedInvoice> {
  const empty: ResolvedInvoice = {
    invoiceNumber: null,
    invoiceDate: null,
    vendorInvoiceId: linked?.vendorInvoiceId?.trim() || null,
    ocrDraftId: linked?.ocrDraftId?.trim() || null,
    supplierId: order.supplierId,
    storeId: order.storeId,
    consumedAt: null,
    alreadyPosted: false,
    lines: [],
  };

  if (empty.ocrDraftId) {
    const draft = await db.invoiceOcrDraft.findUnique({
      where: { id: empty.ocrDraftId },
      select: { id: true, storeId: true, payload: true, consumedAt: true, expiresAt: true },
    });
    if (!draft) {
      throw new InventoryLedgerError('That invoice scan was not found.', 'DRAFT_NOT_FOUND', 404);
    }
    if (!storeOwnsOrder(draft.storeId, options.scope) || !sameStore(order.storeId, draft.storeId)) {
      throw new InventoryLedgerError('That invoice scan was not found.', 'DRAFT_NOT_FOUND', 404);
    }
    const payload = asDraftPayload(draft.payload);
    if (!payload) {
      throw new InventoryLedgerError('That invoice scan could not be read.', 'DRAFT_BLOCKED', 409);
    }
    const resolvedSupplierId = await resolveDraftSupplierId(db, payload.vendorName);
    if (order.supplierId && resolvedSupplierId && resolvedSupplierId !== order.supplierId) {
      throw new InventoryLedgerError(
        'That invoice belongs to a different supplier.',
        'SUPPLIER_MISMATCH',
        409
      );
    }
    if (order.supplierId && payload.vendorName.trim() && !resolvedSupplierId) {
      throw new InventoryLedgerError(
        'That invoice belongs to a different supplier.',
        'SUPPLIER_MISMATCH',
        409
      );
    }
    assertDraftGates(payload, options.actorIsManager, options.manualReviewOverride);
    const storedNumber = payload.invoiceNumber.trim() || null;
    await assertInvoiceNotOnAnotherReceivedOrder(db, order, storedNumber);
    if (options.forPosting && draft.consumedAt) {
      const posted = await findPostedVendorInvoice(db, order.supplierId, storedNumber, order, options.scope);
      if (!posted) {
        throw new InventoryLedgerError(
          'This invoice was already received. Stock was not posted again.',
          'INVOICE_ALREADY_POSTED',
          409
        );
      }
    }
    const posted = await findPostedVendorInvoice(db, order.supplierId, storedNumber, order, options.scope);
    return {
      invoiceNumber: storedNumber,
      invoiceDate: payload.invoiceDate.trim() || null,
      vendorInvoiceId: posted?.id || null,
      ocrDraftId: empty.ocrDraftId,
      supplierId: resolvedSupplierId ?? order.supplierId,
      storeId: draft.storeId,
      consumedAt: draft.consumedAt,
      alreadyPosted: Boolean(draft.consumedAt || posted),
      lines: linesFromDraftPayload(payload),
    };
  }

  if (empty.vendorInvoiceId) {
    const invoice = await db.vendorInvoice.findUnique({
      where: { id: empty.vendorInvoiceId },
      select: {
        id: true,
        supplierId: true,
        storeId: true,
        invoiceNumber: true,
        invoiceDate: true,
        invoiceLineItems: {
          select: {
            name: true,
            quantity: true,
            unit: true,
            unitCost: true,
            casePackSize: true,
          },
        },
      },
    });
    if (!invoice) {
      throw new InventoryLedgerError('That invoice was not found.', 'INVOICE_NOT_FOUND', 404);
    }
    if (!storeOwnsOrder(invoice.storeId, options.scope) || !sameStore(order.storeId, invoice.storeId)) {
      throw new InventoryLedgerError('That invoice was not found.', 'INVOICE_NOT_FOUND', 404);
    }
    if (invoice.supplierId && order.supplierId && invoice.supplierId !== order.supplierId) {
      throw new InventoryLedgerError(
        'That invoice belongs to a different supplier.',
        'SUPPLIER_MISMATCH',
        409
      );
    }
    const names = invoice.invoiceLineItems.map((line) => line.name.trim()).filter(Boolean);
    const products =
      names.length > 0
        ? await db.product.findMany({
            where: { name: { in: names, mode: 'insensitive' } },
            select: { id: true, name: true },
          })
        : [];
    const productIdByName = new Map(products.map((row) => [row.name.trim().toLowerCase(), row.id]));
    await assertInvoiceNotOnAnotherReceivedOrder(db, order, invoice.invoiceNumber);
    return {
      invoiceNumber: invoice.invoiceNumber,
      invoiceDate: invoice.invoiceDate.toISOString().slice(0, 10),
      vendorInvoiceId: invoice.id,
      ocrDraftId: empty.ocrDraftId,
      supplierId: invoice.supplierId,
      storeId: invoice.storeId,
      consumedAt: null,
      alreadyPosted: true,
      lines: invoice.invoiceLineItems.map((line) => {
        const pack = line.casePackSize && line.casePackSize > 0 ? line.casePackSize : 1;
        const unit = line.unit.trim().toLowerCase();
        const isCase = unit.includes('case');
        return {
          productId: productIdByName.get(line.name.trim().toLowerCase()) ?? null,
          itemName: line.name,
          invoicedCases: isCase ? line.quantity : line.quantity / pack,
          caseCost: isCase ? line.unitCost : line.unitCost * pack,
        };
      }),
    };
  }

  return empty;
}

async function buildMatchForOrder(
  db: LotTx,
  order: OrderRow,
  receivedMap: Record<string, number>,
  invoiceLines: InvoiceMatchLineInput[]
): Promise<OrderInvoiceMatch> {
  const products = await loadProducts(order.productIds, db);
  const names = new Map(products.map((row) => [row.id, row.name]));
  const ordered = orderedQuantities(order, names);
  const orderLines = order.productIds.map((productId) => {
    const product = products.find((row) => row.id === productId);
    return {
      productId,
      itemName: product?.name ?? productId,
      orderedCases: ordered[productId] ?? 0,
      receivedCases: receivedMap[productId] ?? 0,
      fallbackCaseCost: product ? lastKnownCaseCost(product) : 0,
    };
  });
  return buildOrderInvoiceMatch({ orderLines, invoiceLines });
}

async function assertInvoiceAvailable(db: LotTx, vendorInvoiceId: string, purchaseOrderId: string) {
  const linked = await db.purchaseOrderEmail.findFirst({
    where: { linkedVendorInvoiceId: vendorInvoiceId },
    select: { id: true },
  });
  if (linked && linked.id !== purchaseOrderId) {
    throw new InventoryLedgerError(
      'That invoice is already linked to another order.',
      'INVOICE_LINK_CONFLICT',
      409
    );
  }
}

async function assertDraftAvailable(db: LotTx, draftId: string, purchaseOrderId: string) {
  const linked = await db.purchaseOrderEmail.findFirst({
    where: { linkedOcrDraftId: draftId },
    select: { id: true },
  });
  if (linked && linked.id !== purchaseOrderId) {
    throw new InventoryLedgerError(
      'That invoice scan is already linked to another order.',
      'INVOICE_LINK_CONFLICT',
      409
    );
  }
}

export async function listOpenOrdersForSupplier(
  supplierId: string,
  scope?: OperationalStoreScope
): Promise<{ orders: OpenOrderForReceiving[]; migrationPending: boolean }> {
  const id = supplierId.trim();
  if (!id) return { orders: [], migrationPending: false };
  const now = new Date();
  const windowStart = new Date(now.getTime() - PURCHASE_ORDER_OPEN_WINDOW_MS);
  const storeFilter = operationalStoreWhere(scope);
  try {
    const rows = await prisma.purchaseOrderEmail.findMany({
      where: {
        supplierId: id,
        status: { in: ['SENT', 'OPENED', 'APPROVED'] },
        receivedAt: null,
        updatedAt: { gte: windowStart },
        ...(storeFilter ?? {}),
      },
      orderBy: { updatedAt: 'desc' },
      select: {
        id: true,
        supplierId: true,
        supplierName: true,
        status: true,
        body: true,
        productIds: true,
        lineQuantities: true,
        receivedAt: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    const openRows = rows.filter((row) =>
      isOpenOrderForReceiving(
        { status: row.status, receivedAt: row.receivedAt, updatedAt: row.updatedAt },
        now
      )
    );
    const productIds = [...new Set(openRows.flatMap((row) => row.productIds))];
    const products = await loadProducts(productIds);
    const names = new Map(products.map((row) => [row.id, row.name]));
    const orders: OpenOrderForReceiving[] = openRows.map((row) => {
      const quantities = orderedQuantities(row, names);
      const lines: OpenOrderLine[] = row.productIds.map((productId) => {
        const product = products.find((item) => item.id === productId);
        const pack = normalizeProductPackFields({
          receivePackSize: product?.receivePackSize,
          splitFactor: product?.splitFactor,
          casePackSize: product?.casePackSize,
        });
        return {
          productId,
          itemName: product?.name ?? productId,
          orderedCases: quantities[productId] ?? 0,
          lastKnownCaseCost: product ? lastKnownCaseCost(product) : 0,
          packSize: pack.receivePackSize,
          splitFactor: pack.splitFactor,
        };
      });
      return {
        id: row.id,
        supplierId: row.supplierId,
        supplierName: row.supplierName,
        status: row.status,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
        itemCount: lines.length,
        lines,
      };
    });
    return { orders, migrationPending: false };
  } catch (error) {
    if (isReceiveAgainstOrderMigrationPending(error)) {
      return { orders: [], migrationPending: true };
    }
    throw error;
  }
}

async function postReceivedLines(
  tx: LotTx,
  input: {
    order: OrderRow;
    receivedMap: Record<string, number>;
    match: OrderInvoiceMatch;
    actorId: string;
  }
): Promise<number> {
  const products = await loadProducts(input.order.productIds, tx);
  let postedCount = 0;
  for (const productId of input.order.productIds) {
    const receivedCases = input.receivedMap[productId] ?? 0;
    if (!(receivedCases > 0)) continue;
    const product = products.find((row) => row.id === productId);
    if (!product) {
      throw new InventoryLedgerError(`Product ${productId} was not found.`, 'PRODUCT_NOT_FOUND', 400);
    }
    const matchRow = input.match.rows.find((row) => row.productId === productId);
    const caseCost =
      matchRow && matchRow.effectiveCaseCost > 0
        ? matchRow.effectiveCaseCost
        : lastKnownCaseCost(product);
    const pack = normalizeProductPackFields({
      receivePackSize: product.receivePackSize,
      splitFactor: product.splitFactor,
      casePackSize: product.casePackSize,
    });
    const externalLogId = poLineReceiptExternalLogId(input.order.id, productId);
    const payloadHash = receivingDeliveryPayloadHash({
      itemName: product.name,
      productId,
      casesReceived: receivedCases,
      caseCost,
      packSize: pack.receivePackSize,
      splitFactor: pack.splitFactor,
    });
    const posted = await postReceipt(
      {
        itemName: product.name,
        productId,
        casesReceived: receivedCases,
        caseCost,
        packSize: pack.receivePackSize,
        splitFactor: pack.splitFactor,
        retailPrice: product.retailPrice && product.retailPrice > 0 ? product.retailPrice : 0,
        retailUnit: retailUnitForProduct(product.unitType),
        staffId: input.actorId,
        supplier: input.order.supplierName,
        externalLogId,
        delivery: { payloadHash, productId },
      },
      tx
    );
    if (!posted.posted) {
      throw new InventoryLedgerError(posted.reason, 'RECEIPT_SKIPPED', 400);
    }
    await tx.receivingDelivery.update({
      where: { id: externalLogId },
      data: { purchaseOrderId: input.order.id },
      select: { id: true },
    });
    postedCount += 1;
  }
  return postedCount;
}

async function persistLinkAndReceipt(
  tx: LotTx,
  input: {
    order: OrderRow;
    receivedMap: Record<string, number>;
    orderStatus: 'RECEIVED' | 'PARTIALLY_RECEIVED';
    actorId: string;
    invoice: ResolvedInvoice;
    markReceived: boolean;
    consumeDraft: boolean;
  }
) {
  if (input.invoice.vendorInvoiceId) {
    await assertInvoiceAvailable(tx, input.invoice.vendorInvoiceId, input.order.id);
  }
  if (input.invoice.ocrDraftId) {
    await assertDraftAvailable(tx, input.invoice.ocrDraftId, input.order.id);
  }
  const data: Prisma.PurchaseOrderEmailUpdateInput = {
    receivedQuantities: input.receivedMap as Prisma.InputJsonValue,
    linkedInvoiceNumber: input.invoice.invoiceNumber,
    linkedInvoiceDate: input.invoice.invoiceDate,
    linkedOcrDraftId: input.invoice.ocrDraftId,
  };
  if (input.markReceived) {
    data.status = input.orderStatus;
    data.receivedAt = input.order.receivedAt ?? new Date();
    data.receivedBy = input.actorId;
  }
  if (input.invoice.vendorInvoiceId) {
    data.linkedVendorInvoice = { connect: { id: input.invoice.vendorInvoiceId } };
  }
  try {
    await tx.purchaseOrderEmail.update({
      where: { id: input.order.id },
      data,
      select: { id: true },
    });
  } catch (error) {
    if (prismaErrorCode(error) === 'P2002') {
      throw new InventoryLedgerError(
        'That invoice is already linked to another order.',
        'INVOICE_LINK_CONFLICT',
        409
      );
    }
    throw error;
  }
  if (input.invoice.vendorInvoiceId) {
    await tx.vendorInvoice.update({
      where: { id: input.invoice.vendorInvoiceId },
      data: { purchaseOrderId: input.order.id },
      select: { id: true },
    });
  }
  if (input.consumeDraft && input.invoice.ocrDraftId) {
    await tx.invoiceOcrDraft.updateMany({
      where: { id: input.invoice.ocrDraftId, consumedAt: null },
      data: { consumedAt: new Date() },
    });
  }
}

function receivedMapFromInput(
  order: OrderRow,
  receivedLines: { productId: string; receivedCases: number }[]
): Record<string, number> {
  const receivedMap: Record<string, number> = {};
  for (const productId of order.productIds) receivedMap[productId] = 0;
  for (const line of receivedLines) {
    const productId = line.productId.trim();
    if (!productId) continue;
    const qty = Number(line.receivedCases);
    receivedMap[productId] = Number.isFinite(qty) && qty > 0 ? qty : 0;
  }
  return receivedMap;
}

export async function confirmOrderDelivery(
  input: ConfirmOrderDeliveryInput
): Promise<ConfirmOrderDeliveryResult> {
  try {
    const { storeScope } = await resolveOperationalWriteStoreContext();
    const scope = storeScope?.multiStore ? storeScope : undefined;
    const actorIsManager = input.actorIsManager === true;
    const manualReviewOverride = input.manualReviewOverride === true;
    return await prisma.$transaction(async (tx) => {
      await lockReceiveAgainstOrderTx(tx, {
        purchaseOrderId: input.purchaseOrderId,
        draftId: input.linkedInvoice?.ocrDraftId,
      });
      const order = await tx.purchaseOrderEmail.findUnique({
        where: { id: input.purchaseOrderId },
        select: orderSelect,
      });
      if (!order) {
        throw new InventoryLedgerError('That purchase order was not found.', 'ORDER_NOT_FOUND', 404);
      }
      if (!storeOwnsOrder(order.storeId, scope)) {
        throw new InventoryLedgerError('That purchase order was not found.', 'ORDER_NOT_FOUND', 404);
      }

      const storedInvoiceNumber = await peekStoredInvoiceNumber(tx, input.linkedInvoice);
      await lockReceiveAgainstOrderTx(tx, {
        purchaseOrderId: order.id,
        draftId: input.linkedInvoice?.ocrDraftId,
        supplierId: order.supplierId,
        invoiceNumber: storedInvoiceNumber,
      });

      const invoice = await readInvoiceLines(tx, input.linkedInvoice, order, {
        forPosting: !order.receivedAt,
        actorIsManager,
        manualReviewOverride,
        scope,
      });

      const existingReceived = readQuantityMap(order.receivedQuantities);
      if (order.receivedAt) {
        if (invoice.ocrDraftId || invoice.vendorInvoiceId) {
          await persistLinkAndReceipt(tx, {
            order,
            receivedMap: existingReceived,
            orderStatus: order.status === 'PARTIALLY_RECEIVED' ? 'PARTIALLY_RECEIVED' : 'RECEIVED',
            actorId: input.actorId,
            invoice,
            markReceived: false,
            consumeDraft: true,
          });
        }
        const match = await buildMatchForOrder(tx, order, existingReceived, invoice.lines);
        return {
          alreadyPosted: true,
          postedCount: 0,
          orderStatus: order.status,
          match,
          purchaseOrderId: order.id,
        };
      }

      if (order.status !== 'SENT' && order.status !== 'OPENED' && order.status !== 'APPROVED') {
        throw new InventoryLedgerError('That purchase order is not open for receiving.', 'ORDER_NOT_OPEN', 409);
      }

      const receivedMap = receivedMapFromInput(order, input.receivedLines);
      const match = await buildMatchForOrder(tx, order, receivedMap, invoice.lines);
      const orderStatus = computeOrderReceiveStatus(
        order.productIds.map((productId) => ({
          ordered: match.rows.find((row) => row.productId === productId)?.orderedCases ?? 0,
          received: receivedMap[productId] ?? 0,
        }))
      ).status;

      const skipStock = invoice.alreadyPosted;
      const postedCount = skipStock
        ? 0
        : await postReceivedLines(tx, {
            order,
            receivedMap,
            match,
            actorId: input.actorId,
          });

      await persistLinkAndReceipt(tx, {
        order,
        receivedMap,
        orderStatus,
        actorId: input.actorId,
        invoice,
        markReceived: true,
        consumeDraft: true,
      });

      return {
        alreadyPosted: skipStock,
        postedCount,
        orderStatus,
        match,
        purchaseOrderId: order.id,
      };
    }, TX_OPTIONS);
  } catch (error) {
    if (error instanceof InventoryLedgerError) throw error;
    if (isReceiveAgainstOrderMigrationPending(error)) throw migrationPendingError();
    throw error;
  }
}

export async function linkInvoiceToOrder(input: {
  purchaseOrderId: string;
  linkedInvoice: LinkedInvoiceInput;
  actorId: string;
  actorIsManager?: boolean;
  manualReviewOverride?: boolean;
}): Promise<ConfirmOrderDeliveryResult> {
  try {
    const { storeScope } = await resolveOperationalWriteStoreContext();
    const scope = storeScope?.multiStore ? storeScope : undefined;
    const actorIsManager = input.actorIsManager === true;
    const manualReviewOverride = input.manualReviewOverride === true;
    return await prisma.$transaction(async (tx) => {
      await lockReceiveAgainstOrderTx(tx, {
        purchaseOrderId: input.purchaseOrderId,
        draftId: input.linkedInvoice.ocrDraftId,
      });
      const order = await tx.purchaseOrderEmail.findUnique({
        where: { id: input.purchaseOrderId },
        select: orderSelect,
      });
      if (!order) {
        throw new InventoryLedgerError('That purchase order was not found.', 'ORDER_NOT_FOUND', 404);
      }
      if (!storeOwnsOrder(order.storeId, scope)) {
        throw new InventoryLedgerError('That purchase order was not found.', 'ORDER_NOT_FOUND', 404);
      }
      const storedInvoiceNumber = await peekStoredInvoiceNumber(tx, input.linkedInvoice);
      await lockReceiveAgainstOrderTx(tx, {
        purchaseOrderId: order.id,
        draftId: input.linkedInvoice.ocrDraftId,
        supplierId: order.supplierId,
        invoiceNumber: storedInvoiceNumber,
      });
      const invoice = await readInvoiceLines(tx, input.linkedInvoice, order, {
        forPosting: false,
        actorIsManager,
        manualReviewOverride,
        scope,
      });
      if (
        order.linkedVendorInvoiceId &&
        invoice.vendorInvoiceId &&
        order.linkedVendorInvoiceId !== invoice.vendorInvoiceId
      ) {
        throw new InventoryLedgerError(
          'This order is already linked to a different invoice.',
          'INVOICE_LINK_CONFLICT',
          409
        );
      }
      if (
        order.linkedOcrDraftId &&
        invoice.ocrDraftId &&
        order.linkedOcrDraftId !== invoice.ocrDraftId
      ) {
        throw new InventoryLedgerError(
          'This order is already linked to a different invoice.',
          'INVOICE_LINK_CONFLICT',
          409
        );
      }
      const receivedMap = readQuantityMap(order.receivedQuantities);
      const match = await buildMatchForOrder(tx, order, receivedMap, invoice.lines);
      await persistLinkAndReceipt(tx, {
        order,
        receivedMap,
        orderStatus: order.status === 'PARTIALLY_RECEIVED' ? 'PARTIALLY_RECEIVED' : 'RECEIVED',
        actorId: input.actorId,
        invoice,
        markReceived: false,
        consumeDraft: Boolean(order.receivedAt),
      });
      return {
        alreadyPosted: Boolean(order.receivedAt) || invoice.alreadyPosted,
        postedCount: 0,
        orderStatus: order.status,
        match,
        purchaseOrderId: order.id,
      };
    }, TX_OPTIONS);
  } catch (error) {
    if (error instanceof InventoryLedgerError) throw error;
    if (isReceiveAgainstOrderMigrationPending(error)) throw migrationPendingError();
    throw error;
  }
}

export async function requestOrderCredits(input: {
  purchaseOrderId: string;
  actorId: string;
  actorIsManager?: boolean;
  manualReviewOverride?: boolean;
}): Promise<{ created: number; billedNotReceived: OrderInvoiceMatch['billedNotReceived'] }> {
  try {
    const { storeId, storeScope } = await resolveOperationalWriteStoreContext();
    const scope = storeScope?.multiStore ? storeScope : undefined;
    return await prisma.$transaction(async (tx) => {
      const order = await tx.purchaseOrderEmail.findUnique({
        where: { id: input.purchaseOrderId },
        select: orderSelect,
      });
      if (!order) {
        throw new InventoryLedgerError('That purchase order was not found.', 'ORDER_NOT_FOUND', 404);
      }
      if (!storeOwnsOrder(order.storeId, scope)) {
        throw new InventoryLedgerError('That purchase order was not found.', 'ORDER_NOT_FOUND', 404);
      }
      if (!order.supplierId) {
        throw new InventoryLedgerError('A saved supplier is required to request credit.', 'SUPPLIER_REQUIRED', 400);
      }
      const invoice = await readInvoiceLines(
        tx,
        {
          vendorInvoiceId: order.linkedVendorInvoiceId ?? undefined,
          ocrDraftId: order.linkedOcrDraftId ?? undefined,
          invoiceNumber: order.linkedInvoiceNumber ?? undefined,
          invoiceDate: order.linkedInvoiceDate ?? undefined,
        },
        order,
        {
          forPosting: false,
          actorIsManager: input.actorIsManager === true,
          manualReviewOverride: input.manualReviewOverride === true,
          scope,
        }
      );
      const receivedMap = readQuantityMap(order.receivedQuantities);
      const match = await buildMatchForOrder(tx, order, receivedMap, invoice.lines);
      let created = 0;
      for (const item of match.billedNotReceived) {
        if (!item.productId) continue;
        await createDockCreditDisposition(tx, {
          externalLogId: poCreditExternalLogId(order.id, item.productId),
          itemName: item.itemName,
          casesReceived: item.billedNotReceivedCases,
          caseCost: item.invoicedCaseCost,
          supplierId: order.supplierId,
          actorId: input.actorId,
          storeId: storeId ?? order.storeId,
        });
        await tx.receivingDisposition.update({
          where: { externalLogId: poCreditExternalLogId(order.id, item.productId) },
          data: { creditReason: 'SHORT_SHIPPED' },
        });
        created += 1;
      }
      return { created, billedNotReceived: match.billedNotReceived };
    }, TX_OPTIONS);
  } catch (error) {
    if (error instanceof InventoryLedgerError) throw error;
    if (isReceiveAgainstOrderMigrationPending(error)) throw migrationPendingError();
    throw error;
  }
}

export async function findReceivedOrderForInvoiceCommit(input: {
  draftId?: string;
  supplierId?: string;
  invoiceNumber?: string;
}): Promise<{ id: string } | null> {
  try {
    const draftId = input.draftId?.trim() ?? '';
    const supplierId = input.supplierId?.trim() ?? '';
    const invoiceNumber = input.invoiceNumber?.trim() ?? '';
    const or: Prisma.PurchaseOrderEmailWhereInput[] = [];
    if (draftId) or.push({ linkedOcrDraftId: draftId, receivedAt: { not: null } });
    if (supplierId && invoiceNumber) {
      const duplicate = vendorInvoiceDuplicateKey({
        supplierId,
        invoiceNumber,
        invoiceDate: new Date(),
      });
      or.push({
        supplierId,
        receivedAt: { not: null },
        linkedInvoiceNumber: { in: duplicate.invoiceNumbers.length ? duplicate.invoiceNumbers : [invoiceNumber] },
      });
    }
    if (or.length === 0) return null;
    return await prisma.purchaseOrderEmail.findFirst({
      where: { OR: or },
      select: { id: true },
    });
  } catch (error) {
    if (isReceiveAgainstOrderMigrationPending(error)) return null;
    throw error;
  }
}
