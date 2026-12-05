import { randomUUID } from 'node:crypto';
import { Department, InventoryLocation, Prisma } from '@prisma/client';
import { receivingDeliveryPayloadHash } from '@/lib/domains/receiving/deliveryIdentity';
import { inferLineDepartment } from '@/lib/domains/inventory/receivingDepartment';
import { claimPurchaseProduct } from '@/lib/domains/inventory/productMatching';
import { findOrCreatePurchaseProduct, normalizeProductPackFields, postReceipt } from '@/lib/domains/inventory/stock';
import { departmentIdColumns } from '@/lib/domains/catalog/departmentRef';
import { loadDepartmentCodeMap } from '@/lib/domains/catalog/departmentRefStore';
import { InventoryLedgerError, prisma } from '@/lib/domains/inventory/ledger';
import { invalidateInventoryCaches } from '@/lib/domains/inventory/inventoryCache';
import {
  INVOICE_OCR_CONFIDENCE_THRESHOLD,
  computeCommitLineConfidence,
  lineNeedsManualReview,
} from '@/lib/domains/receiving/invoiceOcrConfidence';
import { sampleInvoiceCommitRejection } from '@/lib/domains/receiving/sampleReceivingGuard';
import { canonicalInvoiceDate, pageInvoiceDuplicateKeys } from '@/lib/domains/receiving/invoiceDeliveryId';
import {
  assertReceivingDepartmentsChosen,
  isNonStockInvoiceLine,
  isSkippedInvoiceReceipt,
  isZeroDollarReceivingLine,
  RECEIPT_COLLISION_REASON,
  RECEIPT_TIMEOUT_REASON,
  type ReceivingLogPostInput,
  type ReceivingLogPostResult,
} from '@/lib/domains/receiving/receivingLogPost';
import { postInvoiceReceiptBatch } from '@/lib/domains/receiving/invoiceReceiptBatch';
import { type OcrQuantityKind } from '@/lib/domains/receiving/invoiceUnitKind';
import { isReceiveContainer, isReceivePickerUnit } from '@/lib/domains/receiving/units';
import {
  convertReceivedToStock,
  itemStockUnit,
  receivedCostMoveWarning,
  type ReceivedStockPlan,
} from '@/lib/domains/receiving/receivedUnit';
import { isMissingPriceChangeColumn, resolvePriceChangeThresholdPct } from '@/lib/domains/suppliers/priceChangeThreshold';
import { ReceivingDeliveryConflict } from '@/lib/domains/receiving/deliveryIdentity';
import { getSupplierNameById } from '@/lib/domains/suppliers/suppliers';
import { loadProductCatalog } from '@/lib/domains/catalog/productCatalog';
import {
  applySupplierMatchWrites,
  loadActiveSupplierProductLinks,
  planSupplierMatchWrites,
  reapplySupplierLinks,
} from '@/lib/domains/receiving/supplierProductMatch';
import {
  assertCommitLinesProductResolved,
  INVOICE_PRODUCT_RESOLUTION_HINT,
  ocrLinePostsAsNewCatalogItem,
} from '@/lib/domains/receiving/invoiceLineReview';
import {
  invoiceLinePostInput,
  resolveSupplierInvoice,
  SUPPLIER_REQUIRED_ERROR,
} from '@/lib/domains/receiving/supplierInvoiceIdentity';

export { quantityKindForInvoiceUnit, type OcrQuantityKind } from '@/lib/domains/receiving/invoiceUnitKind';

export interface CommitReceiptSlot {
  transactionId: string;
  productId: string;
  unitsAdded: number;
  onHand: number;
}

/** Posts paid lines and leaves $0 review lines out of stock. Indexes stay aligned with the request. */
export async function settleCommitPosts(
  posts: ReceivingLogPostInput[],
  postOne: (post: ReceivingLogPostInput) => Promise<ReceivingLogPostResult>
): Promise<{ receipts: CommitReceiptSlot[]; postedRows: ReceivingLogPostResult[] }> {
  const postedRows: ReceivingLogPostResult[] = [];
  const receipts: CommitReceiptSlot[] = [];
  for (const post of posts) {
    if (isSkippedInvoiceReceipt(post)) {
      receipts.push({ transactionId: '', productId: '', unitsAdded: 0, onHand: 0 });
      continue;
    }
    const row = await postOne(post);
    if (!row.stock.posted) {
      const rolledBack: ReceivingLogPostResult[] = postedRows.map((earlier) => ({
        externalLogId: earlier.externalLogId,
        itemName: earlier.itemName,
        stock: {
          posted: false,
          reason: 'Rolled back because a later line conflicted. Stock was not added for this line.',
        },
      }));
      rolledBack.push(row);
      throw new InventoryLedgerError(row.stock.reason ?? 'Stock was not updated.', 'DELIVERY_CONFLICT', 409, {
        committed: false,
        results: rolledBack,
      });
    }
    postedRows.push(row);
    receipts.push({
      transactionId: row.stock.transactionId,
      productId: row.stock.productId,
      unitsAdded: row.stock.unitsAdded,
      onHand: row.stock.onHand,
    });
  }
  return { receipts, postedRows };
}

export type OcrReviewReasonCode =
  | 'low_confidence'
  | 'cost_guardrail'
  | 'department_assumed'
  | 'quantity_unreadable'
  | 'name_unreadable'
  | 'line_total_mismatch'
  | 'cost_unreadable'
  | 'unit_invalid';

