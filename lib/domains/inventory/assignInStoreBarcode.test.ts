import assert from 'node:assert/strict';
import { Prisma } from '@prisma/client';
import test from 'node:test';
import {
  assignInStoreBarcode,
  type AssignInStoreBarcodeDeps,
  type StockLevel,
} from '@/lib/domains/inventory/stock';

const PRODUCT_ID = 'prod-assign-barcode';

function stockWithBarcode(barcode: string): StockLevel {
  return {
    productId: PRODUCT_ID,
    barcode,
  } as StockLevel;
}

test('assignInStoreBarcode retries after P2002 and then succeeds', async () => {
  let claimCalls = 0;
  const deps: AssignInStoreBarcodeDeps = {
    findProductBarcode: async () => null,
    barcodeExists: async () => false,
    generateBarcode: async () => '26001234',
    claimBarcode: async () => {
      claimCalls += 1;
      if (claimCalls === 1) {
        throw new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
          code: 'P2002',
          clientVersion: 'test',
        });
      }
      return 1;
    },
    readStock: async () => stockWithBarcode('26001234'),
    invalidateCaches: () => {},
  };

  const level = await assignInStoreBarcode(PRODUCT_ID, deps);
  assert.equal(level.barcode, '26001234');
  assert.equal(claimCalls, 2);
});

test('assignInStoreBarcode returns existing code when already assigned', async () => {
  let claimCalls = 0;
  const deps: AssignInStoreBarcodeDeps = {
    findProductBarcode: async () => '26009999',
    barcodeExists: async () => false,
    generateBarcode: async () => {
      throw new Error('should not generate when barcode exists');
    },
    claimBarcode: async () => {
      claimCalls += 1;
      return 0;
    },
    readStock: async () => stockWithBarcode('26009999'),
    invalidateCaches: () => {},
  };

  const level = await assignInStoreBarcode(PRODUCT_ID, deps);
  assert.equal(level.barcode, '26009999');
  assert.equal(claimCalls, 0);
});

test('assignInStoreBarcode surfaces an error after retries are exhausted', async () => {
  const p2002 = new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: 'test',
  });
  const deps: AssignInStoreBarcodeDeps = {
    findProductBarcode: async () => null,
    barcodeExists: async () => false,
    generateBarcode: async () => '26005555',
    claimBarcode: async () => {
      throw p2002;
    },
    readStock: async () => stockWithBarcode('26005555'),
    invalidateCaches: () => {},
  };

  await assert.rejects(
    () => assignInStoreBarcode(PRODUCT_ID, deps),
  /Could not assign a unique in-store barcode/
  );
});