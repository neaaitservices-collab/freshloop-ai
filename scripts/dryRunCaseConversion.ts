/**
 * READ-ONLY: prints CSV rows estimating case on-hand from the ledger.
 * No database writes.
 *
 * Usage: npx tsx scripts/dryRunCaseConversion.ts
 */
import { prisma } from '@/lib/db/prisma';
import { normalizeProductPackFields } from '@/lib/domains/inventory/stock';
import { sellableUnitsPerCase } from '@/lib/domains/receiving/yieldPricing';

type Row = {
  productId: string;
  name: string;
  onHandSellable: number;
  onHandCasesFromLedger: number | null;
  receivePackSize: number | null;
  splitFactor: number | null;
  casePackSize: number | null;
  latestReceiveQtyCases: number | null;
  latestReceiveSellablePerCase: number | null;
  latestReceivePackSize: number | null;
};

function csvEscape(value: string | number | null): string {
  const raw = value === null || value === undefined ? '' : String(value);
  if (/[",\n]/.test(raw)) return `"${raw.replace(/"/g, '""')}"`;
  return raw;
}

async function main(): Promise<void> {
  const products = await prisma.$queryRaw<Row[]>`
    SELECT
      p.id AS "productId",
      p.name,
      COALESCE(SUM(
        CASE
          WHEN t."To_Location" IN ('Retail_Floor'::"InventoryLocation", 'Deli_Grab_N_Go'::"InventoryLocation") AND t."Qty_Change" > 0 THEN t."Qty_Change"
          WHEN t."From_Location" IN ('Retail_Floor'::"InventoryLocation", 'Deli_Grab_N_Go'::"InventoryLocation") AND t."Qty_Change" < 0 THEN t."Qty_Change"
          ELSE 0
        END
      ), 0)::float8 AS "onHandSellable",
      COALESCE(SUM(
        CASE
          WHEN t."To_Location" IN ('Retail_Floor'::"InventoryLocation", 'Deli_Grab_N_Go'::"InventoryLocation")
            AND COALESCE(t.qty_cases::float8, t."Qty_Change"::float8 / NULLIF(GREATEST(COALESCE(p."casePackSize", 1), 0.000001), 0)) > 0
            THEN COALESCE(t.qty_cases::float8, t."Qty_Change"::float8 / NULLIF(GREATEST(COALESCE(p."casePackSize", 1), 0.000001), 0))
          WHEN t."From_Location" IN ('Retail_Floor'::"InventoryLocation", 'Deli_Grab_N_Go'::"InventoryLocation")
            AND COALESCE(t.qty_cases::float8, t."Qty_Change"::float8 / NULLIF(GREATEST(COALESCE(p."casePackSize", 1), 0.000001), 0)) < 0
            THEN COALESCE(t.qty_cases::float8, t."Qty_Change"::float8 / NULLIF(GREATEST(COALESCE(p."casePackSize", 1), 0.000001), 0))
          ELSE 0
        END
      ), 0)::float8 AS "onHandCasesFromLedger",
      p."receivePackSize",
      p."splitFactor",
      p."casePackSize",
      (
        SELECT r.qty_cases::float8
        FROM "Inventory_Transactions" r
        WHERE r."Product_ID" = p.id
          AND r."Transaction_Type" = 'Receive'::"TransactionType"
          AND r.qty_cases IS NOT NULL
        ORDER BY r."timestamp" DESC
        LIMIT 1
      ) AS "latestReceiveQtyCases",
      (
        SELECT r.snapshot_sellable_per_case::float8
        FROM "Inventory_Transactions" r
        WHERE r."Product_ID" = p.id
          AND r."Transaction_Type" = 'Receive'::"TransactionType"
          AND r.snapshot_sellable_per_case IS NOT NULL
        ORDER BY r."timestamp" DESC
        LIMIT 1
      ) AS "latestReceiveSellablePerCase",
      (
        SELECT r.snapshot_pack_size::float8
        FROM "Inventory_Transactions" r
        WHERE r."Product_ID" = p.id
          AND r."Transaction_Type" = 'Receive'::"TransactionType"
          AND r.snapshot_pack_size IS NOT NULL
        ORDER BY r."timestamp" DESC
        LIMIT 1
      ) AS "latestReceivePackSize"
    FROM products p
    LEFT JOIN "Inventory_Transactions" t ON t."Product_ID" = p.id
    WHERE p."isManufactured" = false
    GROUP BY p.id
    ORDER BY p.name ASC
  `;

  const header = [
    'product_id',
    'name',
    'on_hand_sellable',
    'on_hand_cases_ledger',
    'catalog_receive_pack',
    'catalog_split_factor',
    'catalog_sellable_per_case',
    'inferred_receipt_pack_size',
    'inferred_receipt_sellable_per_case',
    'proposed_cases',
    'confidence',
  ].join(',');

  console.log(header);

  for (const row of products) {
    const pack = normalizeProductPackFields({
      receivePackSize: row.receivePackSize,
      splitFactor: row.splitFactor,
      casePackSize: row.casePackSize,
    });
    const sellable = pack.casePackSize;
    const ledgerCases =
      row.onHandCasesFromLedger !== null && Number.isFinite(row.onHandCasesFromLedger)
        ? Number(row.onHandCasesFromLedger)
        : sellable > 0
          ? Number((row.onHandSellable / sellable).toFixed(6))
          : 0;

    const inferredPack =
      row.latestReceivePackSize !== null && row.latestReceivePackSize > 0
        ? row.latestReceivePackSize
        : pack.receivePackSize;

    const inferredSellable =
      row.latestReceiveSellablePerCase !== null
        ? row.latestReceiveSellablePerCase
        : sellableUnitsPerCase(pack.receivePackSize, pack.splitFactor);

    let confidence = 'low';
    if (row.latestReceiveQtyCases !== null && row.latestReceiveSellablePerCase !== null) {
      confidence = 'high';
    } else if (sellable > 0 && Math.abs(row.onHandSellable - ledgerCases * sellable) < 0.05) {
      confidence = 'medium';
    }

    const line = [
      row.productId,
      row.name,
      Number(row.onHandSellable.toFixed(4)),
      Number(ledgerCases.toFixed(6)),
      pack.receivePackSize,
      pack.splitFactor,
      sellable,
      inferredPack,
      inferredSellable,
      Number(ledgerCases.toFixed(6)),
      confidence,
    ]
      .map((cell) => csvEscape(cell))
      .join(',');

    console.log(line);
  }
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });