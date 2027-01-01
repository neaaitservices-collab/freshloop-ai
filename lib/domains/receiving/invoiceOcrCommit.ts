import { randomUUID } from 'node:crypto';
import { draftStoreIdForWrite } from '@/lib/domains/receiving/invoiceDraftStoreScope';
import { storeIdForWrite } from '@/lib/domains/stores/storeStamp';
import { InventoryLocation, Prisma } from '@prisma/client';
import { prismaErrorCode } from '@/lib/db/prismaErrorCode';
import { receivingDeliveryPayloadHash } from '@/lib/domains/receiving/deliveryIdentityHash';
import { claimPurchaseProduct, normalizeProductNameForMatch } from '@/lib/domains/inventory/productMatching';
import { shouldSkipSameCommitProductReuse } from '@/lib/domains/receiving/weighedInvoiceLine';
import { findOrCreatePurchaseProduct, postReceipt } from '@/lib/domains/inventory/stock';
import { packMeasureUnitFromChoice } from '@/lib/domains/receiving/invoiceNewItemFields';
import {
  loadDepartmentWriteRefs,
  planDepartmentWrite,
} from '@/lib/domains/inventory/departmentWrite';
import {
  activeReceivingDepartmentCodes,
  receivingDepartmentCode,
} from '@/lib/domains/inventory/receivingDepartment';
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
  assertManagerNotStocked,
  assertReceivingDepartmentsChosen,
  isNonStockInvoiceLine,
  isSkippedInvoiceReceipt,
  assertManagerPriceOverride,
  isZeroDollarReceivingLine,
  RECEIPT_COLLISION_REASON,
  RECEIPT_TIMEOUT_REASON,
  type ReceivingLogPostInput,
  type ReceivingLogPostResult,
} from '@/lib/domains/receiving/receivingLogPost';
import { productYieldSnapshot } from '@/lib/domains/inventory/stock';
import { postInvoiceReceiptBatch } from '@/lib/domains/receiving/invoiceReceiptBatch';
import {
  loadPreConfirmUnitCosts,
  recordInvoicePriceChangeActivities,
} from '@/lib/domains/suppliers/invoicePriceChangeActivity';
import { recordAbovePriceListActivities } from '@/lib/domains/suppliers/invoiceAbovePriceListActivity';
import { type OcrQuantityKind } from '@/lib/domains/receiving/invoiceUnitKind';
import { ReceivingDeliveryConflict } from '@/lib/domains/receiving/deliveryIdentity';
import { getSupplierNameById } from '@/lib/domains/suppliers/suppliers';
import { loadProductCatalog } from '@/lib/domains/catalog/productCatalog';
import {
  applySupplierMatchCreatesIfAbsent,
  applySupplierMatchWrites,
  loadActiveSupplierProductLinks,
  planSupplierMatchWrites,
  reapplySupplierLinks,
} from '@/lib/domains/receiving/supplierProductMatch';
import {
  assertCommitLinesProductResolved,
  INVOICE_PRODUCT_RESOLUTION_HINT,
  isMarkedNotStocked,
  isZeroCostMisread,
  lineSkipsStockPost,
  ocrLinePostsAsNewCatalogItem,
  printedLineTotal,
} from '@/lib/domains/receiving/invoiceLineReview';
import { formatCad, roundCad } from '@/lib/utils/money';
import { enforcePriceGuardForCommitLine } from '@/lib/domains/receiving/catalogItemPricing';
import { parsePackChangeChoice } from '@/lib/domains/receiving/packChangeGuard';
import { createDockCreditDisposition } from '@/lib/domains/receiving/dockCreditDisposition';
import {
  invoiceLinePostInput,
  resolveSupplierInvoice,
  SUPPLIER_REQUIRED_ERROR,
} from '@/lib/domains/receiving/supplierInvoiceIdentity';

export { productYieldSnapshot };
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
  unit_cost: number;
  to_location?: InventoryLocation;
  line_name?: string;
  department?: string;
  case_pack_size?: number;
  retail_price?: number;
  pack_unit?: string;
  /** Printed invoice unit (BAG, LBS, KG). Used to keep weighed lines off bag/case SKUs. */
  unit?: string;
  shelf_life_days?: number;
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
  /** Post a new catalog product. A remembered alias is saved after the SKU exists. */
  create_new?: boolean;
  /** Required when the invoice pack differs from the saved catalog pack. */
  pack_change_choice?: 'keep_saved' | 'update_pack';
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