export interface OcrCommitLine {
  product_id: string;
  quantity: number;
  quantity_kind?: OcrQuantityKind;
  /** Unit the receiver picked. Absent keeps the older quantity_kind path. */
  received_unit?: string;
  unit_cost: number;
  to_location?: InventoryLocation;
  line_name?: string;
  department?: Department;
  case_pack_size?: number;
  extraction_confidence?: number;
  match_confidence?: number;
  line_confidence?: number;
  needs_manual_review?: boolean;
  department_assumed?: boolean;
  quantity_unreadable?: boolean;
  name_unreadable?: boolean;
  cost_unreadable?: boolean;
  unit_invalid?: boolean;
  line_total_mismatch?: boolean;
  review_reasons?: OcrReviewReasonCode[];
  /** Printed supplier item code. Blank is omitted. */
  supplier_code?: string;
  /** Original OCR line name. Kept when a clerk renames line_name. */
  printed_name?: string;
  match_source?: 'code' | 'learned_name' | 'name';
  match_printed_value?: string;
  matched_product_name?: string;
  /** The clerk chose this product. Commit does not replace it with a link. */
  product_picked?: boolean;
  /** Save a supplier link in the same transaction as the stock post. */
  remember?: boolean;
  /** Delete this line's supplier link on save. */
  unlink_match?: boolean;
  /** Post a new catalog product and do not save a link. */
  create_new?: boolean;
}

/**
 * Supplier + date, and both the printed number and its page-suffix pair.
 * The stored number is the one on this scan. `2024 01` and `1001-01` are not rewritten.
 */
export function vendorInvoiceDuplicateKey(input: {
  supplierId: string;
  invoiceNumber: string | null | undefined;
  invoiceDate: Date;
}): { supplierId: string; invoiceNumbers: string[]; storedInvoiceNumber: string; invoiceDate: Date } {
  const storedInvoiceNumber = (input.invoiceNumber ?? '').trim();
  const keys = pageInvoiceDuplicateKeys(storedInvoiceNumber);
  const invoiceNumbers = [...new Set([storedInvoiceNumber, ...keys.invoiceKeys].filter((value) => value))];
  return {
    supplierId: input.supplierId,
    invoiceNumbers,
    storedInvoiceNumber,
    invoiceDate: input.invoiceDate,
  };
}

export interface OcrInvoiceMeta {
  vendorName: string;
  supplierId?: string | null;
  invoiceNumber: string;
  invoiceDate: string;
  totalAmount: number;
  departmentBreakdown: Record<string, number>;
  rawOcrJson?: unknown;
}

/** Figures for a brand-new SKU so the first receipt and the batch hash describe the same post. */
function newItemReceiptFigures(
  line: OcrCommitLine,
  pack: number
): { casesReceived: number; caseCost: number; packSize: number } {
  const receivedUnit = isReceivePickerUnit(line.received_unit) ? line.received_unit : null;
  if (!receivedUnit || isReceiveContainer(receivedUnit)) {
    return { casesReceived: line.quantity, caseCost: line.unit_cost, packSize: pack };
  }
  const plan = convertReceivedToStock({
    receivedQty: line.quantity,
    receivedUnit,
    unitCost: line.unit_cost,
    packSize: pack,
    yieldMultiplier: 1,
    splitFactor: 1,
    stockUnit: receivedUnit === 'each' ? 'units' : receivedUnit,
  });
  if (!plan.ok) {
    throw new InventoryLedgerError(plan.error, 'UNIT_CONVERSION', 400, { committed: false });
  }
  return { casesReceived: plan.plan.stockQty, caseCost: plan.plan.unitCost, packSize: 1 };
}

/** Store percent, or null when that column is not on this database (the 50% guard then applies). */
async function readReceivePriceThresholdPct(): Promise<number | null> {
  try {
    const row = await prisma.storeSetting.findFirst({
      orderBy: { updatedAt: 'desc' },
      select: { priceChangeThresholdPct: true },
    });
    return resolvePriceChangeThresholdPct(row?.priceChangeThresholdPct);
  } catch (error) {
    if (isMissingPriceChangeColumn(error)) return null;
    throw error;
  }
}

/** Case invoices quote a cost per case; inventory stores a per-unit cost and retail units. */
export function resolveInvoiceReceipt(
  line: OcrCommitLine,
  sellableUnitsPerCase: number
): { units: number; unitCost: number } {
  const raw = Math.abs(Number(line.quantity) || 0);
  const rawCost = Math.max(0, Number.isFinite(Number(line.unit_cost)) ? Number(line.unit_cost) : 0);
  if (!(raw > 0)) return { units: 0, unitCost: 0 };
  const pack = sellableUnitsPerCase > 0 ? sellableUnitsPerCase : 1;
  if ((line.quantity_kind ?? 'units') === 'cases') {
    return {
      units: Number((raw * pack).toFixed(4)),
      unitCost: Number((rawCost / pack).toFixed(4)),
    };
  }
  return {
    units: Number(raw.toFixed(4)),
    unitCost: Number(rawCost.toFixed(4)),
  };
}

