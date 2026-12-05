import {
  catalogDuplicateScore,
  matchNormalizedProductName,
  PRODUCT_MATCH_MIN_SCORE,
  scoreProductMatch,
} from '@/lib/domains/inventory/productMatching';
import { inferLineDepartment } from '@/lib/domains/inventory/receivingDepartment';
import { roundCad } from '@/lib/utils/money';

/** Top two fuzzy scores within this many points are too close to auto-pick. */
export const FUZZY_CHECK_GAP = 5;

/** A manager's not-stocked note, after trim. */
export const NOT_STOCKED_REASON_MIN = 3;
export const NOT_STOCKED_REASON_MAX = 500;

/** Strong catalog hit on an unmatched invoice line — hide create-new until the clerk opts in. */
export const INVOICE_STRONG_MATCH_MIN_SCORE = 85;

export type CatalogSuggestion = { id: string; name: string; score: number };

export type InvoiceMatchSource = 'code' | 'learned_name' | 'name';

export interface ReceiveLineFacts {
  quantity?: number | null;
  unitCost?: number | null;
  /** Printed line total when the scan kept one. Absent when it has to be derived. */
  printedTotal?: number | null;
  quantityUnreadable?: boolean;
  costUnreadable?: boolean;
  nameUnreadable?: boolean;
  /** Top two fuzzy candidates cleared the bar and sit within {@link FUZZY_CHECK_GAP}. */
  fuzzyAmbiguous?: boolean;
  requiresApproval?: boolean;
  lineTotalMismatch?: boolean;
  unitInvalid?: boolean;
  departmentAssumed?: boolean;
  matchSource?: InvoiceMatchSource | null;
  /** Printed code from the saved link. A raw unmatched code is never used here. */
  matchPrintedValue?: string | null;
  productId?: string | null;
  createNew?: boolean;
  name?: string | null;
  notStocked?: boolean;
  notStockedReason?: string | null;
}

/** Draft lines and review rows share these facts. Snake and camel names both count. */
export interface ZeroCostLineFacts {
  quantity?: number | null;
  unit_cost?: number | null;
  unitCost?: number | null;
  cost_unreadable?: boolean;
  costUnreadable?: boolean;
  line_total_mismatch?: boolean;
  lineTotalMismatch?: boolean;
  line_total_note?: string | null;
  printed_line_total?: number | null;
  printedTotal?: number | null;
  not_stocked?: boolean;
  notStocked?: boolean;
  not_stocked_reason?: string | null;
  notStockedReason?: string | null;
}

export function notStockedReasonText(line: ZeroCostLineFacts): string {
  const raw = line.not_stocked_reason ?? line.notStockedReason ?? '';
  return raw.trim();
}

export function notStockedReasonAccepted(reason: string | null | undefined): boolean {
  const trimmed = reason?.trim() ?? '';
  return trimmed.length >= NOT_STOCKED_REASON_MIN && trimmed.length <= NOT_STOCKED_REASON_MAX;
}

/** A manager marked this line not stocked and left a usable reason. */
export function isMarkedNotStocked(line: ZeroCostLineFacts): boolean {
  const flagged = line.not_stocked === true || line.notStocked === true;
  return flagged && notStockedReasonAccepted(notStockedReasonText(line));
}

