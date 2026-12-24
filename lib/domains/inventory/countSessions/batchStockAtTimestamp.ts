import { Prisma, type PrismaClient } from '@prisma/client';
import { VOLUMETRIC_SCRAP_REF_PREFIX } from '@/lib/domains/inventory/ledger';
import { operationalStoreSql } from '@/lib/domains/stores/operationalStorePredicate';
import type { OperationalStoreScope } from '@/lib/domains/stores/operationalStoreScope';

type Db = Prisma.TransactionClient | PrismaClient;

const COUNT_LOCATION_SQL = Prisma.sql`('Main_Storage'::"InventoryLocation", 'Retail_Floor'::"InventoryLocation", 'Kitchen_Prep'::"InventoryLocation", 'Deli_Grab_N_Go'::"InventoryLocation")`;

/**
 * Ledger on-hand summed across all count locations at each product's cutoff (inclusive).
 */
export async function batchSumOnHandAllCountLocations(
  requests: ReadonlyArray<{ productId: string; at: Date }>,
  client: Db,
  storeScope?: OperationalStoreScope
): Promise<Map<string, number>> {
  if (requests.length === 0) {
    return new Map();
  }

  const byProduct = new Map<string, Date>();
  for (const req of requests) {
    const productId = req.productId.trim();
    byProduct.set(productId, req.at);
  }

  const result = new Map<string, number>();
  for (const productId of byProduct.keys()) {
    result.set(productId, 0);
  }

  const tuples = [...byProduct.entries()].map(
    ([productId, at]) => Prisma.sql`(${productId}, ${at}::timestamptz)`
  );

  const rows = await client.$queryRaw<Array<{ product_id: string; total: number | null }>>(
    Prisma.sql`
      WITH req AS (
        SELECT * FROM (VALUES ${Prisma.join(tuples)}) AS v(product_id, cutoff)
      )
      SELECT
        req.product_id,
        COALESCE(SUM(t."Qty_Change"), 0)::float8 AS total
      FROM req
      LEFT JOIN "Inventory_Transactions" t
        ON t."Product_ID" = req.product_id
        AND t."timestamp" <= req.cutoff
        AND (t."Reference_ID" IS NULL OR t."Reference_ID" NOT LIKE ${`${VOLUMETRIC_SCRAP_REF_PREFIX}%`})
        AND (
          (
            t."To_Location" IN ${COUNT_LOCATION_SQL}
            AND t."Qty_Change" > 0
          )
          OR (
            t."From_Location" IN ${COUNT_LOCATION_SQL}
            AND t."Qty_Change" < 0
          )
        )
        ${operationalStoreSql(storeScope, 't')}
      GROUP BY req.product_id
    `
  );

  for (const row of rows) {
    result.set(row.product_id, Number((row.total ?? 0).toFixed(4)));
  }

  return result;
}