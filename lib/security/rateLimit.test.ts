import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import {
  assertHotPathRateLimit,
  checkRateLimit,
  clearRateLimitStore,
  HOT_PATH_RATE_LIMITS,
  isOverRateLimit,
  pruneExpiredRateLimits,
  RATE_LIMIT_MAX_KEYS,
  rateLimitStoreSize,
} from '@/lib/security/rateLimit';

describe('rateLimit store pruning and bounds', () => {
  afterEach(() => {
    clearRateLimitStore();
  });

  it('prunes expired keys deterministically', () => {
    const start = Date.now();
    assert.deepEqual(checkRateLimit('k1', { limit: 2, windowMs: 1_000 }), { ok: true });
    assert.deepEqual(checkRateLimit('k2', { limit: 2, windowMs: 60_000 }), { ok: true });
    assert.equal(rateLimitStoreSize(), 2);

    const removed = pruneExpiredRateLimits(start + 2_000);
    assert.equal(removed, 1);
    assert.equal(rateLimitStoreSize(), 1);
  });

  it('cleans up an expired bucket when checked via isOverRateLimit', async () => {
    assert.deepEqual(checkRateLimit('ephemeral', { limit: 1, windowMs: 10 }), { ok: true });
    assert.equal(isOverRateLimit('ephemeral', { limit: 1, windowMs: 10 }), true);

    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(isOverRateLimit('ephemeral', { limit: 1, windowMs: 10 }), false);
    assert.equal(rateLimitStoreSize(), 0);
  });

  it('bounds store size under high unique-key cardinality', () => {
    for (let i = 0; i < RATE_LIMIT_MAX_KEYS + 25; i += 1) {
      const res = checkRateLimit(`flood:${i}`, { limit: 5, windowMs: 60_000 });
      assert.equal(res.ok, true);
    }
    assert.ok(rateLimitStoreSize() <= RATE_LIMIT_MAX_KEYS);
  });

  it('enforces HOT_PATH_RATE_LIMITS.voiceLogger', () => {
    for (let i = 0; i < HOT_PATH_RATE_LIMITS.voiceLogger; i += 1) {
      assert.equal(assertHotPathRateLimit('staff-voice-1', 'voiceLogger'), null);
    }
    const blocked = assertHotPathRateLimit('staff-voice-1', 'voiceLogger');
    assert.ok(blocked);
    assert.equal(blocked.status, 429);
    assert.ok(blocked.headers.get('Retry-After'));
  });
});
