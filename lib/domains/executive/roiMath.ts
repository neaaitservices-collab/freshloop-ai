import { fromCents, multiplyMoney, toCents } from '@/lib/utils/money';
import { sumRecognizedGrossSales } from '@/lib/domains/inventory/saleRevenue';
import { enumerateYmd, formatBucketLabel, torontoYmd } from '@/lib/domains/stats/storeTime';
import {
  scrapBucketInputsFromSettings,
  scrapTotalsForBucketCount,
  type ScrapBucketInputs,
} from '@/lib/domains/stats/scrapBucketEconomics';
import { PLATFORM_DEFAULTS } from '@/lib/domains/stats/platformSettingsDefaults';

const SCRAP_PREFIX = 'VOL-SCRAP-BUCKET';
const NUMBER_IN_TEXT = /(\d+(?:\.\d+)?)/;
const JSON_BUCKETS = /"buckets"\s*:\s*(\d+(?:\.\d+)?)/;

export type RoiWasteRow = {
  at: string;
  qty: number;
  fromLocation: string;
  referenceId: string | null;
  notes: string | null;
  department: string;
  productId: string;
  /** Cost written on the waste row. Missing, non-finite, or negative is unknown. */
  unitCostAtTime?: number | null;
  /** Ledger scrap bucket count. When absent, quantity and then the note are used. */
  scrapBucketCount?: number | null;
};

export type RoiSaleRow = {
  at: string;
  qtyChange: number;
  realizedLineRevenue: number | null;
  transactionType: string;
  fromLocation: string;
  productId: string;
};

export type RoiLot = {
  productId: string;
  location: string;
  unitCost: number;
  qtyRemaining: number;
  expirationAt: string | null;
  receivedAt: string;
};

export type MoneyFigure = { ok: true; amount: number } | { ok: false; reason: string };

export function defaultScrapPricing(): ScrapBucketInputs {
  return scrapBucketInputsFromSettings(PLATFORM_DEFAULTS);
}

export function isScrapWasteRow(row: Pick<RoiWasteRow, 'referenceId' | 'notes'>): boolean {
  if (row.referenceId?.startsWith(SCRAP_PREFIX)) return true;
  const notes = row.notes ?? '';
  if (notes.includes('SCRAP_VOLUMETRIC_BUCKET')) return true;
  const lower = notes.toLowerCase();
  return lower.includes('volumetric scrap') || lower.includes('cubeta');
}

/** Dollars stored on the scrap row. Missing means the caller falls back to buckets. */
export function scrapEstimatedDollars(notes: string | null | undefined): number | null {
  if (!notes) return null;
  try {
    const parsed: unknown = JSON.parse(notes);
    if (!parsed || typeof parsed !== 'object' || !('estimatedDollars' in parsed)) return null;
    const value = (parsed as { estimatedDollars?: unknown }).estimatedDollars;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
    return fromCents(toCents(value));
  } catch {
    return null;
  }
}

/**
 * Bucket count for a scrap row that has no stored dollar estimate.
 * Same order as the ledger aggregate: `scrap_bucket_count`, then the absolute
 * quantity. A plain-text row with neither (qty 0) uses the count written in
 * the note, such as "1 cubeta".
 */
