import assert from 'node:assert/strict';
import test from 'node:test';
import { InventoryLocation } from '@prisma/client';
import {
  groupCountLinesByProduct,
  pickCountGainLocation,
  splitLossQtyAcrossLocations,
} from '@/lib/domains/inventory/countSessions/countAllLocations';
import type { CountLineView } from '@/lib/domains/inventory/countSessions/countSessionTypes';

function line(partial: Partial<CountLineView> & Pick<CountLineView, 'productId' | 'countedQty'>): CountLineView {
  return {
    id: partial.id ?? `line-${partial.productId}-${partial.countedQty}`,
    sessionId: 's1',
    productName: 'Item',
    barcode: null,
    location: InventoryLocation.Main_Storage,
    unit: 'units',
    countedAt: partial.countedAt ?? new Date().toISOString(),
    countedBy: 'staff',
    expectedQtyAtCount: 0,
    unitCostAtCount: 1,
    reasonCode: null,
    reasonNote: null,
    recountRequested: false,
    pendingVendorCredit: false,
    ...partial,
  };
}

test('groupCountLinesByProduct sums counted quantities', () => {
  const groups = groupCountLinesByProduct([
    line({ id: 'a', productId: 'p1', countedQty: 40 }),
    line({ id: 'b', productId: 'p1', countedQty: 35 }),
  ]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0]?.countedTotal, 75);
});

test('splitLossQtyAcrossLocations prefers line location then largest stock', () => {
  const stock = new Map<InventoryLocation, number>([
    [InventoryLocation.Main_Storage, 10],
    [InventoryLocation.Retail_Floor, 10],
  ]);
  const slices = splitLossQtyAcrossLocations({
    lossQty: 15,
    stockByLocation: stock,
    preferredLocation: InventoryLocation.Main_Storage,
  });
  assert.equal(slices.length, 2);
  assert.equal(slices[0]?.location, InventoryLocation.Main_Storage);
  assert.equal(slices[0]?.qty, 10);
  assert.equal(slices[1]?.location, InventoryLocation.Retail_Floor);
  assert.equal(slices[1]?.qty, 5);
});

test('pickCountGainLocation uses Retail_Floor when no stock anywhere', () => {
  const stock = new Map<InventoryLocation, number>(
    [
      InventoryLocation.Main_Storage,
      InventoryLocation.Retail_Floor,
      InventoryLocation.Kitchen_Prep,
      InventoryLocation.Deli_Grab_N_Go,
    ].map((loc) => [loc, 0])
  );
  assert.equal(pickCountGainLocation(stock), InventoryLocation.Retail_Floor);
});

test('pickCountGainLocation chooses location with most on-hand', () => {
  const stock = new Map<InventoryLocation, number>([
    [InventoryLocation.Retail_Floor, 20],
    [InventoryLocation.Kitchen_Prep, 5],
  ]);
  assert.equal(pickCountGainLocation(stock), InventoryLocation.Retail_Floor);
});