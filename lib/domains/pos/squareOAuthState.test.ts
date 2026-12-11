import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createSquareOAuthState,
  verifySquareOAuthState,
} from '@/lib/domains/pos/square/oauthState';

test('Square OAuth state mismatch is rejected', () => {
  const prev = process.env.AUTH_SECRET;
  process.env.AUTH_SECRET = 'oauth-state-test-secret-min-32-chars';
  try {
    const state = createSquareOAuthState();
    assert.equal(verifySquareOAuthState(state), true);
    assert.equal(verifySquareOAuthState(`${state}x`), false);
    assert.equal(verifySquareOAuthState('not-valid'), false);
  } finally {
    if (prev === undefined) delete process.env.AUTH_SECRET;
    else process.env.AUTH_SECRET = prev;
  }
});