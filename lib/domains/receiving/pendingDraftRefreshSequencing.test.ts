import assert from 'node:assert/strict';
import test from 'node:test';
import {
  nextPendingDraftRefreshId,
  shouldApplyPendingDraftRefresh,
} from '@/lib/domains/receiving/pendingDraftRefreshSequencing';

test('pending draft refresh accepts only the latest request id', () => {
  let latest = 0;
  latest = nextPendingDraftRefreshId(latest);
  assert.equal(latest, 1);
  assert.equal(shouldApplyPendingDraftRefresh(latest, 1), true);

  latest = nextPendingDraftRefreshId(latest);
  assert.equal(latest, 2);
  assert.equal(shouldApplyPendingDraftRefresh(latest, 1), false);
  assert.equal(shouldApplyPendingDraftRefresh(latest, 2), true);
});