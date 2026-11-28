import { fromCents, multiplyMoney, toCents } from '@/lib/utils/money';
import { sumRecognizedGrossSales } from '@/lib/domains/inventory/saleRevenue';
import { computeWastePct, MIN_GROSS_SALES_FOR_WASTE_RATIO } from '@/lib/domains/stats/wasteKpi';
import { enumerateYmd, formatBucketLabel, torontoYmd } from '@/lib/domains/stats/storeTime';

const SCRAP_PREFIX = 'VOL-SCRAP-BUCKET';

export type RoiWasteRow = {
  at: string;
  qty: number;
  fromLocation: string;
  referenceId: string | null;
  notes: string | null;
  department: string;
  productId: string;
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

export function isScrapWasteRow(row: Pick<RoiWasteRow, 'referenceId' | 'notes'>): boolean {
  if (row.referenceId?.startsWith(SCRAP_PREFIX)) return true;
  const notes = row.notes ?? '';
  if (notes.includes('SCRAP_VOLUMETRIC_BUCKET')) return true;
  const lower = notes.toLowerCase();
  return lower.includes('volumetric scrap') || lower.includes('cubeta');
}

/** Dollars stored on the scrap row. Current scrap settings are not applied. */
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

/** Oldest open lot at this product and location. No open lot means the cost is unknown. */
export function fifoUnitCost(
  productId: string,
  location: string,
  lots: readonly RoiLot[]
): number | null {
  const open = lots.filter(
    (lot) =>
      lot.productId === productId &&
      lot.location === location &&
      lot.qtyRemaining > 0 &&
      Number.isFinite(lot.unitCost) &&
      lot.unitCost >= 0
  );
  if (open.length === 0) return null;
  open.sort((a, b) => {
    const expA = a.expirationAt ?? '9999-12-31T00:00:00.000Z';
    const expB = b.expirationAt ?? '9999-12-31T00:00:00.000Z';
    if (expA !== expB) return expA < expB ? -1 : 1;
    if (a.receivedAt === b.receivedAt) return 0;
    return a.receivedAt < b.receivedAt ? -1 : 1;
  });
  return open[0].unitCost;
}

export function wasteLineDollars(row: RoiWasteRow, lots: readonly RoiLot[]): number | null {
  if (isScrapWasteRow(row)) return scrapEstimatedDollars(row.notes);
  const unit = fifoUnitCost(row.productId, row.fromLocation, lots);
  if (unit == null) return null;
  return multiplyMoney(unit, Math.abs(row.qty));
}

export type DepartmentBucket = { id: string; label: string };

export function departmentBucket(row: RoiWasteRow): DepartmentBucket {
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

function inHalfOpen(iso: string, startMs: number, endMs: number): boolean {
  const time = new Date(iso).getTime();
  return time >= startMs && time < endMs;
}

export function sumPeriodWaste(
  rows: readonly RoiWasteRow[],
  lots: readonly RoiLot[],
  hasActivity: boolean
): MoneyFigure {
  if (!hasActivity) return { ok: false, reason: 'No ledger activity in this period.' };
  let cents = 0;
  for (const row of rows) {
    const dollars = wasteLineDollars(row, lots);
    if (dollars == null) {
      return {
        ok: false,
        reason: 'Waste dollars need a FIFO lot cost, or the scrap estimate stored on the row.',
      };
    }
    cents += toCents(dollars);
  }
  return { ok: true, amount: fromCents(cents) };
}

export type MarginFigure =
  | { ok: true; marginPct: number; revenue: number }
  | { ok: false; reason: string };

export function marginForSales(rows: readonly RoiSaleRow[], lots: readonly RoiLot[]): MarginFigure {
  const recognized = sumRecognizedGrossSales([...rows]);
  if (recognized.grossSalesRevenue < MIN_GROSS_SALES_FOR_WASTE_RATIO) {
    return { ok: false, reason: 'Sales are under $100, so margin is not shown.' };
  }
  let cogsCents = 0;
  for (const row of rows) {
    const priced =
      (row.transactionType === 'Sale' || row.transactionType === 'POS_Sale') &&
      row.qtyChange < 0 &&
      typeof row.realizedLineRevenue === 'number' &&
      Number.isFinite(row.realizedLineRevenue) &&
      row.realizedLineRevenue >= 0;
    if (!priced) continue;
    const unit = fifoUnitCost(row.productId, row.fromLocation, lots);
    if (unit == null) {
      return { ok: false, reason: 'Margin needs a FIFO lot cost on every priced sale.' };
    }
    cogsCents += toCents(multiplyMoney(unit, Math.abs(row.qtyChange)));
  }
  const cogs = fromCents(cogsCents);
  const marginPct = Number(
    (((recognized.grossSalesRevenue - cogs) / recognized.grossSalesRevenue) * 100).toFixed(2)
  );
  return { ok: true, marginPct, revenue: recognized.grossSalesRevenue };
}

export type TrendPoint = { day: string; label: string; amount: number };

export function dailyWasteTotals(
  rows: readonly RoiWasteRow[],
  lots: readonly RoiLot[],
  from: string,
  to: string,
  hasActivity: boolean
): { ok: true; points: TrendPoint[] } | { ok: false; reason: string } {
  const waste = sumPeriodWaste(rows, lots, hasActivity);
  if (!waste.ok) return waste;
  const centsByDay = new Map<string, number>();
  for (const row of rows) {
    const dollars = wasteLineDollars(row, lots);
    if (dollars == null) {
      return {
        ok: false,
        reason: 'Waste dollars need a FIFO lot cost, or the scrap estimate stored on the row.',
      };
    }
    const day = torontoYmd(new Date(row.at));
    centsByDay.set(day, (centsByDay.get(day) ?? 0) + toCents(dollars));
  }
  const points = enumerateYmd(from, to).map((day) => ({
    day,
    label: formatBucketLabel(day),
    amount: fromCents(centsByDay.get(day) ?? 0),
  }));
  return { ok: true, points };
}

export type DepartmentTotal = { id: string; label: string; amount: number };

const DEPARTMENT_ORDER = ['produce', 'grocery', 'kitchen'];

export function departmentTotals(
  rows: readonly RoiWasteRow[],
  lots: readonly RoiLot[],
  hasActivity: boolean
): { ok: true; rows: DepartmentTotal[] } | { ok: false; reason: string } {
  const waste = sumPeriodWaste(rows, lots, hasActivity);
  if (!waste.ok) return waste;
  const cents = new Map<string, { label: string; cents: number }>();
  for (const id of DEPARTMENT_ORDER) {
    const label = id === 'produce' ? 'Produce' : id === 'grocery' ? 'Grocery' : 'Kitchen';
    cents.set(id, { label, cents: 0 });
  }
  for (const row of rows) {
    const dollars = wasteLineDollars(row, lots);
    if (dollars == null) {
      return {
        ok: false,
        reason: 'Waste dollars need a FIFO lot cost, or the scrap estimate stored on the row.',
      };
    }
    const bucket = departmentBucket(row);
    const current = cents.get(bucket.id) ?? { label: bucket.label, cents: 0 };
    current.cents += toCents(dollars);
    cents.set(bucket.id, current);
  }
  const rowsOut: DepartmentTotal[] = [];
  for (const id of DEPARTMENT_ORDER) {
    const entry = cents.get(id);
    if (!entry) continue;
    rowsOut.push({ id, label: entry.label, amount: fromCents(entry.cents) });
  }
  const rest = [...cents.entries()]
    .filter(([id]) => !DEPARTMENT_ORDER.includes(id))
    .sort((a, b) => a[1].label.localeCompare(b[1].label));
  for (const [id, entry] of rest) {
    if (entry.cents === 0) continue;
    rowsOut.push({ id, label: entry.label, amount: fromCents(entry.cents) });
  }
  return { ok: true, rows: rowsOut };
}

export type PeriodSlice = { startMs: number; endMs: number; from: string; to: string };

export function sliceRows<T extends { at: string }>(rows: readonly T[], period: PeriodSlice): T[] {
  return rows.filter((row) => inHalfOpen(row.at, period.startMs, period.endMs));
}

export function wastePctFor(waste: MoneyFigure, salesRows: readonly RoiSaleRow[]): number | null {
  if (!waste.ok) return null;
  return computeWastePct(waste.amount, sumRecognizedGrossSales([...salesRows]).grossSalesRevenue);
}

export const SALES_TOO_THIN = 'Sales are under $100, so this percent is not shown.';
export const NO_PRIOR_PERIOD = 'No prior period to compare.';
