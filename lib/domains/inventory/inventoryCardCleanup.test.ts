import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { TransactionType } from '@prisma/client';
import { prisma } from '@/lib/domains/inventory/ledger';
import {
  getStockLevel,
  postReceipt,
  updateCase,
} from '@/lib/domains/inventory/stock';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';

const hasDb = canRunDbIntegrationTests();

async function connectOrSkip(t: { skip: (reason?: string) => void }): Promise<boolean> {
  try {
    await prisma.$connect();
    return true;
  } catch {
    t.skip('Database unreachable.');
    return false;
  }
}

test('pack rescale writes qty_cases 0 when pack increases', { skip: !hasDb }, async (t) => {
  if (!(await connectOrSkip(t))) return;

  const stamp = `inv-card-pack-up-${Date.now()}`;
  const product = await prisma.product.create({
    data: {
      name: `Inv card pack up ${stamp}`,
      department: 'PRODUCE',
      casePackSize: 1,
      receivePackSize: 1,
      splitFactor: 1,
      standardCost: 1,
      retailPrice: 2,
      shelfLifeDays: 7,
    },
  });

  t.after(async () => {
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.product.delete({ where: { id: product.id } });
  });

  const receipt = await postReceipt({
    itemName: product.name,
    productId: product.id,
    casesReceived: 1,
    caseCost: 1,
    packSize: 1,
    splitFactor: 1,
    retailPrice: 2,
    staffId: `staff-${stamp}`,
    department: 'PRODUCE',
    supplier: 'Dock',
  });
  assert.equal(receipt.posted, true);

  await updateCase({
    productId: product.id,
    packSize: 8,
    splitFactor: 1,
    retailUnit: 'units',
  });

  const adjustments = await prisma.inventoryTransaction.findMany({
    where: {
      productId: product.id,
      transactionType: TransactionType.Adjustment,
      notes: { contains: 'Pack size' },
    },
  });
  assert.equal(adjustments.length, 1);
  assert.equal(Number(adjustments[0].qtyCases), 0);
  assert.equal(Number(adjustments[0].qtyChange), 7);
  assert.match(adjustments[0].notes ?? '', /kept 1 cases/i);

  const level = await getStockLevel(product.id);
  assert.equal(level.onHand, 8);
});

test('pack rescale writes qty_cases 0 when pack decreases', { skip: !hasDb }, async (t) => {
  if (!(await connectOrSkip(t))) return;

  const stamp = `inv-card-pack-down-${Date.now()}`;
  const product = await prisma.product.create({
    data: {
      name: `Inv card pack down ${stamp}`,
      department: 'PRODUCE',
      casePackSize: 24,
      receivePackSize: 24,
      splitFactor: 1,
      standardCost: 1,
      retailPrice: 2,
      shelfLifeDays: 7,
    },
  });

  t.after(async () => {
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.product.delete({ where: { id: product.id } });
  });

  await postReceipt({
    itemName: product.name,
    productId: product.id,
    casesReceived: 2,
    caseCost: 1,
    packSize: 24,
    splitFactor: 1,
    retailPrice: 2,
    staffId: `staff-${stamp}`,
    department: 'PRODUCE',
    supplier: 'Dock',
  });

  await updateCase({
    productId: product.id,
    packSize: 12,
    splitFactor: 1,
    retailUnit: 'units',
  });

  const adjustments = await prisma.inventoryTransaction.findMany({
    where: {
      productId: product.id,
      transactionType: TransactionType.Adjustment,
      notes: { contains: 'Pack size' },
    },
  });
  assert.equal(adjustments.length, 1);
  assert.equal(Number(adjustments[0].qtyCases), 0);
  assert.ok(Number(adjustments[0].qtyChange) < 0);
});

test('InventoryDataGrid uses Shelf price labels and keeps Floor in breakdown', () => {
  const grid = readFileSync('components/features/inventory/InventoryDataGrid.tsx', 'utf8');
  const shelfPriceMatches = grid.match(/Shelf price/g) ?? [];
  assert.equal(shelfPriceMatches.length, 2);
  assert.equal(grid.includes('>Floor</dt>'), false);
  assert.match(grid, /Floor \$\{formatUnits/);
  const thLines = grid
    .split('\n')
    .filter((line) => line.includes('<th'))
    .map((line) => line.replace(/<[^>]+>/g, '').trim());
  assert.equal(thLines.some((text) => text === 'Floor'), false);
});

test('InventoryDataGrid breakdown uses Prep and Finished; catalogStockTotals unchanged', () => {
  const grid = readFileSync('components/features/inventory/InventoryDataGrid.tsx', 'utf8');
  const catalog = readFileSync('lib/domains/inventory/catalogStockTotals.ts', 'utf8');
  assert.match(grid, /Prep \$\{formatUnits/);
  assert.match(grid, /Finished \$\{formatUnits/);
  assert.equal(grid.includes('Rescue '), false);
  assert.equal(/Prod \$\{formatUnits/.test(grid), false);
  assert.match(catalog, /Rescue \$\{formatUnits/);
  assert.match(catalog, /Prod \$\{formatUnits/);
});

test('InventoryDataGrid mobile hides duplicate Low badge', () => {
  const grid = readFileSync('components/features/inventory/InventoryDataGrid.tsx', 'utf8');
  assert.match(grid, /<OnHandBadges row=\{row\} hideLow \/>/);
  assert.match(grid, /hideLow\?: boolean/);
  assert.match(grid, /hideLow = false/);
  assert.match(grid, /row\.low && row\.onHand > 0[\s\S]*CatalogItemCard/);
  assert.doesNotMatch(
    grid,
    /GroupTableBlock[\s\S]*<OnHandBadges row=\{row\} hideLow/
  );
  assert.match(grid, /<OnHandBadges row=\{row\} \/>/);
});

test('InventoryDataGrid shelfTone: rose only when expired, amber for pull window', () => {
  const grid = readFileSync('components/features/inventory/InventoryDataGrid.tsx', 'utf8');
  assert.equal(grid.includes('expired || inPullWindow'), false);
  assert.match(grid, /text-amber-300/);
});