export function lowConfidenceCommitLines(
  lines: OcrCommitLine[],
  productNames: Map<string, string>
): OcrCommitLine[] {
  return lines.filter((line) => {
    if (line.needs_manual_review === true) return true;
    if (
      typeof line.line_confidence === 'number' &&
      lineNeedsManualReview(line.line_confidence)
    ) {
      return true;
    }
    const productName = productNames.get(line.product_id);
    const confidence = computeCommitLineConfidence(line, productName);
    return lineNeedsManualReview(confidence);
  });
}

export function assertInvoiceOcrCommitAllowed(input: {
  confirmedItems: OcrCommitLine[];
  productNames: Map<string, string>;
  manualReviewOverride?: boolean;
  actorIsManager: boolean;
}): void {
  const lowConfidence = lowConfidenceCommitLines(input.confirmedItems, input.productNames);
  if (lowConfidence.length === 0) return;

  if (!input.manualReviewOverride) {
    throw new Error(
      `${lowConfidence.length} invoice line(s) are below ${Math.round(
        INVOICE_OCR_CONFIDENCE_THRESHOLD * 100
      )}% OCR confidence. Human review is required before posting to inventory.`
    );
  }
  if (!input.actorIsManager) {
    throw new Error(
      'Only a store manager or admin may override low-confidence OCR lines and post to inventory.'
    );
  }
}

export const OCR_DRAFT_TTL_MS = 2 * 60 * 60 * 1000;

export interface OcrDraftLine {
  product_id: string;
  quantity: number;
  quantity_kind?: OcrQuantityKind;
  unit_cost: number;
  line_name?: string;
  department?: Department;
  case_pack_size?: number;
  /** Set when a resolution changes the scanned pack or uses a split other than 1. */
  split_factor?: number;
  pack_needs_manager?: boolean;
  /** Receiving clerk who confirmed a pack or split change. */
  pack_edited_by?: string;
  line_confidence: number;
  requires_approval: boolean;
  department_assumed?: boolean;
  quantity_unreadable?: boolean;
  name_unreadable?: boolean;
  cost_unreadable?: boolean;
  unit_invalid?: boolean;
  line_total_mismatch?: boolean;
  line_total_note?: string;
  review_reasons?: OcrReviewReasonCode[];
  /** Source page on a multi-page scan. Single-page drafts omit it. */
  page?: number;
  /** Printed item code, used to spot a line repeated on the next page. */
  code?: string;
  /** Printed unit, kept for the review screen. Commit prefers received_unit. */
  unit?: string;
  /** Picker unit. Absent on drafts saved before the picker. */
  received_unit?: string;
  /** True after a person confirms a low-confidence OCR unit. */
  received_unit_confirmed?: boolean;
  /** Printed supplier item code. Blank is omitted and never matched. */
  supplier_code?: string;
  /** Original OCR name. A clerk rename changes line_name and leaves this. */
  printed_name?: string;
  match_source?: 'code' | 'learned_name' | 'name';
  /** Printed code or name from the saved link, for the badge. */
  match_printed_value?: string;
  matched_product_name?: string;
  /** Two fuzzy candidates were too close. The clerk may Check; posting is not blocked for this alone. */
  fuzzy_ambiguous?: boolean;
  product_picked?: boolean;
  remember?: boolean;
  unlink_match?: boolean;
  create_new?: boolean;
}

export interface OcrDraftPayload {
  vendorName: string;
  invoiceNumber: string;
  invoiceDate: string;
  /** A guessed ambiguous date is stored, and posting stays blocked until a clerk confirms it. */
  invoiceDateNeedsConfirm?: boolean;
  /** The note that says which reading was picked and why. */
  invoiceDateConfirmReason?: string;
  totalAmount: number;
  departmentBreakdown: Record<string, number>;
  lines: OcrDraftLine[];
  /** Set on a multi-page scan. Images are not stored; a failed page is retaken. */
  scanStatus?: 'scanning' | 'ready' | 'failed';
  scanAudited?: boolean;
  clientScanId?: string;
  pageCount?: number;
  scanPages?: unknown;
  dedupedCount?: number;
  dedupedFrom?: number[];
  dedupeUndone?: boolean;
  totalsFromPage?: number | null;
  /** Absent when the page did not print a subtotal. Never a coerced blank. */
  printedSubtotal?: number;
  printedHst?: number;
  printedPst?: number;
  printedGst?: number;
  pageScanBlockers?: string[];
  pageScanReviewFlags?: string[];
}

/** Commit uses the stored scan. Client confidence and cost flags are not an input. */
export function assertDraftLinesCommittable(
  lines: OcrDraftLine[],
  actorIsManager: boolean,
  manualReviewOverride: boolean
): void {
  const blocked = lines.filter(
    (line) => line.requires_approval || lineNeedsManualReview(line.line_confidence)
  );
  if (blocked.length === 0) return;
  if (manualReviewOverride && actorIsManager) return;
  throw new Error(
    `${blocked.length} invoice line(s) need a store manager before they can post. Low-confidence or cost-guardrail lines were not accepted from the browser.`
  );
}

export async function saveInvoiceOcrDraft(staffId: string, payload: OcrDraftPayload) {
  return prisma.invoiceOcrDraft.create({
    data: {
      staffId,
      payload: payload as unknown as Prisma.InputJsonValue,
      expiresAt: new Date(Date.now() + OCR_DRAFT_TTL_MS),
    },
    select: { id: true },
  });
}

