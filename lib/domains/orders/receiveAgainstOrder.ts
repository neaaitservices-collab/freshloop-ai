import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { prismaErrorCode } from '@/lib/db/prismaErrorCode';
import { InventoryLedgerError } from '@/lib/domains/inventory/ledger';
import {
  normalizeProductPackFields,
  postReceipt,
} from '@/lib/domains/inventory/stock';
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
  invoiceLines?: InvoiceMatchLineInput[];
};

export type ConfirmOrderDeliveryInput = {
  purchaseOrderId: string;
  receivedLines: { productId: string; receivedCases: number }[];
  linkedInvoice?: LinkedInvoiceInput;
  actorId: string;
  closeWithoutInvoice?: boolean;
}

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

export function isReceiveAgainstOrderMigrationPending(error: unknown): boolean {
  if (prismaErrorCode(error) === 'P2022') return true;
  const message = error instanceof Error ? error.message : String(error);
  return (
    message.includes('received_at') ||
    message.includes('received_quantities') ||
    message.includes('linked_vendor_invoice_id') ||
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

function orderedQuantities(
  order: { productIds: string[]; lineQuantities: unknown; body: string },
  productNames: ReadonlyMap<string, string>
): Record<string, number> {
  const stored = readQuantityMap(order.lineQuantities);
  if (order.lineQuantities != null && Object.keys(stored).length > 0) return stored;
  return parseLegacyPoBodyQuantities(order.body, order.productIds, productNames).quantities;
}

async function loadProducts(productIds: readonly string[]) {
  const ids = [...new Set(productIds.map((id) => id.trim()).filter(Boolean))];
  if (ids.length === 0) return [];
  return prisma.product.findMany({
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

async function readInvoiceLines(linked: LinkedInvoiceInput | undefined): Promise<{
  invoiceNumber: string | null;
  invoiceDate: string | null;
  vendorInvoiceId: string | null;
  ocrDraftId: string | null;
  lines: InvoiceMatchLineInput[];
}> {
  const empty = {
    invoiceNumber: linked?.invoiceNumber?.trim() || null,
    invoiceDate: linked?.invoiceDate?.trim() || null,
    vendorInvoiceId: linked?.vendorInvoiceId?.trim() || null,
    ocrDraftId: linked?.ocrDraftId?.trim() || null,
    lines: linked?.invoiceLines ?? [],
  };
  if (empty.lines.length > 0) return empty;

  if (empty.ocrDraftId) {
    const draft = await prisma.invoiceOcrDraft.findUnique({
      where: { id: empty.ocrDraftId },
      select: { payload: true },
    });
    const payload = asRecord(draft?.payload);
    const linesRaw = payload && Array.isArray(payload.lines) ? payload.lines : [];
    const lines: InvoiceMatchLineInput[] = [];
    for (const entry of linesRaw) {
      const row = asRecord(entry);
      if (!row) continue;
      const productId = typeof row.product_id === 'string' ? row.product_id.trim() : '';
      const itemName =
        (typeof row.line_name === 'string' && row.line_name.trim()) ||
        (typeof row.printed_name === 'string' && row.printed_name.trim()) ||
        'Invoice line';
      const quantity = typeof row.quantity === 'number' ? row.quantity : Number(row.quantity);
      const unitCost = typeof row.unit_cost === 'number' ? row.unit_cost : Number(row.unit_cost);
      const pack = typeof row.case_pack_size === 'number' ? row.case_pack_size : Number(row.case_pack_size);
      const kind = typeof row.quantity_kind === 'string' ? row.quantity_kind : '';
      const packSize = Number.isFinite(pack) && pack > 0 ? pack : 1;
      const qty = Number.isFinite(quantity) ? quantity : 0;
      const cost = Number.isFinite(unitCost) ? unitCost : 0;
      const invoicedCases = kind === 'units' ? qty / packSize : qty;
      const caseCost = kind === 'units' ? cost * packSize : cost;
      lines.push({
        productId: productId || null,
        itemName,
        invoicedCases,
        caseCost,
      });
    }
    return {
      invoiceNumber:
        empty.invoiceNumber ||
        (typeof payload?.invoiceNumber === 'string' ? payload.invoiceNumber : null),
      invoiceDate:
        empty.invoiceDate || (typeof payload?.invoiceDate === 'string' ? payload.invoiceDate : null),
      vendorInvoiceId: empty.vendorInvoiceId,
      ocrDraftId: empty.ocrDraftId,
      lines,
    };
  }

  if (empty.vendorInvoiceId) {
    const invoice = await prisma.vendorInvoice.findUnique({
      where: { id: empty.vendorInvoiceId },
      select: {
        invoiceNumber: true,
        invoiceDate: true,
        invoiceLineItems: {
          select: {
            name: true,
            quantity: true,
            unit: true,
            unitCost: true,
            casePackSize: true,
            inventoryItemId: true,
          },
        },
      },
    });
    if (!invoice) return empty;
    const names = invoice.invoiceLineItems.map((line) => line.name.trim()).filter(Boolean);
    const products =
      names.length > 0
        ? await prisma.product.findMany({
            where: { name: { in: names, mode: 'insensitive' } },
            select: { id: true, name: true },
          })
        : [];
    const productIdByName = new Map(products.map((row) => [row.name.trim().toLowerCase(), row.id]));
    const lines: InvoiceMatchLineInput[] = invoice.invoiceLineItems.map((line) => {
      const pack = line.casePackSize && line.casePackSize > 0 ? line.casePackSize : 1;
      const unit = line.unit.trim().toLowerCase();
      const isCase = unit.includes('case');
      return {
        productId: productIdByName.get(line.name.trim().toLowerCase()) ?? null,
        itemName: line.name,
        invoicedCases: isCase ? line.quantity : line.quantity / pack,
        caseCost: isCase ? line.unitCost : line.unitCost * pack,
      };
    });
    return {
      invoiceNumber: empty.invoiceNumber || invoice.invoiceNumber,
      invoiceDate: empty.invoiceDate || invoice.invoiceDate.toISOString().slice(0, 10),
      vendorInvoiceId: empty.vendorInvoiceId,
      ocrDraftId: empty.ocrDraftId,
      lines,
    };
  }

  return empty;
}

async function buildMatchForOrder(
  order: OrderRow,
  receivedMap: Record<string, number>,
  invoiceLines: InvoiceMatchLineInput[]
): Promise<OrderInvoiceMatch> {
  const products = await loadProducts(order.productIds);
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

async function loadOrder(purchaseOrderId: string): Promise<OrderRow> {
  const order = await prisma.purchaseOrderEmail.findUnique({
    where: { id: purchaseOrderId },
    select: orderSelect,
  });
  if (!order) {
    throw new InventoryLedgerError('That purchase order was not found.', 'ORDER_NOT_FOUND', 404);
  }
  return order;
}

async function assertInvoiceAvailable(vendorInvoiceId: string, purchaseOrderId: string) {
  const linked = await prisma.purchaseOrderEmail.findFirst({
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

async function postReceivedLines(input: {
  order: OrderRow;
  receivedMap: Record<string, number>;
  match: OrderInvoiceMatch;
  actorId: string;
}): Promise<number> {
  const products = await loadProducts(input.order.productIds);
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
    const posted = await postReceipt({
      itemName: product.name,
      productId,
      casesReceived: receivedCases,
      caseCost,
      packSize: pack.receivePackSize,
      splitFactor: pack.splitFactor,
      retailPrice: product.retailPrice && product.retailPrice > 0 ? product.retailPrice : 1,
      staffId: input.actorId,
      supplier: input.order.supplierName,
      department: undefined,
      externalLogId,
      delivery: { payloadHash, productId },
    });
    if (!posted.posted) {
      throw new InventoryLedgerError(posted.reason, 'RECEIPT_SKIPPED', 400);
    }
    try {
      await prisma.receivingDelivery.update({
        where: { id: externalLogId },
        data: { purchaseOrderId: input.order.id },
      });
    } catch (error) {
      if (!isReceiveAgainstOrderMigrationPending(error)) throw error;
    }
    postedCount += 1;
  }
  return postedCount;
}

async function persistLinkAndReceipt(input: {
  order: OrderRow;
  receivedMap: Record<string, number>;
  orderStatus: 'RECEIVED' | 'PARTIALLY_RECEIVED';
  actorId: string;
  invoice: Awaited<ReturnType<typeof readInvoiceLines>>;
  markReceived: boolean;
  consumeDraft: boolean;
}) {
  if (input.invoice.vendorInvoiceId) {
    await assertInvoiceAvailable(input.invoice.vendorInvoiceId, input.order.id);
  }
  const data: Prisma.PurchaseOrderEmailUpdateInput = {
    receivedQuantities: input.receivedMap as Prisma.InputJsonValue,
    linkedInvoiceNumber: input.invoice.invoiceNumber,
    linkedInvoiceDate: input.invoice.invoiceDate,
    linkedOcrDraftId: input.invoice.ocrDraftId,
  };
  if (input.markReceived) {
    data.status = input.orderStatus;
    data.receivedAt = new Date();
    data.receivedBy = input.actorId;
  }
  if (input.invoice.vendorInvoiceId) {
    data.linkedVendorInvoice = { connect: { id: input.invoice.vendorInvoiceId } };
  }
  await prisma.purchaseOrderEmail.update({
    where: { id: input.order.id },
    data,
  });
  if (input.invoice.vendorInvoiceId) {
    await prisma.vendorInvoice.update({
      where: { id: input.invoice.vendorInvoiceId },
      data: { purchaseOrderId: input.order.id },
    });
  }
  if (input.consumeDraft && input.invoice.ocrDraftId) {
    await prisma.invoiceOcrDraft.updateMany({
      where: { id: input.invoice.ocrDraftId, consumedAt: null },
      data: { consumedAt: new Date() },
    });
  }
}

export async function confirmOrderDelivery(
  input: ConfirmOrderDeliveryInput
): Promise<ConfirmOrderDeliveryResult> {
  try {
    const { storeScope } = await resolveOperationalWriteStoreContext();
    const scope = storeScope?.multiStore ? storeScope : undefined;
    return await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${input.purchaseOrderId}))`;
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

      const invoice = await readInvoiceLines(input.linkedInvoice);
      const existingReceived = readQuantityMap(order.receivedQuantities);

      if (order.receivedAt) {
        const match = await buildMatchForOrder(order, existingReceived, invoice.lines);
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

      const receivedMap: Record<string, number> = {};
      for (const productId of order.productIds) receivedMap[productId] = 0;
      for (const line of input.receivedLines) {
        const productId = line.productId.trim();
        if (!productId) continue;
        const qty = Number(line.receivedCases);
        receivedMap[productId] = Number.isFinite(qty) && qty > 0 ? qty : 0;
      }

      const match = await buildMatchForOrder(order, receivedMap, invoice.lines);
      const orderStatus = computeOrderReceiveStatus(
        order.productIds.map((productId) => ({
          ordered: match.rows.find((row) => row.productId === productId)?.orderedCases ?? 0,
          received: receivedMap[productId] ?? 0,
        }))
      ).status;

      const postedCount = await postReceivedLines({
        order,
        receivedMap,
        match,
        actorId: input.actorId,
      });

      await persistLinkAndReceipt({
        order,
        receivedMap,
        orderStatus,
        actorId: input.actorId,
        invoice,
        markReceived: true,
        consumeDraft: true,
      });

      return {
        alreadyPosted: false,
        postedCount,
        orderStatus,
        match,
        purchaseOrderId: order.id,
      };
    });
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
}): Promise<ConfirmOrderDeliveryResult> {
  try {
    const { storeScope } = await resolveOperationalWriteStoreContext();
    const scope = storeScope?.multiStore ? storeScope : undefined;
    const order = await loadOrder(input.purchaseOrderId);
    if (!storeOwnsOrder(order.storeId, scope)) {
      throw new InventoryLedgerError('That purchase order was not found.', 'ORDER_NOT_FOUND', 404);
    }
    const invoice = await readInvoiceLines(input.linkedInvoice);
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
    if (invoice.vendorInvoiceId) {
      await assertInvoiceAvailable(invoice.vendorInvoiceId, order.id);
    }

    const receivedMap = readQuantityMap(order.receivedQuantities);
    const match = await buildMatchForOrder(order, receivedMap, invoice.lines);

    if (order.receivedAt) {
      await persistLinkAndReceipt({
        order,
        receivedMap,
        orderStatus: order.status === 'PARTIALLY_RECEIVED' ? 'PARTIALLY_RECEIVED' : 'RECEIVED',
        actorId: input.actorId,
        invoice,
        markReceived: false,
        consumeDraft: true,
      });
      return {
        alreadyPosted: true,
        postedCount: 0,
        orderStatus: order.status,
        match,
        purchaseOrderId: order.id,
      };
    }

    await persistLinkAndReceipt({
      order,
      receivedMap,
      orderStatus: 'RECEIVED',
      actorId: input.actorId,
      invoice,
      markReceived: false,
      consumeDraft: false,
    });
    return {
      alreadyPosted: false,
      postedCount: 0,
      orderStatus: order.status,
      match,
      purchaseOrderId: order.id,
    };
  } catch (error) {
    if (error instanceof InventoryLedgerError) throw error;
    if (isReceiveAgainstOrderMigrationPending(error)) throw migrationPendingError();
    throw error;
  }
}

export async function requestOrderCredits(input: {
  purchaseOrderId: string;
  actorId: string;
}): Promise<{ created: number; billedNotReceived: OrderInvoiceMatch['billedNotReceived'] }> {
  try {
    const { storeId, storeScope } = await resolveOperationalWriteStoreContext();
    const scope = storeScope?.multiStore ? storeScope : undefined;
    const order = await loadOrder(input.purchaseOrderId);
    if (!storeOwnsOrder(order.storeId, scope)) {
      throw new InventoryLedgerError('That purchase order was not found.', 'ORDER_NOT_FOUND', 404);
    }
    if (!order.supplierId) {
      throw new InventoryLedgerError('A saved supplier is required to request credit.', 'SUPPLIER_REQUIRED', 400);
    }
    const invoice = await readInvoiceLines({
      vendorInvoiceId: order.linkedVendorInvoiceId ?? undefined,
      ocrDraftId: order.linkedOcrDraftId ?? undefined,
      invoiceNumber: order.linkedInvoiceNumber ?? undefined,
      invoiceDate: order.linkedInvoiceDate ?? undefined,
    });
    const receivedMap = readQuantityMap(order.receivedQuantities);
    const match = await buildMatchForOrder(order, receivedMap, invoice.lines);
    let created = 0;
    await prisma.$transaction(async (tx) => {
      for (const item of match.billedNotReceived) {
        if (!item.productId) continue;
        await createDockCreditDisposition(tx, {
          externalLogId: poCreditExternalLogId(order.id, item.productId),
          itemName: item.itemName,
          casesReceived: item.billedNotReceivedCases,
          caseCost: item.invoicedCaseCost,
          supplierId: order.supplierId!,
          actorId: input.actorId,
          storeId: storeId ?? order.storeId,
        });
        await tx.receivingDisposition.update({
          where: { externalLogId: poCreditExternalLogId(order.id, item.productId) },
          data: { creditReason: 'SHORT_SHIPPED' },
        });
        created += 1;
      }
    });
    return { created, billedNotReceived: match.billedNotReceived };
  } catch (error) {
    if (error instanceof InventoryLedgerError) throw error;
    if (isReceiveAgainstOrderMigrationPending(error)) throw migrationPendingError();
    throw error;
  }
}

export async function loadOrderInvoiceMatch(purchaseOrderId: string): Promise<OrderInvoiceMatch> {
  const order = await loadOrder(purchaseOrderId);
  const invoice = await readInvoiceLines({
    vendorInvoiceId: order.linkedVendorInvoiceId ?? undefined,
    ocrDraftId: order.linkedOcrDraftId ?? undefined,
    invoiceNumber: order.linkedInvoiceNumber ?? undefined,
    invoiceDate: order.linkedInvoiceDate ?? undefined,
  });
  return buildMatchForOrder(order, readQuantityMap(order.receivedQuantities), invoice.lines);
}