async function vendorInvoiceOperationalStoreWhere(): Promise<Prisma.VendorInvoiceWhereInput | undefined> {
  const defaultStore = await prisma.store.findFirst({
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true },
  });
  const writeStore = await draftStoreIdForWrite();
  if (!writeStore) return undefined;
  if (defaultStore?.id && writeStore === defaultStore.id) {
    return { OR: [{ storeId: writeStore }, { storeId: { equals: null } }] };
  }
  return { storeId: writeStore };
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
  department?: string;
  case_pack_size?: number;
  retail_price?: number;
  pack_unit?: string;
  shelf_life_days?: number;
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
  /** Printed line total. Kept so a $0 misread is not treated as a credit. */
  printed_line_total?: number;
  /** Manager accepted a misread as not stocked. The reason is required. */
  not_stocked?: boolean;
  not_stocked_reason?: string;
  /** Dock Credit from receive review. Skips stock and opens vendor credit on confirm. */
  not_received?: boolean;
  not_received_by?: string;
  not_received_at?: string;
  /** A clerk tried to mark the line not stocked. Confirm stays blocked. */
  not_stocked_rejected?: boolean;
  review_reasons?: OcrReviewReasonCode[];
  /** Source page on a multi-page scan. Single-page drafts omit it. */
  page?: number;
  /** Printed item code, used to spot a line repeated on the next page. */
  code?: string;
  /** Printed unit, kept for the review screen. Commit uses quantity_kind. */
  unit?: string;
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

