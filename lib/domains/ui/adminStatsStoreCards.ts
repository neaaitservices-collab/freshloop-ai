import type { AllStoresRollupRow } from '@/lib/domains/stats/allStoresRollup';
import { formatCad } from '@/lib/utils/money';

function isNullOrZero(value: number | null): boolean {
  return value == null || value === 0;
}

export function storeCardIsInactive(row: AllStoresRollupRow): boolean {
  return (
    isNullOrZero(row.netSales) &&
    isNullOrZero(row.grossProfit) &&
    isNullOrZero(row.knownWaste) &&
    isNullOrZero(row.netCountVariance) &&
    isNullOrZero(row.inventoryOnHand)
  );
}

export function formatStoreMoney(value: number | null): string {
  if (value == null) return '—';
  return formatCad(value);
}

export function formatStoreVariance(value: number | null): string {
  if (value == null) return '—';
  if (value === 0) return formatCad(0);
  const magnitude = formatCad(Math.abs(value));
  return value > 0 ? `+${magnitude}` : `−${magnitude}`;
}

export function storeTotalStripText(total: Pick<AllStoresRollupRow, 'netSales' | 'grossProfit'>): string {
  return `${formatStoreMoney(total.netSales)} sales · ${formatStoreMoney(total.grossProfit)} profit`;
}

export function storesCountLabel(n: number): string {
  return n === 1 ? '1 location' : `${n} locations`;
}