function commitLineAsDraft(item: OcrCommitLine): OcrDraftLine {
  return {
    product_id: item.product_id,
    quantity: item.quantity,
    quantity_kind: item.quantity_kind,
    unit_cost: item.unit_cost,
    line_name: item.line_name,
    department: item.department,
    case_pack_size: item.case_pack_size,
    line_confidence: item.line_confidence ?? 1,
    requires_approval: false,
    supplier_code: item.supplier_code,
    printed_name: item.printed_name,
    match_source: item.match_source,
    match_printed_value: item.match_printed_value,
    product_picked: item.product_picked,
    remember: item.remember,
    unlink_match: item.unlink_match,
    create_new: item.create_new,
  };
}

/** Re-apply the chosen supplier's links. A product the clerk picked stays. No supplier means no lookup. */
async function reapplyCommitLines(items: OcrCommitLine[], supplierId: string): Promise<OcrCommitLine[]> {
  const links = await loadActiveSupplierProductLinks(supplierId);
  const needsCatalog =
    links.length > 0 ||
    items.some(
      (item) => item.unlink_match === true || item.match_source === 'code' || item.match_source === 'learned_name'
    );
  if (!needsCatalog) return items;
  const catalog = await loadProductCatalog();
  const next = reapplySupplierLinks(items.map(commitLineAsDraft), links, catalog);
  return items.map((item, index) => {
    const line = next[index];
    if (!line) return item;
    return {
      ...item,
      product_id: line.product_id,
      supplier_code: line.supplier_code ?? item.supplier_code,
      printed_name: line.printed_name ?? item.printed_name,
      match_source: line.match_source,
      match_printed_value: line.match_printed_value,
      product_picked: line.product_picked,
      remember: line.remember,
      unlink_match: line.unlink_match,
      create_new: line.create_new,
    };
  });
}

/**
 * Preview never writes stock or a SKU. Confirm writes only after every paid line
 * is matched or explicitly marked create-new.
 */
export function planOcrCommitEffects(input: {
  confirmCommit: boolean;
  lines: ReadonlyArray<{
    product_id?: string | null;
    create_new?: boolean;
    unit_cost?: number;
    line_name?: string | null;
  }>;
}): { writesLedger: boolean; createsSku: boolean; blocked: string | null } {
  if (input.confirmCommit !== true) {
    return { writesLedger: false, createsSku: false, blocked: null };
  }
  try {
    assertCommitLinesProductResolved(input.lines);
  } catch (error) {
    const message = error instanceof Error ? error.message : INVOICE_PRODUCT_RESOLUTION_HINT;
    return { writesLedger: false, createsSku: false, blocked: message };
  }
  const stockLines = input.lines.filter((line) => !(typeof line.unit_cost === 'number' && line.unit_cost === 0));
  return {
    writesLedger: stockLines.length > 0,
    createsSku: stockLines.some((line) => ocrLinePostsAsNewCatalogItem(line)),
    blocked: null,
  };
}

export interface BulkCreateNewItemsResult {
  skusCreated: number;
  receiptsPosted: number;
  productIds: string[];
  /** Parallel to the request lines. Null when that line did not create or reuse a SKU. */
  lineProductIds: Array<string | null>;
}

function emptyBulkCreate(lineCount: number): BulkCreateNewItemsResult {
  return {
    skusCreated: 0,
    receiptsPosted: 0,
    productIds: [],
    lineProductIds: Array.from({ length: lineCount }, () => null),
  };
}

function commitLineItemName(line: OcrCommitLine): string {
  return line.line_name?.trim() || '';
}

/** One pack for the new catalog row and the receipt that posts it. */
function newCatalogPack(line: OcrCommitLine): number {
  return line.case_pack_size && line.case_pack_size > 0 ? line.case_pack_size : 1;
}

function departmentForConfirmedNewItem(line: OcrCommitLine, supplierName: string): Department | null {
  const name = commitLineItemName(line);
  if (line.department_assumed === true || !line.department) {
    return inferLineDepartment(name, supplierName);
  }
  return line.department;
}

/**
 * Human confirm only. Creates the new SKUs and their receive receipts in one
 * transaction. A second or overlapping confirm reuses the delivery ids and
 * does not add SKUs or ledger rows.
 */
async function createConfirmedSkus(
  tx: Prisma.TransactionClient,
  lines: readonly OcrCommitLine[],
  targets: Array<{ line: OcrCommitLine; index: number }>,
  supplierName: string
): Promise<BulkCreateNewItemsResult> {
  const catalog = await tx.product.findMany({
    where: { isManufactured: false },
    select: { id: true, name: true },
  });
  const nameCatalog = catalog.map((row) => ({ id: row.id, name: row.name }));
  let skusCreated = 0;
  const productIds: string[] = [];
  const lineProductIds: Array<string | null> = lines.map(() => null);
  for (const { line, index } of targets) {
    const name = commitLineItemName(line);
    const pack = newCatalogPack(line);
    const department = departmentForConfirmedNewItem(line, supplierName);
    if (!department) {
      throw new InventoryLedgerError(
        'Pick a department for this new item before receiving it.',
        'DEPARTMENT_REQUIRED',
        400,
        { committed: false }
      );
    }
    const claimed = claimPurchaseProduct(name, nameCatalog, () => randomUUID(), { exactName: true });
    let productId = claimed.id;
    if (claimed.created) {
      const phantom = nameCatalog.findIndex((row) => row.id === claimed.id);
      if (phantom >= 0) nameCatalog.splice(phantom, 1);
      const ensured = await findOrCreatePurchaseProduct(
        {
          itemName: name,
          department,
          supplier: supplierName,
          casePackSize: pack,
          receivePackSize: pack,
          unitCost: line.unit_cost,
          catalogCreateNew: true,
        },
        tx,
        nameCatalog
      );
      if (!ensured) {
        throw new InventoryLedgerError(
          'Pick a department for this new item before receiving it.',
          'DEPARTMENT_REQUIRED',
          400,
          { committed: false }
        );
      }
      productId = ensured.id;
      if (ensured.created) skusCreated += 1;
    }
    productIds.push(productId);
    lineProductIds[index] = productId;
  }
  return { skusCreated, receiptsPosted: 0, productIds, lineProductIds };
}

