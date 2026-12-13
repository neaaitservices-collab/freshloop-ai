import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { planRenameAliasWrite } from '@/lib/domains/inventory/stock';
import { applySupplierMatchCreatesIfAbsent } from '@/lib/domains/receiving/supplierProductMatch';
import { inventoryLevelsPatchSchema } from '@/lib/security/schemas/inventory';

describe('inventoryLevelsPatchSchema name field', () => {
  it('accepts a trimmed valid name', () => {
    const parsed = inventoryLevelsPatchSchema.parse({
      productId: 'prod_1',
      name: '  Candy Cane Beets (10 lb)  ',
    });
    assert.equal(parsed.name, 'Candy Cane Beets (10 lb)');
  });

  it('rejects empty or whitespace-only name', () => {
    assert.equal(
      inventoryLevelsPatchSchema.safeParse({ productId: 'prod_1', name: '' }).success,
      false
    );
    assert.equal(
      inventoryLevelsPatchSchema.safeParse({ productId: 'prod_1', name: '   ' }).success,
      false
    );
    const blank = inventoryLevelsPatchSchema.safeParse({ productId: 'prod_1', name: ' \t ' });
    if (blank.success) assert.fail('expected whitespace-only name to fail');
    assert.match(blank.error.issues[0]?.message ?? '', /Item name is required/);
  });

  it('rejects names longer than 160 characters after sanitizing', () => {
    const long = `${'a'.repeat(161)}`;
    assert.equal(
      inventoryLevelsPatchSchema.safeParse({ productId: 'prod_1', name: long }).success,
      false
    );
  });
});

describe('planRenameAliasWrite', () => {
  it('plans learned_name upsert when previous and new names normalize differently', () => {
    const writes = planRenameAliasWrite({
      previousName: 'Hot House Tomatoes, ON',
      newName: 'Tomatoes Hot House',
      productId: 'prod_tom',
      supplierId: 'supplier_acme',
    });
    assert.equal(writes.length, 1);
    assert.deepEqual(writes[0], {
      action: 'upsert',
      matchType: 'name',
      matchKey: 'hot house tomatoes on',
      printedValue: 'Hot House Tomatoes, ON',
      productId: 'prod_tom',
    });
  });

  it('returns no writes when names normalize to the same key', () => {
    assert.deepEqual(
      planRenameAliasWrite({
        previousName: '  Tomatoes  ',
        newName: 'tomatoes',
        productId: 'prod_tom',
        supplierId: 'supplier_acme',
      }),
      []
    );
  });

  it('does not overwrite an existing alias owned by another product', async () => {
    const writes = planRenameAliasWrite({
      previousName: 'Hot House Tomatoes, ON',
      newName: 'Tomatoes Hot House',
      productId: 'prod_renamed',
      supplierId: 'supplier_acme',
    });
    assert.equal(writes.length, 1);
    const existing = { productId: 'prod_other', printedValue: 'Hot House Tomatoes, ON' };
    let createCalls = 0;
    let updateCalls = 0;
    const db = {
      $transaction: async () => undefined,
      supplierProductMatch: {
        findUnique: async () => existing,
        create: async () => {
          createCalls += 1;
          return { id: 'new' };
        },
        update: async () => {
          updateCalls += 1;
          return { id: 'updated' };
        },
      },
    };
    await applySupplierMatchCreatesIfAbsent(db as never, 'supplier_acme', 'clerk_1', writes);
    assert.equal(createCalls, 0);
    assert.equal(updateCalls, 0);
  });

  it('returns no writes when supplierId is missing', () => {
    assert.deepEqual(
      planRenameAliasWrite({
        previousName: 'Old Label',
        newName: 'New Label',
        productId: 'prod_1',
        supplierId: null,
      }),
      []
    );
    assert.deepEqual(
      planRenameAliasWrite({
        previousName: 'Old Label',
        newName: 'New Label',
        productId: 'prod_1',
        supplierId: '  ',
      }),
      []
    );
  });
});