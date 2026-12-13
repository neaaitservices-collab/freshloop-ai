import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  rankCatalogNameSuggestions,
  scorePosNameSimilarity,
} from '@/lib/domains/pos/nameSuggest';

describe('nameSuggest', () => {
  test('cucumber suggests ENGLISH CUCUMBER LARGE', () => {
    const hits = rankCatalogNameSuggestions({
      posName: 'cucumber',
      catalog: [
        { id: '1', name: 'ENGLISH CUCUMBER LARGE' },
        { id: '2', name: 'ROMAINE HEARTS 3CT' },
      ],
    });
    assert.equal(hits.length, 1);
    assert.equal(hits[0]?.productId, '1');
    assert.ok((hits[0]?.score ?? 0) >= 0.42);
  });

  test('low-signal names stay below threshold', () => {
    const score = scorePosNameSimilarity('ROMAINE', 'CHOCOLATE BAR');
    assert.ok(score < 0.42);
  });
});