function finiteNumber(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function lineUnitCost(line: ZeroCostLineFacts): number | null {
  return finiteNumber(line.unit_cost) ?? finiteNumber(line.unitCost);
}

export function lineQuantity(line: ZeroCostLineFacts): number | null {
  return finiteNumber(line.quantity);
}

/**
 * Printed line total. A matching line uses quantity × unit cost.
 * A mismatch with no readable printed total stays unknown.
 */
export function printedLineTotal(line: ZeroCostLineFacts): number | null {
  const explicit = finiteNumber(line.printed_line_total) ?? finiteNumber(line.printedTotal);
  if (explicit != null) return roundCad(explicit);
  const note = line.line_total_note ?? '';
  const match = /printed total (-?\d+(?:\.\d+)?)/i.exec(note);
  if (match?.[1]) {
    const parsed = Number(match[1]);
    if (Number.isFinite(parsed)) return roundCad(parsed);
  }
  const mismatch = line.line_total_mismatch === true || line.lineTotalMismatch === true;
  if (mismatch) return null;
  const quantity = lineQuantity(line);
  const cost = lineUnitCost(line);
  if (quantity != null && cost != null) return roundCad(quantity * cost);
  if (cost != null && cost <= 0) return 0;
  return null;
}

export function isNegativeQuantityLine(line: ZeroCostLineFacts): boolean {
  const quantity = lineQuantity(line);
  return quantity != null && quantity < 0;
}

function costWasNotRead(line: ZeroCostLineFacts): boolean {
  return line.cost_unreadable === true || line.costUnreadable === true;
}

/**
 * A true credit or a $0 line: nothing is received.
 * A negative quantity is the same, even when the unit cost is positive.
 */
export function isNonStockCreditLine(line: ZeroCostLineFacts): boolean {
  if (isNegativeQuantityLine(line)) return true;
  if (isMarkedNotStocked(line)) return true;
  if (costWasNotRead(line)) return false;
  const cost = lineUnitCost(line);
  if (cost == null || cost > 0) return false;
  const printed = printedLineTotal(line);
  return printed != null && printed <= 0;
}

/**
 * Unit cost was read as $0 or less, but the printed line total is positive
 * (or could not be read). Confirm stays blocked until a price is entered.
 */
export function isZeroCostMisread(line: ZeroCostLineFacts): boolean {
  if (isNegativeQuantityLine(line) || isMarkedNotStocked(line) || costWasNotRead(line)) return false;
  const cost = lineUnitCost(line);
  if (cost == null || cost > 0) return false;
  const printed = printedLineTotal(line);
  if (printed == null) return true;
  return printed > 0;
}

/** Catalog match and create-new are not required for these lines. */
export function lineSkipsCatalogResolution(line: ZeroCostLineFacts): boolean {
  return isNonStockCreditLine(line) || isZeroCostMisread(line);
}

/** These lines never become a receipt or a new SKU. */
export function lineSkipsStockPost(line: ZeroCostLineFacts): boolean {
  return isNonStockCreditLine(line) || isZeroCostMisread(line);
}

export function fuzzyCandidatesNeedCheck(
  score: number | null | undefined,
  runnerUp: number | null | undefined,
  threshold = PRODUCT_MATCH_MIN_SCORE
): boolean {
  if (typeof score !== 'number' || typeof runnerUp !== 'number') return false;
  if (score < threshold || runnerUp < threshold) return false;
  return score - runnerUp <= FUZZY_CHECK_GAP;
}

/**
 * Check is only a close fuzzy pair, or a quantity or cost the scan could not read.
 * A supplier code or a learned name is never a close-pair Check.
 */
export function lineNeedsCheck(line: ReceiveLineFacts): boolean {
  if (isNonStockCreditLine(line)) return false;
  if (line.quantityUnreadable === true || line.costUnreadable === true) return true;
  if (isZeroCostMisread(line)) return true;
  if (line.matchSource === 'code' || line.matchSource === 'learned_name') return false;
  return line.fuzzyAmbiguous === true;
}

function nameWasNotRead(line: ReceiveLineFacts): boolean {
  if (line.nameUnreadable === true) return true;
  const name = line.name?.trim() ?? '';
  return !name || name.startsWith('Unread line ');
}

function matched(line: ReceiveLineFacts): boolean {
  return Boolean(line.productId?.trim()) && line.createNew !== true;
}

/** One pill. Earlier rules win, so a line never shows two messages. */
export function receiveLinePill(line: ReceiveLineFacts): string {
  if (isNonStockCreditLine(line)) return 'Not stocked';
  if (line.quantityUnreadable === true) return 'Check: qty not read';
  if (line.costUnreadable === true) return 'Check: price not read';
  if (isZeroCostMisread(line)) return 'Check';
  if (line.fuzzyAmbiguous === true && line.matchSource !== 'code' && line.matchSource !== 'learned_name') {
    return 'Check: pick one';
  }
  if (nameWasNotRead(line)) return 'Name not read';
  if (line.requiresApproval === true) return 'Price jump';
  if (line.lineTotalMismatch === true) return "Total doesn't add up";
  if (line.unitInvalid === true) return 'Check unit';
  if (line.departmentAssumed === true && inferLineDepartment(line.name ?? '') == null) {
    return 'Pick department';
  }
  if (line.matchSource === 'code' && matched(line)) {
    const code = line.matchPrintedValue?.trim();
    return code ? `Matched by code · ${code}` : 'Matched by code';
  }
  if (line.matchSource === 'learned_name' && matched(line)) return 'Matched by saved name';
  if (matched(line)) return 'Matched';
  if (line.createNew === true) return 'Will create new SKU';
  return 'Pick catalog item';
}

export type ReviewBucket = 'matched' | 'new' | 'check' | 'not_stocked';

/** Every line lands in one bucket so the chips add up to the line count. */
export function reviewBucket(line: ReceiveLineFacts): ReviewBucket {
  if (isNonStockCreditLine(line)) return 'not_stocked';
  if (lineNeedsCheck(line)) return 'check';
  if (matched(line)) return 'matched';
  return 'new';
}

export function reviewCounts(lines: readonly ReceiveLineFacts[]): {
  matched: number;
  created: number;
  check: number;
  notStocked: number;
} {
  let matchedCount = 0;
  let created = 0;
  let check = 0;
  let notStocked = 0;
  for (const line of lines) {
    const bucket = reviewBucket(line);
    if (bucket === 'check') check += 1;
    else if (bucket === 'not_stocked') notStocked += 1;
    else if (bucket === 'new') created += 1;
    else matchedCount += 1;
  }
  return { matched: matchedCount, created, check, notStocked };
}

export function reviewChipLabel(counts: {
  matched: number;
  created: number;
  check: number;
  notStocked?: number;
}): string {
  const base = `Matched ${counts.matched} · New ${counts.created} · Check ${counts.check}`;
  return counts.notStocked ? `${base} · Not stocked ${counts.notStocked}` : base;
}

/** Invoice-level copy stays in the short list. Per-line gaps are the pill. */
export function isInvoiceLevelBlocker(blocker: string): boolean {
  if (!blocker.trim()) return false;
  if (/do not agree on the invoice date/i.test(blocker)) return false;
  if (/^Line \d+\b/.test(blocker)) return false;
  return true;
}

/** Unmatched lines stay unresolved until the clerk picks a catalog SKU or sets create_new. */
export function withDefaultCreateNew<
  T extends { product_id?: string | null; product_picked?: boolean; create_new?: boolean },
>(lines: readonly T[]): Array<T & { create_new?: boolean }> {
  return lines.map((line) => {
    if (line.create_new === true) return line;
    if (line.product_id?.trim()) return line;
    return { ...line, create_new: false };
  });
}

export function lineNeedsCatalogResolution(line: {
  product_id?: string | null;
  create_new?: boolean;
}): boolean {
  if (line.create_new === true) return false;
  return !line.product_id?.trim();
}

/** A new SKU is created only when the clerk explicitly chose create-new. */
export function ocrLinePostsAsNewCatalogItem(line: {
  product_id?: string | null;
  create_new?: boolean;
}): boolean {
  return line.create_new === true && !line.product_id?.trim();
}

export function productResolutionBlockers(
  lines: ReadonlyArray<{ product_id?: string | null; create_new?: boolean; line_name?: string | null }>
): string[] {
  return lines.flatMap((line, index) => {
    if (!lineNeedsCatalogResolution(line)) return [];
    const label = line.line_name?.trim() || `Line ${index + 1}`;
    return [
      `${label} is not matched to the catalog. Search for an existing product or choose Create new item.`,
    ];
  });
}

export const INVOICE_PRODUCT_RESOLUTION_HINT =
  'Match this line to a catalog product or choose Create new item before receiving.';

function supplierTie(supplier: string | null | undefined, productSupplier: string | null | undefined): number {
  const wanted = supplier?.trim().toLowerCase() ?? '';
  if (!wanted) return 0;
  return productSupplier?.trim().toLowerCase() === wanted ? 1 : 0;
}

export function rankCatalogCandidatesForInvoiceLine<
  T extends { id: string; name: string; supplier?: string | null },
>(
  lineName: string,
  catalog: readonly T[],
  limit = 3,
  supplier?: string | null
): CatalogSuggestion[] {
  const trimmed = lineName.trim();
  if (!trimmed || catalog.length === 0) return [];
  const scored = catalog.map((product) => ({
    id: product.id,
    name: product.name,
    supplier: product.supplier,
    score: Number(
      Math.max(scoreProductMatch(trimmed, product.name), catalogDuplicateScore(trimmed, product.name)).toFixed(1)
    ),
  }));
  return scored
    .filter((row) => row.score >= PRODUCT_MATCH_MIN_SCORE)
    .sort(
      (a, b) =>
        b.score - a.score ||
        supplierTie(supplier, b.supplier) - supplierTie(supplier, a.supplier) ||
        a.name.localeCompare(b.name)
    )
    .slice(0, limit)
    .map(({ id, name, score }) => ({ id, name, score }));
}

/** Clear winner among existing catalog names for an unmatched OCR line. */
export function invoiceLineStrongCatalogMatch<
  T extends { id: string; name: string; supplier?: string | null },
>(lineName: string, catalog: readonly T[], supplier?: string | null): CatalogSuggestion | null {
  const exact = matchNormalizedProductName(lineName, catalog);
  if (exact) return { id: exact.id, name: exact.name, score: 100 };
  const ranked = rankCatalogCandidatesForInvoiceLine(lineName, catalog, 2, supplier);
  const top = ranked[0];
  if (!top || top.score < INVOICE_STRONG_MATCH_MIN_SCORE) return null;
  const runnerUp = ranked[1];
  if (!runnerUp || top.score - runnerUp.score > FUZZY_CHECK_GAP) return top;
  const topRow = catalog.find((row) => row.id === top.id);
  const runnerRow = catalog.find((row) => row.id === runnerUp.id);
  if (supplierTie(supplier, topRow?.supplier) > supplierTie(supplier, runnerRow?.supplier)) return top;
  return null;
}

export function shouldHideCreateNewSkuButton(
  strong: CatalogSuggestion | null,
  createNew: boolean
): boolean {
  return strong !== null && createNew !== true;
}

export function assertCommitLinesProductResolved(
  lines: ReadonlyArray<{
    product_id?: string | null;
    create_new?: boolean;
    line_name?: string | null;
    unit_cost?: number;
    quantity?: number;
    line_total_mismatch?: boolean;
    line_total_note?: string;
    printed_line_total?: number;
    cost_unreadable?: boolean;
    not_stocked?: boolean;
    not_stocked_reason?: string;
  }>
): void {
  const blockers = productResolutionBlockers(lines.filter((line) => !lineSkipsCatalogResolution(line)));
  if (blockers.length === 0) return;
  throw new Error(blockers[0] ?? INVOICE_PRODUCT_RESOLUTION_HINT);
}