export async function bulkCreateConfirmedNewItems(
  input: {
    confirm: boolean;
    staffId: string;
    supplierId: string;
    supplierName?: string | null;
    invoiceNumber: string;
    invoiceDate: string;
    lines: OcrCommitLine[];
  },
  db?: Prisma.TransactionClient
): Promise<BulkCreateNewItemsResult> {
  if (input.confirm !== true) return emptyBulkCreate(input.lines.length);
  assertCommitLinesProductResolved(input.lines);
  const targets = input.lines
    .map((line, index) => ({ line, index }))
    .filter(
      ({ line }) =>
        ocrLinePostsAsNewCatalogItem(line) && !(typeof line.unit_cost === 'number' && line.unit_cost === 0)
    );
  if (targets.length === 0) return emptyBulkCreate(input.lines.length);

  const supplierName = input.supplierName?.trim() || (await getSupplierNameById(input.supplierId)) || '';
  if (db) return createConfirmedSkus(db, input.lines, targets, supplierName);
  const resolved = await resolveSupplierInvoice({
    supplierId: input.supplierId,
    invoiceNumber: input.invoiceNumber,
    invoiceDate: input.invoiceDate,
    lines: input.lines.map((line) => ({ printedName: commitLineItemName(line) })),
  });
  if (!resolved.ok) {
    throw new InventoryLedgerError(resolved.error, resolved.code, 409, { committed: false, ...resolved.details });
  }

  return prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM "supplier_invoice_documents" WHERE id = ${resolved.documentId} FOR UPDATE`;
      const catalog = await tx.product.findMany({
        where: { isManufactured: false },
        select: { id: true, name: true },
      });
      const nameCatalog = catalog.map((row) => ({ id: row.id, name: row.name }));
      let skusCreated = 0;
      let receiptsPosted = 0;
      const productIds: string[] = [];
      const lineProductIds: Array<string | null> = input.lines.map(() => null);

      for (const { line, index } of targets) {
        const identity = resolved.lines[index];
        if (!identity) {
          throw new InventoryLedgerError('A saved invoice line was missing.', 'LINE_MISMATCH', 409, {
            committed: false,
          });
        }
        const existing = await tx.receivingDelivery.findUnique({ where: { id: identity.deliveryId } });
        if (existing?.catalogProductId) {
          productIds.push(existing.catalogProductId);
          lineProductIds[index] = existing.catalogProductId;
          continue;
        }
        const name = commitLineItemName(line);
        const pack = newCatalogPack(line);
        const figures = newItemReceiptFigures(line, pack);
        const department = departmentForConfirmedNewItem(line, supplierName);
        if (!department) {
          throw new InventoryLedgerError(
            'Pick a department for this new item before receiving it.',
            'DEPARTMENT_REQUIRED',
            400,
            { committed: false }
          );
        }
        const claimed = claimPurchaseProduct(name, nameCatalog, () => randomUUID(), { exactName: true });
        let productId = claimed.id;
        if (claimed.created) {
          const phantom = nameCatalog.findIndex((row) => row.id === claimed.id);
          if (phantom >= 0) nameCatalog.splice(phantom, 1);
          const ensured = await findOrCreatePurchaseProduct(
            {
              itemName: name,
              department,
              supplier: supplierName,
              casePackSize: pack,
              receivePackSize: pack,
              unitCost: line.unit_cost,
              catalogCreateNew: true,
            },
            tx,
            nameCatalog
          );
          if (!ensured) {
            throw new InventoryLedgerError(
              'Pick a department for this new item before receiving it.',
              'DEPARTMENT_REQUIRED',
              400,
              { committed: false }
            );
          }
          productId = ensured.id;
          if (ensured.created) skusCreated += 1;
        }
        const posted = await postReceipt(
          {
            itemName: name,
            productId,
            casesReceived: figures.casesReceived,
            caseCost: figures.caseCost,
            packSize: figures.packSize,
            splitFactor: 1,
            retailPrice: 0,
            staffId: input.staffId,
            supplier: supplierName,
            department,
            externalLogId: identity.deliveryId,
            catalogCreateNew: false,
            delivery: {
              payloadHash: receivingDeliveryPayloadHash({
                itemName: name,
                productId,
                casesReceived: figures.casesReceived,
                caseCost: figures.caseCost,
                packSize: figures.packSize,
                splitFactor: 1,
              }),
              productId,
            },
          },
          tx,
          nameCatalog
        );
        if (!posted.posted) {
          throw new InventoryLedgerError(posted.reason || 'Stock was not updated.', 'DELIVERY_CONFLICT', 409, {
            committed: false,
          });
        }
        if (posted.idempotent !== true) receiptsPosted += 1;
        productIds.push(posted.productId);
        lineProductIds[index] = posted.productId;
      }
      return { skusCreated, receiptsPosted, productIds, lineProductIds };
    },
    { timeout: 20_000 }
  );
}

export async function commitInvoiceOcrReceipts(input: {
  staffId: string;
  referenceId: string;
  confirmedItems: OcrCommitLine[];
  invoiceMeta?: OcrInvoiceMeta | null;
  manualReviewOverride?: boolean;
  /** Explicit confirm when the converted unit cost moves past the store threshold. */
  confirmPriceChange?: boolean;
  actorIsManager?: boolean;
  idempotencyKey?: string;
  draftId?: string;
  /** Runs after stock is committed. A failure is logged and does not undo the receipt. */
  afterCommit?: () => Promise<void> | void;
}) {
  if (input.confirmedItems.length === 0) {
    throw new Error('No confirmed invoice lines to receive.');
  }
  const supplierIdEarly = input.invoiceMeta?.supplierId?.trim() ?? '';
  const relinked = supplierIdEarly
    ? await reapplyCommitLines(input.confirmedItems, supplierIdEarly)
    : input.confirmedItems;
  const confirmedItems = relinked;
  try {
    assertCommitLinesProductResolved(
      confirmedItems.map((item) => ({
        product_id: item.product_id,
        create_new: item.create_new,
        line_name: item.line_name,
        unit_cost: item.unit_cost,
      }))
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : INVOICE_PRODUCT_RESOLUTION_HINT;
    throw new InventoryLedgerError(message, 'PRODUCT_UNRESOLVED', 400, { committed: false });
  }
  const sampleReason = sampleInvoiceCommitRejection({
    invoiceNumber: input.invoiceMeta?.invoiceNumber,
  });
  if (sampleReason) {
    throw new Error(sampleReason);
  }

  const explicitProductIds = [
    ...new Set(
      confirmedItems
        .map((item) => String(item.product_id ?? '').trim())
        .filter(Boolean)
    ),
  ];
  const prefetchedNames = explicitProductIds.length
    ? await prisma.product.findMany({
        where: { id: { in: explicitProductIds } },
        select: {
          id: true,
          name: true,
          standardCost: true,
          receivePackSize: true,
          casePackSize: true,
          splitFactor: true,
          yieldMultiplier: true,
          packMeasureUnit: true,
          yieldMeasureUnit: true,
          unitType: true,
        },
      })
    : [];
  const productNames = new Map(prefetchedNames.map((row) => [row.id, row.name]));
  const productById = new Map(prefetchedNames.map((row) => [row.id, row]));
  assertInvoiceOcrCommitAllowed({
    confirmedItems,
    productNames,
    manualReviewOverride: input.manualReviewOverride,
    actorIsManager: Boolean(input.actorIsManager),
  });

  const supplierId = input.invoiceMeta?.supplierId?.trim() ?? '';
  if (!supplierId) throw new InventoryLedgerError(SUPPLIER_REQUIRED_ERROR, 'SUPPLIER_REQUIRED', 409);
  const dateKey = canonicalInvoiceDate(input.invoiceMeta?.invoiceDate);
  if (!dateKey) {
    throw new InventoryLedgerError(
      'The invoice date must be a real calendar date before it can be received.',
      'DATE_REQUIRED',
      409,
      { committed: false }
    );
  }
  const headerAt = new Date(`${dateKey}T00:00:00.000Z`);
  const resolved = await resolveSupplierInvoice({
    supplierId,
    invoiceNumber: input.invoiceMeta?.invoiceNumber ?? '',
    invoiceDate: dateKey,
    lines: confirmedItems.map((item) => ({ printedName: item.line_name?.trim() || '' })),
  });
  if (!resolved.ok) {
    throw new InventoryLedgerError(resolved.error, resolved.code, 409, { committed: false, ...resolved.details });
  }
  const posts: Awaited<ReturnType<typeof invoiceLinePostInput>>[] = [];
  const plans: Array<ReceivedStockPlan | null> = [];
  for (const [index, item] of confirmedItems.entries()) {
    const identity = resolved.lines[index];
    if (!identity) {
      throw new InventoryLedgerError('A saved invoice line was missing.', 'LINE_MISMATCH', 409, { committed: false });
    }
    const creating = ocrLinePostsAsNewCatalogItem(item);
    const receivedUnit = isReceivePickerUnit(item.received_unit) ? item.received_unit : null;
    const product = creating ? undefined : productById.get(item.product_id);
    const pack = product
      ? normalizeProductPackFields({
          receivePackSize: product.receivePackSize,
          splitFactor: product.splitFactor,
          casePackSize: product.casePackSize,
          multiplier: product.yieldMultiplier == null ? 1 : Number(product.yieldMultiplier),
        })
      : null;
    const multiplier =
      product?.yieldMultiplier == null || !(Number(product.yieldMultiplier) > 0)
        ? 1
        : Number(product.yieldMultiplier);
    const plan = receivedUnit
      ? convertReceivedToStock({
          receivedQty: item.quantity,
          receivedUnit,
          unitCost: item.unit_cost,
          packSize: pack?.receivePackSize ?? (item.case_pack_size && item.case_pack_size > 0 ? item.case_pack_size : 1),
          yieldMultiplier: multiplier,
          splitFactor: pack?.splitFactor ?? 1,
          stockUnit: product
            ? itemStockUnit({
                yieldMeasureUnit: product.yieldMeasureUnit,
                packMeasureUnit: product.packMeasureUnit,
                unitType: product.unitType,
              })
            : itemStockUnit({ yieldMeasureUnit: receivedUnit === 'each' ? 'units' : receivedUnit }),
          packUnit: product?.packMeasureUnit,
        })
      : null;
    if (plan && !plan.ok) {
      throw new InventoryLedgerError(plan.error, 'UNIT_CONVERSION', 400, { committed: false });
    }
    const quantityKind = receivedUnit
      ? isReceiveContainer(receivedUnit)
        ? 'cases'
        : 'units'
      : item.quantity_kind === 'cases'
        ? 'cases'
        : 'units';
    const post = await invoiceLinePostInput(
      {
        printedName: commitLineItemName(item),
        productId: creating ? undefined : item.product_id,
        quantity: item.quantity,
        unitCost: item.unit_cost,
        quantityKind,
        casePackSize: creating ? newCatalogPack(item) : item.case_pack_size,
        department: item.department_assumed ? undefined : item.department,
        departmentAssumed: item.department_assumed === true,
        supplierCode: item.supplier_code,
        catalogCreateNew: creating,
      },
      identity.deliveryId,
      supplierId
    );
    if (creating) post.packSize = newCatalogPack(item);
    if (plan?.ok && receivedUnit && !creating) {
      post.stockUnits = plan.plan.stockQty;
      post.stockUnitCost = plan.plan.unitCost;
      post.preserveCatalogPack = true;
      if (!isReceiveContainer(receivedUnit)) {
        post.keepReceiveCaseCost = true;
        post.caseCost = plan.plan.unitCost;
        post.packSize = 1;
        post.splitFactor = 1;
      }
    }
    if (plan?.ok && receivedUnit && creating && !isReceiveContainer(receivedUnit)) {
      post.casesReceived = plan.plan.stockQty;
      post.caseCost = plan.plan.unitCost;
      post.packSize = 1;
      post.splitFactor = 1;
    }
    plans.push(plan?.ok ? plan.plan : null);
    posts.push(post);
  }

  const costWarnings: string[] = [];
  const thresholdPct = await readReceivePriceThresholdPct();
  for (const [index, item] of confirmedItems.entries()) {
    const plan = plans[index];
    const product = productById.get(item.product_id);
    if (!plan || !product || product.standardCost == null) continue;
    const warning = receivedCostMoveWarning(product.standardCost, plan.unitCost, thresholdPct);
    if (warning) costWarnings.push(warning);
  }
  if (costWarnings.length > 0 && input.confirmPriceChange !== true) {
    throw new InventoryLedgerError(costWarnings[0] ?? 'Confirm this price before receiving.', 'PRICE_CHANGE_CONFIRM', 409, {
      committed: false,
      confirmRequired: true,
    });
  }

  const supplierName = await getSupplierNameById(supplierId);
  await assertReceivingDepartmentsChosen(posts, supplierName);

  let result: {
    invoiceId: string | null;
    receipts: { transactionId: string; productId: string; unitsAdded: number; onHand: number }[];
    transactionsCreated: number;
  };
  try {
    result = await prisma.$transaction(
      async (tx) => {
        if (input.draftId) {
          const locked = await tx.$queryRaw<Array<{ consumed_at: Date | null; result: unknown }>>`
            SELECT consumed_at, result FROM invoice_ocr_drafts WHERE id = ${input.draftId} FOR UPDATE
          `;
          const held = locked[0];
          if (held?.consumed_at) {
            const prior = held.result;
            if (prior && typeof prior === 'object' && 'invoiceId' in prior) {
              const stored = prior as {
                invoiceId?: string | null;
                receipts?: { transactionId: string; productId: string; unitsAdded: number; onHand: number }[];
              };
              return {
                invoiceId: stored.invoiceId ?? null,
                receipts: (stored.receipts ?? []).map((row) => ({ ...row, unitsAdded: 0 })),
                transactionsCreated: 0,
              };
            }
            throw new InventoryLedgerError(
              'This scan was already received.',
              'DRAFT_ALREADY_RECEIVED',
              409,
              { committed: false }
            );
          }
        }
        await tx.$queryRaw`SELECT id FROM "supplier_invoice_documents" WHERE id = ${resolved.documentId} FOR UPDATE`;
        const createdNew = await bulkCreateConfirmedNewItems(
          {
            confirm: true,
            staffId: input.staffId,
            supplierId,
            invoiceNumber: input.invoiceMeta?.invoiceNumber ?? '',
            invoiceDate: dateKey,
            lines: confirmedItems,
          },
          tx
        );
        for (const [index, item] of confirmedItems.entries()) {
          const productId = createdNew.lineProductIds[index];
          const post = posts[index];
          if (!post || !productId || !ocrLinePostsAsNewCatalogItem(item)) continue;
          post.productId = productId;
          if (!(isReceivePickerUnit(item.received_unit) && !isReceiveContainer(item.received_unit))) {
            post.packSize = newCatalogPack(item);
          }
        }
        const settled = await postInvoiceReceiptBatch(tx, posts, {
          staffId: input.staffId,
          supplierName,
          supplierId,
        });
        const postedRows = settled.postedRows;
        const receipts = settled.receipts;

        const meta = input.invoiceMeta;
        let invoiceId: string | null = null;
        let createdHeader = false;
        if (meta) {
          const duplicate = vendorInvoiceDuplicateKey({
            supplierId,
            invoiceNumber: meta.invoiceNumber,
            invoiceDate: headerAt,
          });
          const existingHeader = await tx.vendorInvoice.findFirst({
            where: {
              supplierId: duplicate.supplierId,
              invoiceDate: duplicate.invoiceDate,
              invoiceNumber: { in: duplicate.invoiceNumbers },
            },
            select: { id: true },
          });
          if (existingHeader) {
            invoiceId = existingHeader.id;
          } else {
            const invoice = await tx.vendorInvoice.create({
              data: {
                vendorName: meta.vendorName,
                supplierId,
                invoiceNumber: duplicate.storedInvoiceNumber,
                invoiceDate: headerAt,
                totalAmount: meta.totalAmount,
                departmentBreakdown: meta.departmentBreakdown,
                rawOcrJson: meta.rawOcrJson ?? undefined,
                status: 'RECEIVED',
              },
            });
            invoiceId = invoice.id;
            createdHeader = true;
          }
        }

        if (createdHeader && invoiceId) {
          const departmentIds = await loadDepartmentCodeMap(tx);
          const lineRows = [];
          for (const [index, item] of confirmedItems.entries()) {
            if (isZeroDollarReceivingLine({ caseCost: item.unit_cost })) continue;
            if (isNonStockInvoiceLine({ supplierCode: item.supplier_code, itemName: item.line_name })) continue;
            const slot = settled.slots[index];
            if (!slot?.posted || !slot.productId) continue;
            const lineDepartment = item.department_assumed
              ? slot.department
              : item.department || slot.department;
            if (!lineDepartment) {
              throw new InventoryLedgerError(
                'Pick a department for this new item before receiving it.',
                'DEPARTMENT_REQUIRED',
                400,
                { committed: false }
              );
            }
            const planned = plans[index];
            const priced = planned
              ? { units: planned.stockQty, unitCost: planned.unitCost, unit: planned.stockUnit }
              : { ...resolveInvoiceReceipt(item, slot.casePackSize), unit: 'units' };
            const quantity = priced.units > 0 ? priced.units : item.quantity;
            const receivedUnit = isReceivePickerUnit(item.received_unit) ? item.received_unit : null;
            lineRows.push({
              invoiceId,
              name: item.line_name ?? slot.productName ?? 'Invoice line',
              department: lineDepartment,
              ...departmentIdColumns(lineDepartment, departmentIds),
              quantity,
              unit: priced.unit,
              unitCost: priced.unitCost,
              totalCost: Number((priced.unitCost * quantity).toFixed(2)),
              casePackSize: slot.receivePackSize,
              ocrLineConfidence: computeCommitLineConfidence(item, slot.productName),
              ...(receivedUnit
                ? {
                    receivedQtyOriginal: new Prisma.Decimal(item.quantity.toFixed(4)),
                    receivedUnitOriginal: receivedUnit,
                  }
                : {}),
            });
          }
          if (lineRows.length > 0) {
            await tx.invoiceLineItem.createMany({ data: lineRows });
          }
        }

        await applySupplierMatchWrites(
          tx,
          supplierId,
          input.staffId,
          planSupplierMatchWrites(
            confirmedItems.filter(
              (item) =>
                !isZeroDollarReceivingLine({ caseCost: item.unit_cost }) &&
                !isNonStockInvoiceLine({ supplierCode: item.supplier_code, itemName: item.line_name })
            ),
            supplierId
          )
        );
        const committed = {
          invoiceId,
          receipts,
          transactionsCreated: postedRows.filter((row) => row.stock.posted && row.stock.idempotent !== true).length,
        };
        if (input.draftId) {
          await tx.invoiceOcrDraft.update({
            where: { id: input.draftId },
            data: {
              consumedAt: new Date(),
              result: committed as unknown as Prisma.InputJsonValue,
            },
          });
        }
        return committed;
      },
      { timeout: 20_000 }
    );
  } catch (error) {
    if (error instanceof InventoryLedgerError) throw error;
    if (error instanceof ReceivingDeliveryConflict) {
      throw new InventoryLedgerError(error.message, 'DELIVERY_CONFLICT', 409, { committed: false });
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2028') {
      throw new InventoryLedgerError(RECEIPT_TIMEOUT_REASON, 'DELIVERY_CONFLICT', 409, { committed: false });
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new InventoryLedgerError(RECEIPT_COLLISION_REASON, 'DELIVERY_CONFLICT', 409, { committed: false });
    }
    throw error;
  }

  await completeInvoiceCommit(input.afterCommit);
  return result;
}

/** Stock is already saved. A later step may fail without turning the confirm into an error. */
export async function completeInvoiceCommit(afterCommit?: () => Promise<void> | void): Promise<void> {
  try {
    if (afterCommit) await afterCommit();
  } catch (error) {
    const message = error instanceof Error ? error.message : 'post-commit step failed';
    console.warn(`[commitInvoiceOcrReceipts] post-commit step failed: ${message}`);
  }
  invalidateInventoryCaches();
}
