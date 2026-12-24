import { Prisma } from '@prisma/client';
import type { StatsStoreScope } from '@/lib/domains/stores/statsStoreScope';

/** Store-scoped, depletion-aware FIFO/FEFO lot pick for COGS lateral joins. */
export function cogsLotLateralSql(
  storeScope: StatsStoreScope | undefined,
  txAlias = 't',
  lotAlias = 'l'
): Prisma.Sql {
  const t = Prisma.raw(`"${txAlias}"`);
  const l = Prisma.raw(`"${lotAlias}"`);
  const storePredicate = cogsLotStorePredicate(storeScope, txAlias, lotAlias);
  return Prisma.sql`
    SELECT ${l}.unit_cost_at_time AS unit_cost
    FROM inventory_lots ${l}
    WHERE ${l}.product_id = ${t}."Product_ID"
      ${storePredicate}
      AND ${l}.location = (CASE WHEN ${t}."Qty_Change" < 0 THEN ${t}."From_Location" ELSE ${t}."To_Location" END)
      AND ${l}.received_at <= ${t}."timestamp"
      AND ${l}.unit_cost_at_time >= 0
    ORDER BY
      (CASE WHEN ${l}.qty_remaining > 0 THEN 0 ELSE 1 END) ASC,
      CASE WHEN ${l}.qty_remaining > 0 THEN ${l}.expiration_date END ASC NULLS LAST,
      CASE WHEN ${l}.qty_remaining > 0 THEN ${l}.received_at END ASC,
      ${l}.received_at DESC
    LIMIT 1
  `;
}

function cogsLotStorePredicate(
  storeScope: StatsStoreScope | undefined,
  txAlias: string,
  lotAlias: string
): Prisma.Sql {
  const t = Prisma.raw(`"${txAlias}"`);
  const l = Prisma.raw(`"${lotAlias}"`);
  if (storeScope?.kind === 'store' && !storeScope.isDefaultStore) {
    return Prisma.sql`AND ${l}.store_id = ${storeScope.storeId}`;
  }
  if (storeScope?.kind === 'store' && storeScope.isDefaultStore) {
    return Prisma.sql`AND (${l}.store_id = ${storeScope.storeId} OR ${l}.store_id IS NULL)`;
  }
  return Prisma.sql`AND ${l}.store_id IS NOT DISTINCT FROM ${t}."store_id"`;
}

/** Valid sale outflows and signed POS refund inflows (negative revenue). */
export function signedSaleRevenueSql(txAlias = 't'): Prisma.Sql {
  const t = Prisma.raw(`"${txAlias}"`);
  return Prisma.sql`(
    (${t}."Qty_Change" < 0 AND ${t}.realized_line_revenue IS NOT NULL AND ${t}.realized_line_revenue >= 0)
    OR (${t}."Qty_Change" > 0 AND ${t}.realized_line_revenue IS NOT NULL AND ${t}.realized_line_revenue < 0)
  )`;
}