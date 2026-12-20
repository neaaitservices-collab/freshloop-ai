import assert from 'node:assert/strict';
import test from 'node:test';
import { InventoryLocation, TransactionType } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { VOLUMETRIC_SCRAP_REF_PREFIX } from '@/lib/domains/inventory/ledger';
import { batchSumOnHandAllCountLocations } from '@/lib/domains/inventory/countSessions/batchStockAtTimestamp';
import { sumOnHandAllCountLocations } from '@/lib/domains/inventory/countSessions/countAllLocations';
import { getStockAtTimestamp } from '@/lib/domains/inventory/countSessions/stockAtTimestamp';
import { COUNT_LOCATIONS } from '@/lib/domains/inventory/countSessions/countSessionTypes';
import { isFreshloopCiTestDatabase } from '@/lib/testing/databaseTestGuard';

const hasCiDb = isFreshloopCiTestDatabase(process.env.DATABASE_URL);

test('batchSumOnHandAllCountLocations returns empty Map without querying', async () => {
  const client = {
    $queryRaw: () => {
      throw new Error('must not query');
    },
  };
  const result = await batchSumOnHandAllCountLocations([], client as unknown as typeof prisma);
  assert.equal(result.size, 0);
});

test('batchSumOnHandAllCountLocations matches sumOnHandAllCountLocations on Postgres', { skip: !hasCiDb }, async () => {
  const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const staffId = `batch-stock-${stamp}`;
  const cutoff = new Date('2026-06-15T12:00:00.000Z');
  const afterCutoff = new Date('2026-06-15T12:00:01.000Z');
  const atCutoff = new Date('2026-06-15T12:00:00.000Z');

  const productIds: string[] = [];
  const txnIds: string[] = [];
  try {
    const transferProduct = await prisma.product.create({
      data: {
        name: `Batch xfer ${stamp}`,
        department: 'GROCERY',
        unitType: 'UNIT',
        standardCost: 1,
        retailPrice: 2,
        catalogActive: true,
      },
    });
    const scrapProduct = await prisma.product.create({
      data: {
        name: `Batch scrap ${stamp}`,
        department: 'GROCERY',
        unitType: 'UNIT',
        standardCost: 1,
        retailPrice: 2,
        catalogActive: true,
      },
    });
    const emptyProduct = await prisma.product.create({
      data: {
        name: `Batch empty ${stamp}`,
        department: 'GROCERY',
        unitType: 'UNIT',
        standardCost: 1,
        retailPrice: 2,
        catalogActive: true,
      },
    });
    productIds.push(transferProduct.id, scrapProduct.id, emptyProduct.id);

    const createTxn = async (data: Parameters<typeof prisma.inventoryTransaction.create>[0]['data']) => {
      const row = await prisma.inventoryTransaction.create({ data });
      txnIds.push(row.id);
      return row;
    };

    await createTxn({
      productId: transferProduct.id,
      staffId,
      qtyChange: 10,
      transactionType: TransactionType.Receive,
      fromLocation: InventoryLocation.External_Vendor,
      toLocation: InventoryLocation.Main_Storage,
      unitCostAtTime: 1,
      referenceId: `RCV-ms-${stamp}`,
      timestamp: new Date('2026-06-15T10:00:00.000Z'),
    });
    await createTxn({
      productId: transferProduct.id,
      staffId,
      qtyChange: -4,
      transactionType: TransactionType.Adjustment,
      fromLocation: InventoryLocation.Main_Storage,
      toLocation: InventoryLocation.Retail_Floor,
      unitCostAtTime: 1,
      referenceId: `ADJ-${stamp}`,
      timestamp: new Date('2026-06-15T11:00:00.000Z'),
    });
    await createTxn({
      productId: transferProduct.id,
      staffId,
      qtyChange: 4,
      transactionType: TransactionType.Adjustment,
      fromLocation: InventoryLocation.Main_Storage,
      toLocation: InventoryLocation.Retail_Floor,
      unitCostAtTime: 1,
      referenceId: `ADJ-${stamp}-in`,
      timestamp: new Date('2026-06-15T11:00:00.000Z'),
    });
    await createTxn({
      productId: transferProduct.id,
      staffId,
      qtyChange: 2,
      transactionType: TransactionType.Receive,
      fromLocation: InventoryLocation.External_Vendor,
      toLocation: InventoryLocation.Kitchen_Prep,
      unitCostAtTime: 1,
      referenceId: `RCV-kp-${stamp}`,
      timestamp: atCutoff,
    });
    await createTxn({
      productId: transferProduct.id,
      staffId,
      qtyChange: 5,
      transactionType: TransactionType.Receive,
      fromLocation: InventoryLocation.External_Vendor,
      toLocation: InventoryLocation.Deli_Grab_N_Go,
      unitCostAtTime: 1,
      referenceId: `RCV-deli-${stamp}`,
      timestamp: afterCutoff,
    });

    await createTxn({
      productId: scrapProduct.id,
      staffId,
      qtyChange: 100,
      transactionType: TransactionType.Receive,
      fromLocation: InventoryLocation.External_Vendor,
      toLocation: InventoryLocation.Retail_Floor,
      unitCostAtTime: 1,
      referenceId: null,
      timestamp: new Date('2026-06-15T09:00:00.000Z'),
    });
    await createTxn({
      productId: scrapProduct.id,
      staffId,
      qtyChange: -50,
      transactionType: TransactionType.Waste,
      fromLocation: InventoryLocation.Retail_Floor,
      toLocation: InventoryLocation.Waste_Bin,
      unitCostAtTime: 0,
      referenceId: `${VOLUMETRIC_SCRAP_REF_PREFIX}-${stamp}`,
      timestamp: new Date('2026-06-15T09:30:00.000Z'),
    });

    const requests = [
      { productId: transferProduct.id, at: cutoff },
      { productId: scrapProduct.id, at: cutoff },
      { productId: emptyProduct.id, at: cutoff },
      { productId: `  ${transferProduct.id}  `, at: cutoff },
    ];

    const batch = await batchSumOnHandAllCountLocations(requests, prisma);
    assert.equal(batch.get(transferProduct.id.trim()), 8);
    assert.equal(batch.get(scrapProduct.id), 100);
    assert.equal(batch.get(emptyProduct.id), 0);

    for (const productId of [transferProduct.id, scrapProduct.id, emptyProduct.id]) {
      const single = await sumOnHandAllCountLocations(productId, cutoff, prisma);
      assert.equal(batch.get(productId.trim()), single);
    }

    for (const location of COUNT_LOCATIONS) {
      const perLoc = await getStockAtTimestamp(transferProduct.id, location, cutoff, prisma);
      const expectedAtLoc =
        location === InventoryLocation.Main_Storage
          ? 6
          : location === InventoryLocation.Retail_Floor
            ? 4
            : location === InventoryLocation.Kitchen_Prep
              ? 2
              : 0;
      assert.equal(perLoc, expectedAtLoc);
    }

    const summedPerLoc = (
      await Promise.all(
        COUNT_LOCATIONS.map((location) =>
          getStockAtTimestamp(transferProduct.id, location, cutoff, prisma)
        )
      )
    ).reduce((a, b) => a + b, 0);
    assert.equal(Number(summedPerLoc.toFixed(4)), batch.get(transferProduct.id)!);
  } finally {
    if (txnIds.length > 0) {
      await prisma.inventoryTransaction.deleteMany({ where: { id: { in: txnIds } } });
    }
    if (productIds.length > 0) {
      await prisma.product.deleteMany({ where: { id: { in: productIds } } });
    }
  }
});