import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { getDefaultStoreId } from '@/lib/domains/stores/activeStore';
import type { StatsStoreScope } from '@/lib/domains/stores/statsStoreScope';

/** Store-scoped, depletion-aware FIFO/FEFO lot pick for COGS lateral joins. */
export async function cogsLotLateralSql(
  storeScope: StatsStoreScope | undefined,
  txAlias = 't',
  lotAlias = 'l'
): Promise<Prisma.Sql> {
  const t = Prisma.raw(`"${txAlias}"`);
  const l = Prisma.raw(`"${lotAlias}"`);
  const defaultStoreId =
    !storeScope || storeScope.kind === 'all' ? await getDefaultStoreId(prisma) : null;
  const storePredicate = cogsLotStorePredicate(storeScope, txAlias, lotAlias, defaultStoreId);
  return Prisma.sql`
    SELECT sub.unit_cost
    FROM (
      SELECT
        (SUM(c.qty * c.unit_cost) / NULLIF(SUM(c.qty), 0))::float8 AS unit_cost,
        0 AS prio
      FROM inventory_lot_consumptions c
      WHERE c.transaction_id = ${t}."id"
        AND c.qty > 0
      GROUP BY c.transaction_id
      HAVING SUM(c.qty) > 0
      UNION ALL
      SELECT lot_pick.unit_cost, 1 AS prio
      FROM (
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
      ) lot_pick
    ) sub
    ORDER BY sub.prio ASC
    LIMIT 1
  `;
}

function cogsLotStorePredicate(
  storeScope: StatsStoreScope | undefined,
  txAlias: string,
  lotAlias: string,
  defaultStoreId: string | null
): Prisma.Sql {
  const t = Prisma.raw(`"${txAlias}"`);
  const l = Prisma.raw(`"${lotAlias}"`);
  if (storeScope?.kind === 'store' && !storeScope.isDefaultStore) {
    return Prisma.sql`AND ${l}.store_id = ${storeScope.storeId}`;
  }
  if (storeScope?.kind === 'store' && storeScope.isDefaultStore) {
    return Prisma.sql`AND (${l}.store_id = ${storeScope.storeId} OR ${l}.store_id IS NULL)`;
  }
  if (defaultStoreId) {
    return Prisma.sql`AND (
      ${l}.store_id IS NOT DISTINCT FROM ${t}."store_id"
      OR (
        COALESCE(${t}."store_id", ${defaultStoreId}) = ${defaultStoreId}
        AND (${l}.store_id IS NULL OR ${l}.store_id = ${defaultStoreId})
      )
    )`;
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