export async function saveInvoiceOcrDraft(
  staffId: string,
  payload: OcrDraftPayload,
  ttlMs: number = OCR_DRAFT_TTL_MS
) {
  const storeId = await draftStoreIdForWrite();
  return prisma.invoiceOcrDraft.create({
    data: {
      staffId,
      storeId,
      payload: payload as unknown as Prisma.InputJsonValue,
      expiresAt: new Date(Date.now() + ttlMs),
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
    retail_price: item.retail_price,
    pack_unit: item.pack_unit,
    unit: item.unit,
    shelf_life_days: item.shelf_life_days,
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
      retail_price: line.retail_price,
      pack_unit: line.pack_unit,
      unit: item.unit ?? line.unit,
      shelf_life_days: line.shelf_life_days,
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
  const misread = input.lines.findIndex((line) => isZeroCostMisread(line));
  if (input.confirmCommit === true && misread >= 0) {
    const line = input.lines[misread];
    const printed = line ? printedLineTotal(line) : null;
    const blocked =
      printed != null
        ? `Line ${misread + 1} needs a unit price. The printed total is ${formatCad(printed)}.`
        : `Line ${misread + 1} needs a unit price before it can be received.`;
    return { writesLedger: false, createsSku: false, blocked };
  }
  try {
    assertCommitLinesProductResolved(input.lines);
  } catch (error) {
    const message = error instanceof Error ? error.message : INVOICE_PRODUCT_RESOLUTION_HINT;
    return { writesLedger: false, createsSku: false, blocked: message };
  }
  const stockLines = input.lines.filter((line) => !lineSkipsStockPost(line));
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

function claimPurchaseProductForCommit(
  name: string,
  nameCatalog: { id: string; name: string }[],
  line: OcrCommitLine,
  createdThisCommit: ReadonlyMap<string, { supplierCode: string | null; unit: string | undefined }>
): { id: string; name: string; created: boolean } {
  const claimed = claimPurchaseProduct(name, nameCatalog, () => randomUUID(), { exactName: true });
  if (claimed.created) return claimed;
  const prior = createdThisCommit.get(claimed.id);
  if (!prior) return claimed;
  if (
    !shouldSkipSameCommitProductReuse({
      reusedProductCreatedEarlierInThisCommit: true,
      currentSupplierCode: line.supplier_code,
      priorSupplierCode: prior.supplierCode,
      currentUnit: line.unit,
      priorUnit: prior.unit,
    })
  ) {
    return claimed;
  }
  const key = normalizeProductNameForMatch(name);
  for (const row of nameCatalog) {
    if (!key || normalizeProductNameForMatch(row.name) !== key) continue;
    const candidate = createdThisCommit.get(row.id);
    if (!candidate) continue;
    if (
      shouldSkipSameCommitProductReuse({
        reusedProductCreatedEarlierInThisCommit: true,
        currentSupplierCode: line.supplier_code,
        priorSupplierCode: candidate.supplierCode,
        currentUnit: line.unit,
        priorUnit: candidate.unit,
      })
    ) {
      continue;
    }
    return { id: row.id, name: row.name, created: false };
  }
  const created = { id: randomUUID(), name: name.trim(), created: true as const };
  nameCatalog.push({ id: created.id, name: created.name });
  return created;
}

function rememberCreatedCommitProduct(
  createdThisCommit: Map<string, { supplierCode: string | null; unit: string | undefined }>,
  claimedCreated: boolean,
  productId: string,
  line: OcrCommitLine
): void {
  if (!claimedCreated) return;
  createdThisCommit.set(productId, {
    supplierCode: line.supplier_code?.trim() || null,
    unit: line.unit,
  });
}

/** One pack for the new catalog row and the receipt that posts it. */
function newCatalogPack(line: OcrCommitLine): number {
  return line.case_pack_size && line.case_pack_size > 0 ? line.case_pack_size : 1;
}

function newCatalogCreateFields(line: OcrCommitLine): {
  retailUnit: string;
  packMeasureUnit: string;
  retailPrice?: number;
  shelfLifeDays?: number;
} {
  const packMeasureUnit = packMeasureUnitFromChoice(line.pack_unit);
  return {
    retailUnit: packMeasureUnit,
    packMeasureUnit,
    ...(typeof line.retail_price === 'number' && Number.isFinite(line.retail_price) && line.retail_price >= 0
      ? { retailPrice: line.retail_price }
      : {}),
    ...(typeof line.shelf_life_days === 'number' &&
    Number.isInteger(line.shelf_life_days) &&
    line.shelf_life_days >= 1 &&
    line.shelf_life_days <= 365
      ? { shelfLifeDays: line.shelf_life_days }
      : {}),
  };
}

function departmentForConfirmedNewItem(line: OcrCommitLine, _supplierName: string): string | null {
  if (line.department_assumed === true || !line.department) {
    return null;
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
  const createdThisCommit = new Map<string, { supplierCode: string | null; unit: string | undefined }>();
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
    const claimed = claimPurchaseProductForCommit(name, nameCatalog, line, createdThisCommit);
    let productId = claimed.id;
    if (claimed.created) {
      const phantom = nameCatalog.findIndex((row) => row.id === claimed.id);
      if (phantom >= 0) nameCatalog.splice(phantom, 1);
      const catalogFields = newCatalogCreateFields(line);
      const ensured = await findOrCreatePurchaseProduct(
        {
          itemName: name,
          department,
          supplier: supplierName,
          casePackSize: pack,
          receivePackSize: pack,
          unitCost: line.unit_cost,
          catalogCreateNew: true,
          retailUnit: catalogFields.retailUnit,
          packMeasureUnit: catalogFields.packMeasureUnit,
          ...(catalogFields.retailPrice !== undefined ? { retailPrice: catalogFields.retailPrice } : {}),
          ...(catalogFields.shelfLifeDays !== undefined ? { shelfLifeDays: catalogFields.shelfLifeDays } : {}),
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
    rememberCreatedCommitProduct(createdThisCommit, claimed.created, productId, line);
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
    dockCreditLineIndexes?: ReadonlySet<number>;
  },
  db?: Prisma.TransactionClient
): Promise<BulkCreateNewItemsResult> {
  if (input.confirm !== true) return emptyBulkCreate(input.lines.length);
  const catalogLines = input.dockCreditLineIndexes
    ? input.lines.filter((_, index) => !input.dockCreditLineIndexes?.has(index))
    : input.lines;
  assertCommitLinesProductResolved(catalogLines);
  const targets = input.lines
    .map((line, index) => ({ line, index }))
    .filter(
      ({ line, index }) =>
        !input.dockCreditLineIndexes?.has(index) &&
        ocrLinePostsAsNewCatalogItem(line) &&
        !lineSkipsStockPost(line)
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
      const createdThisCommit = new Map<string, { supplierCode: string | null; unit: string | undefined }>();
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
        const existing = await tx.receivingDelivery.findUnique({
          where: { id: identity.deliveryId },
          select: { catalogProductId: true },
        });
        if (existing?.catalogProductId) {
          productIds.push(existing.catalogProductId);
          lineProductIds[index] = existing.catalogProductId;
          continue;
        }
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
        const claimed = claimPurchaseProductForCommit(name, nameCatalog, line, createdThisCommit);
        let productId = claimed.id;
        if (claimed.created) {
          const phantom = nameCatalog.findIndex((row) => row.id === claimed.id);
          if (phantom >= 0) nameCatalog.splice(phantom, 1);
          const catalogFields = newCatalogCreateFields(line);
          const ensured = await findOrCreatePurchaseProduct(
            {
              itemName: name,
              department,
              supplier: supplierName,
              casePackSize: pack,
              receivePackSize: pack,
              unitCost: line.unit_cost,
              catalogCreateNew: true,
              retailUnit: catalogFields.retailUnit,
              packMeasureUnit: catalogFields.packMeasureUnit,
              ...(catalogFields.retailPrice !== undefined ? { retailPrice: catalogFields.retailPrice } : {}),
              ...(catalogFields.shelfLifeDays !== undefined ? { shelfLifeDays: catalogFields.shelfLifeDays } : {}),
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
        rememberCreatedCommitProduct(createdThisCommit, claimed.created, productId, line);
        const posted = await postReceipt(
          {
            itemName: name,
            productId,
            casesReceived: line.quantity,
            caseCost: line.unit_cost,
            packSize: pack,
            splitFactor: 1,
            retailPrice:
              typeof line.retail_price === 'number' && line.retail_price > 0 ? line.retail_price : 0,
            invoiceUnit: line.unit,
            staffId: input.staffId,
            supplier: supplierName,
            department,
            externalLogId: identity.deliveryId,
            catalogCreateNew: false,
            delivery: {
              payloadHash: receivingDeliveryPayloadHash({
                itemName: name,
                productId,
                casesReceived: line.quantity,
                caseCost: line.unit_cost,
                packSize: pack,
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
    { timeout: 45_000 }
  );
}

interface StoredDraftLine {
  quantity?: number;
  unit_cost?: number;
  line_name?: string;
  department?: string;
  unit?: string;
  pack_unit?: string;
  case_pack_size?: number;
  line_total_mismatch?: boolean;
  line_total_note?: string;
  printed_line_total?: number;
  cost_unreadable?: boolean;
  not_stocked?: boolean;
  not_stocked_reason?: string;
  not_received?: boolean;
  not_received_by?: string;
  not_received_at?: string;
}

function isDockCreditLine(line: Pick<StoredDraftLine, 'not_received'> | undefined): boolean {
  return line?.not_received === true;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === 'object' && !Array.isArray(value);
}

function departmentCode(
  value: unknown,
  knownDepartmentCodes?: ReadonlySet<string>
): string | undefined {
  const code = receivingDepartmentCode(value, knownDepartmentCodes);
  return code ?? undefined;
}

function optionalNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function optionalText(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

/** Lines saved on the scan. Confirm reads these, not the browser copy of the price. */
export function readStoredDraftLines(
  payload: unknown,
  knownDepartmentCodes?: ReadonlySet<string>
): StoredDraftLine[] {
  if (!isRecord(payload) || !Array.isArray(payload.lines)) return [];
  return payload.lines.map((entry) => {
    if (!isRecord(entry)) return {};
    return {
      quantity: optionalNumber(entry.quantity),
      unit_cost: optionalNumber(entry.unit_cost),
      line_name: optionalText(entry.line_name),
      department: departmentCode(entry.department, knownDepartmentCodes),
      unit: optionalText(entry.unit),
      pack_unit: optionalText(entry.pack_unit),
      case_pack_size: optionalNumber(entry.case_pack_size),
      line_total_mismatch: entry.line_total_mismatch === true,
      line_total_note: optionalText(entry.line_total_note),
      printed_line_total: optionalNumber(entry.printed_line_total),
      cost_unreadable: entry.cost_unreadable === true,
      not_stocked: entry.not_stocked === true,
      not_stocked_reason: optionalText(entry.not_stocked_reason),
      not_received: entry.not_received === true,
      not_received_by: optionalText(entry.not_received_by),
      not_received_at: optionalText(entry.not_received_at),
    };
  });
}

function priceRequiredMessage(index: number, line: StoredDraftLine): string {
  const printed = printedLineTotal(line);
  if (printed != null) {
    return `Line ${index + 1} needs a unit price. The printed total is ${formatCad(printed)}.`;
  }
  return `Line ${index + 1} needs a unit price before it can be received.`;
}

export function assertStoredDraftPrices(lines: readonly StoredDraftLine[]): void {
  lines.forEach((line, index) => {
    if (!isZeroCostMisread(line)) return;
    throw new InventoryLedgerError(priceRequiredMessage(index, line), 'PRICE_REQUIRED', 409, {
      committed: false,
    });
  });
}

export interface NotStockedLineRecord {
  index: number;
  name: string;
  reason: string;
}

export function notStockedLineRecords(lines: readonly StoredDraftLine[]): NotStockedLineRecord[] {
  return lines.flatMap((line, index) => {
    if (!isMarkedNotStocked(line)) return [];
    return [
      {
        index,
        name: line.line_name?.trim() || `Line ${index + 1}`,
        reason: line.not_stocked_reason?.trim() ?? '',
      },
    ];
  });
}

function rawOcrWithNotStocked(
  existing: unknown,
  records: readonly NotStockedLineRecord[]
): Prisma.InputJsonValue | undefined {
  if (records.length === 0) {
    if (existing == null) return undefined;
    return existing as Prisma.InputJsonValue;
  }
  const base = isRecord(existing) ? { ...existing } : {};
  return { ...base, notStockedLines: [...records] } as unknown as Prisma.InputJsonValue;
}

function signedInvoiceAmounts(
  item: OcrCommitLine,
  draft: StoredDraftLine | undefined
): { quantity: number; unitCost: number; totalCost: number } {
  const quantity =
    draft?.quantity != null ? draft.quantity : Number.isFinite(item.quantity) ? item.quantity : 0;
  const unitCost = draft?.unit_cost != null ? draft.unit_cost : item.unit_cost;
  const printed = printedLineTotal({
    quantity,
    unit_cost: unitCost,
    line_total_mismatch: draft?.line_total_mismatch,
    line_total_note: draft?.line_total_note,
    printed_line_total: draft?.printed_line_total,
    cost_unreadable: draft?.cost_unreadable,
    not_stocked: draft?.not_stocked,
    not_stocked_reason: draft?.not_stocked_reason,
  });
  return {
    quantity,
    unitCost,
    totalCost: printed != null ? printed : roundCad(quantity * unitCost),
  };
}

export type SupplierMatchCommitLearnLine = {
  supplier_code?: string | null;
  printed_name?: string | null;
  line_name?: string | null;
  product_id?: string | null;
  remember?: boolean;
  unlink_match?: boolean;
  create_new?: boolean;
  product_picked?: boolean;
  match_source?: 'code' | 'learned_name' | 'name' | null;
};

/** Explicit clerk remaps use upsert/delete; everything else is implicit auto-learn (create-if-absent only). */
export function partitionSupplierMatchCommitLines<T extends SupplierMatchCommitLearnLine>(
  lines: readonly T[]
): { explicit: T[]; implicitAutoLearn: T[] } {
  const explicit: T[] = [];
  const implicitAutoLearn: T[] = [];
  for (const line of lines) {
    if (
      line.unlink_match === true ||
      line.remember === true ||
      line.product_picked === true ||
      (line.create_new === true && line.remember !== false)
    ) {
      explicit.push(line);
    } else {
      implicitAutoLearn.push(line);
    }
  }
  return { explicit, implicitAutoLearn };
}

export async function commitInvoiceOcrReceipts(input: {
  staffId: string;
  referenceId: string;
  confirmedItems: OcrCommitLine[];
  invoiceMeta?: OcrInvoiceMeta | null;
  manualReviewOverride?: boolean;
  actorIsManager?: boolean;
  /** Human-confirmed OCR commit. Only a manager may set this, with an audit note. */
  managerPriceOverride?: boolean;
  priceOverrideAuditNote?: string;
  idempotencyKey?: string;
  draftId?: string;
  /** Runs after stock is committed. A failure is logged and does not undo the receipt. */
  afterCommit?: () => Promise<void> | void;
}) {
  if (input.confirmedItems.length === 0) {
    throw new Error('No confirmed invoice lines to receive.');
  }
  try {
    const { findReceivedOrderForInvoiceCommit } = await import(
      '@/lib/domains/orders/receiveAgainstOrder'
    );
    const linkedOrder = await findReceivedOrderForInvoiceCommit({
      draftId: input.draftId,
      supplierId: input.invoiceMeta?.supplierId ?? undefined,
      invoiceNumber: input.invoiceMeta?.invoiceNumber ?? undefined,
    });
    if (linkedOrder) {
      throw new InventoryLedgerError(
        'This invoice is already linked to a received order. Stock was already posted.',
        'ORDER_ALREADY_RECEIVED',
        409,
        { committed: false }
      );
    }
  } catch (error) {
    if (error instanceof InventoryLedgerError) throw error;
    if (prismaErrorCode(error) !== 'P2022') throw error;
  }
  const supplierIdEarly = input.invoiceMeta?.supplierId?.trim() ?? '';
  const relinked = supplierIdEarly
    ? await reapplyCommitLines(input.confirmedItems, supplierIdEarly)
    : input.confirmedItems;
  const confirmedItemsFromRelink = relinked;
  let commitStoredLines: StoredDraftLine[] = [];
  if (input.draftId) {
    const receivingDepartmentRefs = await loadDepartmentWriteRefs(prisma);
    const knownDepartmentCodes = activeReceivingDepartmentCodes(receivingDepartmentRefs);
    const draftRow = await prisma.invoiceOcrDraft.findUnique({
      where: { id: input.draftId },
      select: { payload: true },
    });
    commitStoredLines = readStoredDraftLines(draftRow?.payload, knownDepartmentCodes);
  }
  const confirmedItems = confirmedItemsFromRelink.map((item, index) => {
    const storedUnit = commitStoredLines[index]?.unit?.trim();
    if (!storedUnit || item.unit?.trim()) return item;
    return { ...item, unit: storedUnit };
  });
  const catalogCommittable = confirmedItems.filter((_, index) => !isDockCreditLine(commitStoredLines[index]));
  try {
    assertCommitLinesProductResolved(catalogCommittable);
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
        select: { id: true, name: true },
      })
    : [];
  const productNames = new Map(prefetchedNames.map((row) => [row.id, row.name]));
  assertInvoiceOcrCommitAllowed({
    confirmedItems: confirmedItems.filter(
      (item, index) => !lineSkipsStockPost(item) && !isDockCreditLine(commitStoredLines[index])
    ),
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
  const priceOverrideNote = input.priceOverrideAuditNote?.trim() ?? '';
  await assertManagerPriceOverride(input.staffId, {
    managerPriceOverride: input.managerPriceOverride,
    priceOverrideAuditNote: priceOverrideNote,
  });
  const receivingDepartmentRefs = await loadDepartmentWriteRefs(prisma);
  const knownDepartmentCodes = activeReceivingDepartmentCodes(receivingDepartmentRefs);
  const existingProductIds = [
    ...new Set(
      confirmedItems
        .filter((item) => !ocrLinePostsAsNewCatalogItem(item))
        .map((item) => String(item.product_id ?? '').trim())
        .filter((id) => id.length > 0)
    ),
  ];
  const priorCostRows = existingProductIds.length
    ? await prisma.product.findMany({
        where: { id: { in: existingProductIds } },
        select: { id: true, receiveCaseCost: true },
      })
    : [];
  const priorReceiveCaseCost = new Map(priorCostRows.map((row) => [row.id, row.receiveCaseCost]));
  const posts: Awaited<ReturnType<typeof invoiceLinePostInput>>[] = [];
  for (const [index, item] of confirmedItems.entries()) {
    const identity = resolved.lines[index];
    if (!identity) {
      throw new InventoryLedgerError('A saved invoice line was missing.', 'LINE_MISMATCH', 409, { committed: false });
    }
    const creating = ocrLinePostsAsNewCatalogItem(item);
    const post = await invoiceLinePostInput(
      {
        printedName: commitLineItemName(item),
        productId: creating ? undefined : item.product_id,
        quantity: item.quantity,
        unitCost: item.unit_cost,
        quantityKind: item.quantity_kind === 'cases' ? 'cases' : 'units',
        casePackSize: creating ? newCatalogPack(item) : item.case_pack_size,
        department: item.department_assumed ? undefined : item.department,
        departmentAssumed: item.department_assumed === true,
        supplierCode: item.supplier_code,
        catalogCreateNew: creating,
        ...(creating
          ? {
              retailUnit: packMeasureUnitFromChoice(item.pack_unit),
              currentRetailPrice:
                typeof item.retail_price === 'number' && item.retail_price > 0 ? item.retail_price : 0,
            }
          : {}),
      },
      identity.deliveryId,
      supplierId
    );
    if (creating) post.packSize = newCatalogPack(item);
    else if (typeof item.case_pack_size === 'number' && item.case_pack_size > 0) {
      post.packSize = item.case_pack_size;
    }
    const packChangeChoice = parsePackChangeChoice(item.pack_change_choice);
    if (packChangeChoice) post.packChangeChoice = packChangeChoice;
    const invoiceUnit = item.unit?.trim() || commitStoredLines[index]?.unit?.trim();
    if (invoiceUnit) post.originalUnitAbbrev = invoiceUnit;
    const priorCost = creating
      ? null
      : priorReceiveCaseCost.get(String(item.product_id ?? '').trim());
    if (enforcePriceGuardForCommitLine({ createNew: creating, priorReceiveCaseCost: priorCost })) {
      post.enforcePriceGuard = true;
    }
    if (input.managerPriceOverride === true) {
      post.managerPriceOverride = true;
      post.priceOverrideAuditNote = priceOverrideNote;
    }
    if (isDockCreditLine(commitStoredLines[index])) {
      post.skipStock = true;
    }
    posts.push(post);
  }

  const supplierName = await getSupplierNameById(supplierId);
  await assertReceivingDepartmentsChosen(
    posts.filter((post) => post.skipStock !== true),
    supplierName
  );

  let result: {
    invoiceId: string | null;
    receipts: { transactionId: string; productId: string; unitsAdded: number; onHand: number }[];
    transactionsCreated: number;
  };
  try {
    result = await prisma.$transaction(
      async (tx) => {
        const { findReceivedOrderForInvoiceCommit, lockReceiveAgainstOrderTx } = await import(
          '@/lib/domains/orders/receiveAgainstOrder'
        );
        await lockReceiveAgainstOrderTx(tx, {
          draftId: input.draftId,
          supplierId: input.invoiceMeta?.supplierId ?? undefined,
          invoiceNumber: input.invoiceMeta?.invoiceNumber ?? undefined,
        });
        const linkedOrder = await findReceivedOrderForInvoiceCommit({
          draftId: input.draftId,
          supplierId: input.invoiceMeta?.supplierId ?? undefined,
          invoiceNumber: input.invoiceMeta?.invoiceNumber ?? undefined,
        });
        if (linkedOrder) {
          throw new InventoryLedgerError(
            'This invoice is already linked to a received order. Stock was already posted.',
            'ORDER_ALREADY_RECEIVED',
            409,
            { committed: false }
          );
        }
        let storedLines: StoredDraftLine[] = [];
        if (input.draftId) {
          const locked = await tx.$queryRaw<
            Array<{ consumed_at: Date | null; result: unknown; payload: unknown }>
          >`
            SELECT consumed_at, result, payload FROM invoice_ocr_drafts WHERE id = ${input.draftId} FOR UPDATE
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
          storedLines = readStoredDraftLines(held?.payload, knownDepartmentCodes);
          assertStoredDraftPrices(storedLines);
          await assertManagerNotStocked(
            input.staffId,
            storedLines.some((line) => isMarkedNotStocked(line))
          );
        }
        await tx.$queryRaw`SELECT id FROM "supplier_invoice_documents" WHERE id = ${resolved.documentId} FOR UPDATE`;
        const dockCreditIndexes = new Set(
          storedLines.flatMap((line, index) => (isDockCreditLine(line) ? [index] : []))
        );
        const createdNew = await bulkCreateConfirmedNewItems(
          {
            confirm: true,
            staffId: input.staffId,
            supplierId,
            invoiceNumber: input.invoiceMeta?.invoiceNumber ?? '',
            invoiceDate: dateKey,
            lines: confirmedItems,
            dockCreditLineIndexes: dockCreditIndexes,
          },
          tx
        );
        for (const [index, item] of confirmedItems.entries()) {
          const productId = createdNew.lineProductIds[index];
          const post = posts[index];
          if (!post || !productId || !ocrLinePostsAsNewCatalogItem(item)) continue;
          post.productId = productId;
          post.packSize = newCatalogPack(item);
        }
        const productIdsForCosts = posts
          .map((post) => post.productId?.trim())
          .filter((id): id is string => Boolean(id));
        const costBefore = await loadPreConfirmUnitCosts(tx, productIdsForCosts);
        const settled = await postInvoiceReceiptBatch(tx, posts, {
          staffId: input.staffId,
          supplierName,
          supplierId,
        });
        const postedRows = settled.postedRows;
        const receipts = settled.receipts;
        if (input.managerPriceOverride === true && priceOverrideNote) {
          const suffix = `Manager price override: ${priceOverrideNote}`;
          for (const receipt of receipts) {
            if (!receipt.transactionId) continue;
            const existing = await tx.inventoryTransaction.findUnique({
              where: { id: receipt.transactionId },
              select: { notes: true },
            });
            const base = existing?.notes?.trim() ?? '';
            if (base.includes(suffix)) continue;
            await tx.inventoryTransaction.update({
              where: { id: receipt.transactionId },
              data: { notes: base ? `${base} ${suffix}` : suffix },
            });
          }
        }

        const meta = input.invoiceMeta;
        let invoiceId: string | null = null;
        let invoiceStoreId: string | null = null;
        let createdHeader = false;
        if (meta) {
          const duplicate = vendorInvoiceDuplicateKey({
            supplierId,
            invoiceNumber: meta.invoiceNumber,
            invoiceDate: headerAt,
          });
          const vendorStoreFilter = await vendorInvoiceOperationalStoreWhere();
          const existingHeader = await tx.vendorInvoice.findFirst({
            where: {
              supplierId: duplicate.supplierId,
              invoiceDate: duplicate.invoiceDate,
              invoiceNumber: { in: duplicate.invoiceNumbers },
              ...(vendorStoreFilter ?? {}),
            },
            select: { id: true, storeId: true },
          });
          if (existingHeader) {
            invoiceId = existingHeader.id;
            invoiceStoreId = existingHeader.storeId;
          } else {
            const invoice = await tx.vendorInvoice.create({
              data: {
                storeId: (await storeIdForWrite()) ?? undefined,
                vendorName: meta.vendorName,
                supplierId,
                invoiceNumber: duplicate.storedInvoiceNumber,
                invoiceDate: headerAt,
                totalAmount: meta.totalAmount,
                departmentBreakdown: meta.departmentBreakdown,
                rawOcrJson: rawOcrWithNotStocked(meta.rawOcrJson, notStockedLineRecords(storedLines)),
                status: 'RECEIVED',
              },
              select: { id: true, storeId: true },
            });
            invoiceId = invoice.id;
            invoiceStoreId = invoice.storeId;
            createdHeader = true;
          }
        }

        const packUnitCost = (post: (typeof posts)[number]) => {
          const sellable =
            post.packSize > 0 && post.splitFactor > 0 ? post.packSize / post.splitFactor : 1;
          return sellable > 0 ? post.caseCost / sellable : post.caseCost;
        };
        const sellableQty = (post: (typeof posts)[number]) => {
          const sellable =
            post.packSize > 0 && post.splitFactor > 0 ? post.packSize / post.splitFactor : 1;
          return post.casesReceived * sellable;
        };
        await recordInvoicePriceChangeActivities({
          tx,
          supplierId,
          vendorInvoiceId: invoiceId,
          invoiceRef: meta?.invoiceNumber ?? null,
          actorId: input.staffId,
          posts,
          costBefore,
          packUnitCost,
          storeId: invoiceStoreId,
        });
        await recordAbovePriceListActivities({
          tx,
          supplierId,
          vendorInvoiceId: invoiceId,
          invoiceRef: meta?.invoiceNumber ?? null,
          actorId: input.staffId,
          posts,
          packUnitCost,
          lineQty: sellableQty,
          storeId: invoiceStoreId,
        });

        if (createdHeader && invoiceId) {
          const departmentRefs = await loadDepartmentWriteRefs(tx);
          const lineRows = [];
          for (const [index, item] of confirmedItems.entries()) {
            const draftLine = storedLines[index];
            const lineFacts = draftLine?.unit_cost != null ? draftLine : item;
            if (isNonStockInvoiceLine({ supplierCode: item.supplier_code, itemName: item.line_name, unit: item.unit })) continue;
            if (
              lineSkipsStockPost(lineFacts) ||
              isMarkedNotStocked(lineFacts) ||
              isDockCreditLine(draftLine)
            ) {
              const amounts = signedInvoiceAmounts(item, draftLine);
              const lineDepartment =
                draftLine?.department || item.department || 'PRODUCE';
              const lineDeptPlan = planDepartmentWrite(lineDepartment, departmentRefs);
              lineRows.push({
                invoiceId,
                name: draftLine?.line_name || item.line_name || `Line ${index + 1}`,
                department: lineDeptPlan.department,
                departmentId: lineDeptPlan.departmentId,
                quantity: amounts.quantity,
                unit: draftLine?.unit || 'units',
                unitCost: amounts.unitCost,
                totalCost: amounts.totalCost,
                ...(draftLine?.case_pack_size != null ? { casePackSize: draftLine.case_pack_size } : {}),
                ocrLineConfidence: computeCommitLineConfidence(item, draftLine?.line_name),
              });
              continue;
            }
            if (isZeroDollarReceivingLine({ caseCost: item.unit_cost })) continue;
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
            const { units, unitCost } = resolveInvoiceReceipt(item, slot.casePackSize);
            const quantity = units > 0 ? units : item.quantity;
            const lineDeptPlan = planDepartmentWrite(lineDepartment, departmentRefs);
            lineRows.push({
              invoiceId,
              name: item.line_name ?? slot.productName ?? 'Invoice line',
              department: lineDeptPlan.department,
              departmentId: lineDeptPlan.departmentId,
              quantity,
              unit: 'units',
              unitCost,
              totalCost: Number((unitCost * quantity).toFixed(2)),
              casePackSize: slot.receivePackSize,
              ocrLineConfidence: computeCommitLineConfidence(item, slot.productName),
            });
          }
          if (lineRows.length > 0) {
            await tx.invoiceLineItem.createMany({ data: lineRows });
          }
        }

        if (input.draftId && supplierId) {
          for (let index = 0; index < storedLines.length; index += 1) {
            const draftLine = storedLines[index];
            if (!isDockCreditLine(draftLine)) continue;
            const item = confirmedItems[index];
            if (!item) continue;
            const amounts = signedInvoiceAmounts(item, draftLine);
            await createDockCreditDisposition(tx, {
              externalLogId: `draft:${input.draftId}:line:${index}`,
              itemName: draftLine?.line_name || item.line_name || `Line ${index + 1}`,
              casesReceived: amounts.quantity,
              caseCost: amounts.unitCost,
              supplierId,
              actorId: input.staffId,
              storeId: invoiceStoreId,
            });
          }
        }

        const matchLearnLines = confirmedItems
          .map((item, index) => {
            if (isDockCreditLine(storedLines[index])) return null;
            if (
              lineSkipsStockPost(item) ||
              isNonStockInvoiceLine({
                supplierCode: item.supplier_code,
                itemName: item.line_name,
                unit: item.unit ?? storedLines[index]?.unit,
              })
            ) {
              return null;
            }
            const resolvedProductId =
              posts[index]?.productId?.trim() ||
              settled.slots[index]?.productId?.trim() ||
              item.product_id?.trim() ||
              '';
            return {
              supplier_code: item.supplier_code,
              printed_name: item.printed_name,
              line_name: item.line_name,
              product_id: resolvedProductId,
              remember: item.remember,
              unlink_match: item.unlink_match,
              create_new: item.create_new,
              product_picked: item.product_picked,
              match_source: item.match_source,
              unit: item.unit ?? storedLines[index]?.unit,
            };
          })
          .filter((line): line is NonNullable<typeof line> => line !== null);
        const matchProductIds = [
          ...new Set(
            matchLearnLines
              .map((line) => line.product_id?.trim() ?? '')
              .filter((id) => id.length > 0)
          ),
        ];
        const matchProducts = matchProductIds.length
          ? await tx.product.findMany({
              where: { id: { in: matchProductIds } },
              select: {
                id: true,
                packMeasureUnit: true,
                receivePackSize: true,
                unitType: true,
              },
            })
          : [];
        const matchProductById = new Map(matchProducts.map((row) => [row.id, row]));
        const matchLearnLinesWithPack = matchLearnLines.map((line) => {
          const product = matchProductById.get(line.product_id?.trim() ?? '');
          if (!product) return line;
          return {
            ...line,
            pack_measure_unit: product.packMeasureUnit,
            receive_pack_size: product.receivePackSize,
            unit_type: product.unitType,
          };
        });
        const { explicit, implicitAutoLearn } = partitionSupplierMatchCommitLines(matchLearnLinesWithPack);
        await applySupplierMatchWrites(
          tx,
          supplierId,
          input.staffId,
          planSupplierMatchWrites(explicit, supplierId)
        );
        await applySupplierMatchCreatesIfAbsent(
          tx,
          supplierId,
          input.staffId,
          planSupplierMatchWrites(implicitAutoLearn, supplierId, { autoLearn: true })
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
      { timeout: 45_000 }
    );
  } catch (error) {
    if (error instanceof InventoryLedgerError) throw error;
    if (error instanceof ReceivingDeliveryConflict) {
      throw new InventoryLedgerError(error.message, 'DELIVERY_CONFLICT', 409, { committed: false });
    }
    if (prismaErrorCode(error) === 'P2028') {
      throw new InventoryLedgerError(RECEIPT_TIMEOUT_REASON, 'DELIVERY_CONFLICT', 409, { committed: false });
    }
    if (prismaErrorCode(error) === 'P2002') {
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
