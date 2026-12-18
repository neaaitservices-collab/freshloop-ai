import assert from 'node:assert/strict';
import test from 'node:test';
import { createSquareAdapter } from '@/lib/domains/pos/square/adapter';
import type { SquareApiRequestFn } from '@/lib/domains/pos/square/locations';

test('listCatalogItems requests related objects and resolves category precedence', async () => {
  let searchBody: Record<string, unknown> | null = null;
  const request = (async (input) => {
    if (input.path !== '/v2/catalog/search') throw new Error(input.path);
    searchBody = (input.body ?? null) as Record<string, unknown>;
    return {
      objects: [
        {
          id: 'item-reporting',
          type: 'ITEM',
          item_data: {
            name: 'Reporting wins',
            reporting_category: { id: 'cat-reporting' },
            categories: [{ id: 'cat-fallback' }],
            category_id: 'cat-legacy',
            variations: [{ id: 'var-1', item_variation_data: { sku: 'sku-1' } }],
          },
        },
        {
          id: 'item-fallback',
          type: 'ITEM',
          item_data: {
            name: 'Categories wins',
            categories: [{ id: 'cat-fallback' }],
            category_id: 'cat-legacy',
            variations: [{ id: 'var-2', item_variation_data: { sku: 'sku-2' } }],
          },
        },
        {
          id: 'item-unknown',
          type: 'ITEM',
          item_data: {
            name: 'Unknown cat',
            category_id: 'cat-missing',
            variations: [{ id: 'var-3', item_variation_data: { sku: 'sku-3' } }],
          },
        },
      ],
      related_objects: [
        { id: 'cat-reporting', type: 'CATEGORY', category_data: { name: 'Produce' } },
        { id: 'cat-fallback', type: 'CATEGORY', category_data: { name: 'Grocery' } },
        { id: 'cat-legacy', type: 'CATEGORY', category_data: { name: 'Pantry' } },
      ],
    };
  }) as SquareApiRequestFn;

  const adapter = createSquareAdapter({
    accessToken: 'token',
    refreshToken: null,
    storeId: 'store-1',
    resolveProduct: async () => null,
    apiRequest: request,
  });

  const items = await adapter.listCatalogItems();
  assert.equal(searchBody?.['include_related_objects'], true);
  const reporting = items.find((row) => row.externalItemId === 'var-1');
  const fallback = items.find((row) => row.externalItemId === 'var-2');
  const unknown = items.find((row) => row.externalItemId === 'var-3');
  assert.equal(reporting?.categoryName, 'Produce');
  assert.equal(fallback?.categoryName, 'Grocery');
  assert.equal(unknown?.categoryName, null);
});