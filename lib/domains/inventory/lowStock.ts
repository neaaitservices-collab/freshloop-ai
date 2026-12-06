/**
 * Par alerts for catalog-active, non-manufactured levels (the stock-level query).
 * Below par, out of stock, and forecast suggestions do not overlap.
 *
 * Out of stock uses `hasStockHistory`: true when the stock query's existing
 * `LEFT JOIN Inventory_Transactions` sees at least one ledger row (`COUNT(t.id) > 0`
 * in that same GROUP BY). A never-received SKU stays out of the count. Lots are
 * not consulted; a consumed lot can disappear while the ledger row remains.
 */

export type ParStockRow = {
  onHand: number;
  parUnits: number;
  /** True when this SKU has ever had an inventory ledger row. */
  hasStockHistory?: boolean;
  /** True for in-house recipe / production output SKUs (not vendor-ordered by par). */
  isManufactured?: boolean;
  low?: boolean;
  forecastDriven?: boolean;
};

/** Shelf still has units and is strictly under par. At-par is not below par. Manufactured SKUs are excluded. */
export function isBelowPar(row: {
  onHand: number;
  parUnits: number;
  isManufactured?: boolean;
}): boolean {
  if (row.isManufactured === true) return false;
  return row.onHand > 0 && row.onHand < row.parUnits;
}

export function belowParSkus<
  T extends { onHand: number; parUnits: number; isManufactured?: boolean },
>(levels: T[]): T[] {
  return levels.filter(isBelowPar);
}

export function isOutOfStock(row: {
  onHand: number;
  hasStockHistory?: boolean;
  isManufactured?: boolean;
}): boolean {
  if (row.isManufactured === true) return false;
  return row.onHand <= 0 && row.hasStockHistory === true;
}

/** Empty shelf that has been stocked before. Never-received catalog rows and manufactured SKUs are excluded. */
export function outOfStockSkus<
  T extends { onHand: number; hasStockHistory?: boolean; isManufactured?: boolean },
>(levels: T[]): T[] {
  return levels.filter(isOutOfStock);
}

/**
 * Forecast lines the orders list shows: `low && forecastDriven`, excluding rows
 * already counted as below par or out of stock. `forecastDriven && !low` is omitted.
 */
export function forecastSuggestedSkus<T extends ParStockRow>(levels: T[]): T[] {
  return levels.filter(
    (row) =>
      row.isManufactured !== true &&
      Boolean(row.low) &&
      Boolean(row.forecastDriven) &&
      !isBelowPar(row) &&
      !isOutOfStock(row)
  );
}

/** Same rows as `forecastSuggestedSkus`, with an optional hide (sent lines). Banner count only. */
export function listedForecastLines<T extends ParStockRow>(
  levels: T[],
  isHidden?: (row: T) => boolean
): T[] {
  return forecastSuggestedSkus(levels).filter((row) => !isHidden?.(row));
}

/**
 * Bulk "Approve forecasted POs" set. Every low forecast row that is not sent,
 * including rows already counted as below par or out of stock.
 */
export function forecastApprovalLines<
  T extends { low?: boolean; forecastDriven?: boolean; isManufactured?: boolean },
>(
  levels: T[],
  isSent?: (row: T) => boolean
): T[] {
  return levels.filter(
    (row) =>
      row.isManufactured !== true &&
      Boolean(row.low) &&
      Boolean(row.forecastDriven) &&
      !isSent?.(row)
  );
}

export function stockAlertCounts<T extends ParStockRow>(levels: T[]): {
  belowPar: number;
  outOfStock: number;
  forecastSuggested: number;
} {
  return {
    belowPar: belowParSkus(levels).length,
    outOfStock: outOfStockSkus(levels).length,
    forecastSuggested: forecastSuggestedSkus(levels).length,
  };
}
