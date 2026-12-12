import assert from 'node:assert/strict';
import test from 'node:test';
import { decideEdgeAccess } from '@/lib/auth/edgeAccess';

test('Square POS webhook is public when logged out', () => {
  assert.deepEqual(decideEdgeAccess('/api/webhooks/pos/square', false), { type: 'continue' });
});

test('adjacent webhook paths still require a session', () => {
  assert.deepEqual(decideEdgeAccess('/api/webhooks/pos/other', false), { type: 'unauthorized-api' });
  assert.deepEqual(decideEdgeAccess('/api/webhooks/pos/square/extra', false), {
    type: 'unauthorized-api',
  });
});

test('admin POS sync stays protected when logged out', () => {
  assert.deepEqual(decideEdgeAccess('/api/admin/pos/sync', false), { type: 'unauthorized-api' });
});