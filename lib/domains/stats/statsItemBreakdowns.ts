import { formatNetSalesUnits } from '@/lib/domains/stats/netSalesBreakdown';
import { formatCad, fromCents, toCents } from '@/lib/utils/money';

export type StatsItemKind = 'discard' | 'scrap' | 'loss' | 'gain' | 'mixed';

export interface StatsItemRow {
  id: string;
  name: string;
  unitType: string | null;
  qty: number;
  unitCost: number | null;
  amount: number;
  kind?: StatsItemKind;
  buckets?: number;
}

export interface StatsItemBreakdown {
  total: number;
  items: StatsItemRow[];
}

function num(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function compareAmountDesc(a: StatsItemRow, b: StatsItemRow): number {
  if (b.amount !== a.amount) return b.amount - a.amount;
  const nameCmp = a.name.localeCompare(b.name, 'en', { sensitivity: 'base' });
  if (nameCmp !== 0) return nameCmp;
  return a.id.localeCompare(b.id, 'en', { sensitivity: 'base' });
}

function compareAbsAmountDesc(a: StatsItemRow, b: StatsItemRow): number {
  const absDiff = Math.abs(b.amount) - Math.abs(a.amount);
  if (absDiff !== 0) return absDiff;
  return compareAmountDesc(a, b);
}

function scrapBucketRowName(productName: string | null | undefined): string {
  const trimmed = productName?.trim();
  if (trimmed) return `${trimmed} (Scrap buckets)`;
  return 'Scrap buckets';
}

function finalizeBreakdown(items: StatsItemRow[]): StatsItemBreakdown {
  const totalCents = items.reduce((sum, row) => sum + toCents(row.amount), 0);
  return { total: fromCents(totalCents), items };
}

export interface CogsByItemRawRow {
  productId: string;
  productName: string | null;
  unitType: string | null;
  qty: number;
  cogsCents: number;
}

export function buildCogsByItemBreakdown(rows: readonly CogsByItemRawRow[]): StatsItemBreakdown {
  const items: StatsItemRow[] = [];
  for (const row of rows) {
    const cogsCents = Math.round(num(row.cogsCents));
    if (cogsCents === 0) continue;
    const qty = num(row.qty);
    const amount = fromCents(cogsCents);
    const unitCost = qty > 0 ? fromCents(Math.round(cogsCents / qty)) : null;
    items.push({
      id: row.productId,
      name: row.productName?.trim() || 'Unmapped product',
      unitType: row.unitType,
      qty,
      unitCost,
      amount,
    });
  }
  items.sort(compareAmountDesc);
  return finalizeBreakdown(items);
}

export interface KnownWasteByItemRawRow {
  productId: string | null;
  productName: string | null;
  unitType: string | null;
  discardQty: number;
  discardCents: number;
  scrapCents: number;
  fallbackBuckets: number;
  scrapBucketCount: number;
}

export function buildKnownWasteByItemBreakdown(
  rows: readonly KnownWasteByItemRawRow[],
  fallbackBucketDollars: number
): StatsItemBreakdown {
  const items: StatsItemRow[] = [];
  let combinedScrapCents = 0;
  let combinedBuckets = 0;

  for (const row of rows) {
    const discardCents = Math.round(num(row.discardCents));
    const scrapCents = Math.round(num(row.scrapCents));
    const fallbackBuckets = num(row.fallbackBuckets);
    const scrapBucketCount = num(row.scrapBucketCount);
    const fallbackCents = toCents(fallbackBuckets * fallbackBucketDollars);

    if (discardCents > 0) {
      const qty = num(row.discardQty);
      const amount = fromCents(discardCents);
      const unitCost = qty > 0 ? fromCents(Math.round(discardCents / qty)) : null;
      const productId = row.productId ?? 'unmapped-discard';
      items.push({
        id: `discard-${productId}`,
        name: row.productName?.trim() || 'Unmapped discard',
        unitType: row.unitType,
        qty,
        unitCost,
        amount,
        kind: 'discard',
      });
    }

    const productScrapCents = scrapCents + fallbackCents;
    if (productScrapCents > 0) {
      if (row.productId) {
        items.push({
          id: `scrap-${row.productId}`,
          name: scrapBucketRowName(row.productName),
          unitType: null,
          qty: 0,
          unitCost: null,
          amount: fromCents(productScrapCents),
          kind: 'scrap',
          buckets: scrapBucketCount > 0 ? scrapBucketCount : fallbackBuckets,
        });
      } else {
        combinedScrapCents += productScrapCents;
        combinedBuckets += scrapBucketCount > 0 ? scrapBucketCount : fallbackBuckets;
      }
    }
  }

  if (combinedScrapCents > 0) {
    items.push({
      id: 'scrap-combined',
      name: 'Scrap buckets',
      unitType: null,
      qty: 0,
      unitCost: null,
      amount: fromCents(combinedScrapCents),
      kind: 'scrap',
      buckets: combinedBuckets,
    });
  }

  items.sort(compareAmountDesc);
  return finalizeBreakdown(items);
}

export interface CountVarianceByItemRawRow {
  productId: string;
  productName: string | null;
  unitType: string | null;
  varianceQty: number;
  amountCents: number;
}

export function buildCountVarianceByItemBreakdown(
  rows: readonly CountVarianceByItemRawRow[]
): StatsItemBreakdown {
  const items: StatsItemRow[] = [];
  for (const row of rows) {
    const amountCents = Math.round(num(row.amountCents));
    if (amountCents === 0 && num(row.varianceQty) === 0) continue;
    const amount = fromCents(amountCents);
    const qty = num(row.varianceQty);
    items.push({
      id: row.productId,
      name: row.productName?.trim() || 'Unmapped product',
      unitType: row.unitType,
      qty,
      unitCost: null,
      amount,
      kind: amountCents > 0 ? 'gain' : amountCents < 0 ? 'loss' : 'mixed',
    });
  }
  items.sort(compareAbsAmountDesc);
  return finalizeBreakdown(items);
}

export interface InventoryByItemRawRow {
  productId: string;
  productName: string;
  unitType: string | null;
  onHand: number;
  unitCost: number;
}

export function buildInventoryByItemBreakdown(rows: readonly InventoryByItemRawRow[]): StatsItemBreakdown {
  const items: StatsItemRow[] = [];
  let total = 0;
  for (const row of rows) {
    const onHand = num(row.onHand);
    if (!(onHand > 0)) continue;
    const unitCost = num(row.unitCost);
    const lineValue = onHand * unitCost;
    if (!(lineValue > 0)) continue;
    total += lineValue;
    items.push({
      id: row.productId,
      name: row.productName,
      unitType: row.unitType,
      qty: onHand,
      unitCost: unitCost > 0 ? unitCost : null,
      amount: Number(lineValue.toFixed(2)),
    });
  }
  items.sort(compareAmountDesc);
  return { total: Number(total.toFixed(2)), items };
}

export function formatStatsItemQty(qty: number, unitType: string | null): string {
  return formatNetSalesUnits(qty, unitType);
}

export function formatStatsItemDetail(row: StatsItemRow, mode: 'cogs' | 'waste' | 'variance' | 'inventory'): string {
  if (mode === 'waste' && row.kind === 'scrap') {
    const buckets = row.buckets ?? 0;
    const n = Number.isInteger(buckets) ? String(buckets) : String(Math.round(buckets * 10) / 10);
    return `${n} bucket${buckets === 1 ? '' : 's'}`;
  }
  if (mode === 'variance') {
    const signed = row.qty > 0 ? `+${formatStatsItemQty(row.qty, row.unitType)}` : formatStatsItemQty(row.qty, row.unitType);
    return `${signed} variance`;
  }
  const qtyPart = `${formatStatsItemQty(row.qty, row.unitType)}`;
  if (mode === 'cogs' || mode === 'inventory') {
    const cost = row.unitCost != null && row.unitCost > 0 ? row.unitCost : null;
    if (mode === 'cogs') return cost != null ? `${qtyPart} sold · ${formatCad(cost)}/unit` : `${qtyPart} sold`;
    return cost != null ? `${qtyPart} on hand · ${formatCad(cost)}/unit` : `${qtyPart} on hand`;
  }
  return qtyPart;
}

export function formatVarianceItemMoney(amount: number): string {
  if (amount > 0) return `+${formatCad(amount)}`;
  if (amount < 0) return `−${formatCad(Math.abs(amount))}`;
  return formatCad(amount);
}

function readItemRow(value: unknown): StatsItemRow | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  const id = typeof row.id === 'string' ? row.id : '';
  const name = typeof row.name === 'string' ? row.name : '';
  const unitType =
    row.unitType == null ? null : typeof row.unitType === 'string' ? row.unitType : null;
  const qty = Number(row.qty);
  const unitCost = row.unitCost == null ? null : Number(row.unitCost);
  const amount = Number(row.amount);
  if (!id || !name || !Number.isFinite(qty) || !Number.isFinite(amount)) return null;
  if (unitCost != null && !Number.isFinite(unitCost)) return null;
  const kindRaw = row.kind;
  const kind =
    kindRaw === 'discard' ||
    kindRaw === 'scrap' ||
    kindRaw === 'loss' ||
    kindRaw === 'gain' ||
    kindRaw === 'mixed'
      ? kindRaw
      : undefined;
  const buckets = row.buckets == null ? undefined : Number(row.buckets);
  if (buckets != null && !Number.isFinite(buckets)) return null;
  return { id, name, unitType, qty, unitCost, amount, kind, buckets };
}

export function readStatsItemBreakdown(value: unknown): StatsItemBreakdown | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  const total = Number(row.total);
  if (!Number.isFinite(total)) return null;
  if (!Array.isArray(row.items)) return null;
  const itemsRaw = row.items;
  const items = itemsRaw
    .map((entry) => readItemRow(entry))
    .filter((item): item is StatsItemRow => item != null);
  if (itemsRaw.length > 0 && items.length === 0) return null;
  return { total, items };
}