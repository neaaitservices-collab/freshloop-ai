import assert from 'node:assert/strict';
import test from 'node:test';
import { PosConnectionStatus, PosProvider } from '@prisma/client';
import { serializePosStatus } from '@/lib/domains/pos/statusDto';
import { torontoLabel } from '@/lib/domains/pos/square/adapter';
import {
  sanitizePosSyncError,
  squareTokenExpiryState,
  SQUARE_TOKEN_EXPIRY_WARNING_DAYS,
} from '@/lib/domains/pos/syncError';

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = new Date('2027-01-15T12:00:00.000Z');

test('sanitizePosSyncError redacts tokens and secrets', () => {
  const sanitized = sanitizePosSyncError(
    new Error(
      'Square failed Authorization: Bearer sq0atp-SECRETTOKEN123 access_token=abc123 refresh_token=xyz789 client_secret=super-secret'
    )
  );
  assert.equal(sanitized.includes('SECRETTOKEN123'), false);
  assert.equal(sanitized.includes('abc123'), false);
  assert.equal(sanitized.includes('xyz789'), false);
  assert.equal(sanitized.includes('super-secret'), false);
  assert.match(sanitized, /redacted/i);
});

test('sanitizePosSyncError flattens newlines and strips stack traces', () => {
  const error = new Error('Catalog lookup failed\n    at listCatalogItems (/app/adapter.ts:10:3)\nretry later');
  const sanitized = sanitizePosSyncError(error);
  assert.equal(sanitized.includes('\n'), false);
  assert.equal(sanitized.includes('at listCatalogItems'), false);
  assert.match(sanitized, /Catalog lookup failed/);
  assert.match(sanitized, /retry later/);
});

test('sanitizePosSyncError truncates long errors to 300 characters', () => {
  const sanitized = sanitizePosSyncError(new Error(`Square timeout ${'x'.repeat(400)}`));
  assert.equal(sanitized.length, 300);
});

test('sanitizePosSyncError handles non-Error values and empty input', () => {
  assert.equal(sanitizePosSyncError('plain failure'), 'plain failure');
  assert.equal(sanitizePosSyncError({ message: 'object failure' }), 'object failure');
  assert.equal(sanitizePosSyncError(null), 'Square sync failed.');
  assert.equal(sanitizePosSyncError('   '), 'Square sync failed.');
  assert.equal(sanitizePosSyncError(42), '42');
});

test('squareTokenExpiryState uses a 7-day warning window', () => {
  assert.equal(SQUARE_TOKEN_EXPIRY_WARNING_DAYS, 7);
  assert.deepEqual(squareTokenExpiryState(new Date(NOW.getTime() + 10 * DAY_MS), NOW), {
    expired: false,
    expiringSoon: false,
  });
  assert.deepEqual(squareTokenExpiryState(new Date(NOW.getTime() + 7 * DAY_MS), NOW), {
    expired: false,
    expiringSoon: true,
  });
  assert.deepEqual(squareTokenExpiryState(new Date(NOW.getTime() + 3 * DAY_MS), NOW), {
    expired: false,
    expiringSoon: true,
  });
  assert.deepEqual(squareTokenExpiryState(new Date(NOW.getTime() - DAY_MS), NOW), {
    expired: true,
    expiringSoon: true,
  });
  assert.deepEqual(squareTokenExpiryState(null, NOW), { expired: false, expiringSoon: false });
  assert.deepEqual(squareTokenExpiryState(undefined, NOW), { expired: false, expiringSoon: false });
});

test('serializePosStatus exposes token expiry and last sync error fields', () => {
  const tokenExpiresAt = new Date(NOW.getTime() + 3 * DAY_MS);
  const lastSyncErrorAt = new Date('2027-01-14T18:00:00.000Z');
  const dto = serializePosStatus(
    {
      provider: PosProvider.SQUARE,
      status: PosConnectionStatus.CONNECTED,
      lastSyncedAt: new Date('2027-01-14T12:00:00.000Z'),
      merchantId: 'merchant-1',
      salesSyncFrom: new Date('2027-01-01T00:00:00.000Z'),
      tokenExpiresAt,
      lastSyncError: 'Square token refresh failed.',
      lastSyncErrorAt,
    },
    NOW
  );
  assert.equal(dto.square.tokenExpiresAt, tokenExpiresAt.toISOString());
  assert.equal(dto.square.tokenExpiresLabel, torontoLabel(tokenExpiresAt));
  assert.equal(dto.square.tokenExpiringSoon, true);
  assert.equal(dto.square.tokenExpired, false);
  assert.equal(dto.square.lastSyncError, 'Square token refresh failed.');
  assert.equal(dto.square.lastSyncErrorAt, lastSyncErrorAt.toISOString());
  assert.equal(dto.square.lastSyncErrorLabel, torontoLabel(lastSyncErrorAt));
});

test('serializePosStatus keeps expiry flags false when Square is disconnected', () => {
  const tokenExpiresAt = new Date(NOW.getTime() - DAY_MS);
  const dto = serializePosStatus(
    {
      provider: PosProvider.SQUARE,
      status: PosConnectionStatus.DISCONNECTED,
      lastSyncedAt: null,
      merchantId: null,
      salesSyncFrom: null,
      tokenExpiresAt,
      lastSyncError: 'stale error',
      lastSyncErrorAt: NOW,
    },
    NOW
  );
  assert.equal(dto.square.connected, false);
  assert.equal(dto.square.tokenExpiringSoon, false);
  assert.equal(dto.square.tokenExpired, false);
  assert.equal(dto.square.tokenExpiresAt, tokenExpiresAt.toISOString());
});
