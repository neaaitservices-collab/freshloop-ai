import assert from 'node:assert/strict';
import test from 'node:test';
import { decryptPosSecret, encryptPosSecret } from '@/lib/domains/pos/tokenCrypto';

test('POS token encryption round-trips', () => {
  const prev = process.env.POS_TOKEN_ENCRYPTION_KEY;
  process.env.POS_TOKEN_ENCRYPTION_KEY = 'test-pos-key-for-round-trip-32b!!';
  try {
    const enc = encryptPosSecret('refresh-token-abc');
    assert.notEqual(enc, 'refresh-token-abc');
    assert.equal(decryptPosSecret(enc), 'refresh-token-abc');
  } finally {
    if (prev === undefined) delete process.env.POS_TOKEN_ENCRYPTION_KEY;
    else process.env.POS_TOKEN_ENCRYPTION_KEY = prev;
  }
});