export function legacyScrapBuckets(row: Pick<RoiWasteRow, 'qty' | 'notes' | 'scrapBucketCount'>): number {
  if (
    typeof row.scrapBucketCount === 'number' &&
    Number.isFinite(row.scrapBucketCount) &&
    row.scrapBucketCount >= 0
  ) {
    return row.scrapBucketCount;
  }
  const qty = Math.abs(row.qty);
  if (Number.isFinite(qty) && qty > 0) return qty;
  const notes = row.notes ?? '';
  const fromJson = notes.trim().startsWith('{') ? JSON_BUCKETS.exec(notes) : null;
  const match = fromJson ?? NUMBER_IN_TEXT.exec(notes);
  if (!match) return 0;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

export function scrapLineDollars(row: RoiWasteRow, pricing: ScrapBucketInputs): number {
  const stored = scrapEstimatedDollars(row.notes);
  if (stored != null) return stored;
  return scrapTotalsForBucketCount(legacyScrapBuckets(row), pricing).totalDollars;
}

export type DepartmentBucket = { id: string; label: string };

export function departmentBucket(row: Pick<RoiWasteRow, 'referenceId' | 'notes' | 'fromLocation' | 'department'>): DepartmentBucket {
  if (isScrapWasteRow(row) || row.fromLocation === 'Kitchen_Prep') {
    return { id: 'kitchen', label: 'Kitchen' };
  }
  const code = row.department.trim().toUpperCase();
  if (code === 'GROCERY') return { id: 'grocery', label: 'Grocery' };
  if (code === 'PRODUCE') return { id: 'produce', label: 'Produce' };
  if (!code) return { id: 'other', label: 'Other' };
  const label = code
    .toLowerCase()
    .split('_')
    .map((part) => (part ? part.charAt(0).toUpperCase() + part.slice(1) : part))
    .join(' ');
  return { id: code, label };
}

function instant(iso: string): number {
  const time = Date.parse(iso);
  return Number.isNaN(time) ? Number.POSITIVE_INFINITY : time;
}

function compareFifo(a: RoiLot, b: RoiLot): number {
  const expA = a.expirationAt ? instant(a.expirationAt) : Number.POSITIVE_INFINITY;
  const expB = b.expirationAt ? instant(b.expirationAt) : Number.POSITIVE_INFINITY;
  if (expA !== expB) return expA - expB;
  return instant(a.receivedAt) - instant(b.receivedAt);
}

export type LotIndex = ReadonlyMap<string, readonly RoiLot[]>;

function lotKey(productId: string, location: string): string {
  return `${productId}\0${location}`;
}

/** One sorted list per product and location. Depleted lots stay in the list. */
export function indexLots(lots: readonly RoiLot[]): LotIndex {
  const grouped = new Map<string, RoiLot[]>();
  for (const lot of lots) {
    if (!Number.isFinite(lot.unitCost) || lot.unitCost < 0) continue;
    const key = lotKey(lot.productId, lot.location);
    const list = grouped.get(key);
    if (list) list.push(lot);
    else grouped.set(key, [lot]);
  }
  for (const list of grouped.values()) list.sort(compareFifo);
  return grouped;
}

/**
 * FIFO lot that had already been received at `at`.
 * Quantity still on hand is not a filter: a sold-through lot keeps its cost.
 */
export function lotUnitCostAt(
  index: LotIndex,
  productId: string,
  location: string,
  at: string
): number | null {
  const list = index.get(lotKey(productId, location));
  if (!list) return null;
  const atMs = instant(at);
  for (const lot of list) {
    if (instant(lot.receivedAt) <= atMs) return lot.unitCost;
  }
  return null;
}

type PricedLine = { dollars: number } | { omitted: true };

/** Discards use the cost stored on the row. Scrap uses the stored estimate or buckets. */
export function wasteLineDollars(row: RoiWasteRow, pricing: ScrapBucketInputs): PricedLine {
  if (isScrapWasteRow(row)) return { dollars: scrapLineDollars(row, pricing) };
  const unit = row.unitCostAtTime;
  if (typeof unit !== 'number' || !Number.isFinite(unit) || unit < 0) return { omitted: true };
  return { dollars: multiplyMoney(unit, Math.abs(row.qty)) };
}

export function leftOutNote(count: number, kind: 'waste' | 'sale'): string {
  if (!(count > 0)) return '';
  const noun = count === 1 ? 'line' : 'lines';
  return `${count} ${kind} ${noun} left out because cost is unknown.`;
}

export type WasteRollup = {
  cents: number;
  omitted: number;
  byDay: Map<string, number>;
  byDept: Map<string, { label: string; cents: number }>;
};

export function rollupWaste(rows: readonly RoiWasteRow[], pricing: ScrapBucketInputs): WasteRollup {
  const byDay = new Map<string, number>();
  const byDept = new Map<string, { label: string; cents: number }>();
  let cents = 0;
  let omitted = 0;
  for (const row of rows) {
    const priced = wasteLineDollars(row, pricing);
    if ('omitted' in priced) {
      omitted += 1;
      continue;
    }
    const rowCents = toCents(priced.dollars);
    cents += rowCents;
    const day = torontoYmd(new Date(row.at));
    byDay.set(day, (byDay.get(day) ?? 0) + rowCents);
    const bucket = departmentBucket(row);
    const current = byDept.get(bucket.id) ?? { label: bucket.label, cents: 0 };
    current.cents += rowCents;
    byDept.set(bucket.id, current);
  }
  return { cents, omitted, byDay, byDept };
}

export type PeriodWasteFigure =
  | {
      ok: true;
      amount: number;
      omitted: number;
      byDay: Map<string, number>;
      byDept: Map<string, { label: string; cents: number }>;
    }
  | { ok: false; reason: string; omitted: number };

export function wasteFigure(
  rows: readonly RoiWasteRow[],
  pricing: ScrapBucketInputs,
  hasActivity: boolean
): PeriodWasteFigure {
  if (!hasActivity) return { ok: false, reason: 'No ledger activity in this period.', omitted: 0 };
  const rollup = rollupWaste(rows, pricing);
  return {
    ok: true,
    amount: fromCents(rollup.cents),
    omitted: rollup.omitted,
    byDay: rollup.byDay,
    byDept: rollup.byDept,
  };
}

function isPricedSale(row: RoiSaleRow): boolean {
  return (
    (row.transactionType === 'Sale' || row.transactionType === 'POS_Sale') &&
    row.qtyChange < 0 &&
    typeof row.realizedLineRevenue === 'number' &&
    Number.isFinite(row.realizedLineRevenue) &&
    row.realizedLineRevenue >= 0
  );
}

export type PeriodSalesFigure = {
  gross: number;
  marginRevenue: number;
  cogs: number;
  omitted: number;
};

export function salesFigure(rows: readonly RoiSaleRow[], lots: LotIndex): PeriodSalesFigure {
  const recognized = sumRecognizedGrossSales(rows as RoiSaleRow[]);
  let marginRevenueCents = 0;
  let cogsCents = 0;
  let omitted = 0;
  for (const row of rows) {
    if (!isPricedSale(row)) continue;
    const unit = lotUnitCostAt(lots, row.productId, row.fromLocation, row.at);
    if (unit == null) {
      omitted += 1;
      continue;
    }
    marginRevenueCents += toCents(row.realizedLineRevenue ?? 0);
    cogsCents += toCents(multiplyMoney(unit, Math.abs(row.qtyChange)));
  }
  return {
    gross: recognized.grossSalesRevenue,
    marginRevenue: fromCents(marginRevenueCents),
    cogs: fromCents(cogsCents),
    omitted,
  };
}

export type DepartmentTotal = { id: string; label: string; amount: number };

const DEPARTMENT_ORDER = ['produce', 'grocery', 'kitchen'];

export function orderedDepartmentTotals(
  cents: ReadonlyMap<string, { label: string; cents: number }>
): DepartmentTotal[] {
  const copy = new Map(cents);
  for (const id of DEPARTMENT_ORDER) {
    if (copy.has(id)) continue;
    const label = id === 'produce' ? 'Produce' : id === 'grocery' ? 'Grocery' : 'Kitchen';
    copy.set(id, { label, cents: 0 });
  }
  const rowsOut: DepartmentTotal[] = [];
  for (const id of DEPARTMENT_ORDER) {
    const entry = copy.get(id);
    if (!entry) continue;
    rowsOut.push({ id, label: entry.label, amount: fromCents(entry.cents) });
  }
  const rest = [...copy.entries()]
    .filter(([id]) => !DEPARTMENT_ORDER.includes(id))
    .sort((a, b) => a[1].label.localeCompare(b[1].label));
  for (const [id, entry] of rest) {
    if (entry.cents === 0) continue;
    rowsOut.push({ id, label: entry.label, amount: fromCents(entry.cents) });
  }
  return rowsOut;
}

export type TrendPoint = { day: string; label: string; amount: number };

export function trendFromWaste(
  waste: PeriodWasteFigure,
  from: string,
  to: string
): { ok: true; points: TrendPoint[] } | { ok: false; reason: string } {
  if (!waste.ok) return waste;
  const points = enumerateYmd(from, to).map((day) => ({
    day,
    label: formatBucketLabel(day),
    amount: fromCents(waste.byDay.get(day) ?? 0),
  }));
  return { ok: true, points };
}

function inHalfOpen(iso: string, startMs: number, endMs: number): boolean {
  const time = new Date(iso).getTime();
  return time >= startMs && time < endMs;
}

export type PeriodSlice = { startMs: number; endMs: number; from: string; to: string };

export function sliceRows<T extends { at: string }>(rows: readonly T[], period: PeriodSlice): T[] {
  return rows.filter((row) => inHalfOpen(row.at, period.startMs, period.endMs));
}

export const SALES_TOO_THIN = 'Sales are under $100, so this percent is not shown.';
export const NO_PRIOR_PERIOD = 'No prior period to compare.';
export const NO_FULL_DAY = 'This period has no full Toronto day yet.';
