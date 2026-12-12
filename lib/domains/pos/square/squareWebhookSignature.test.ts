import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import { verifySquareWebhookSignature } from '@/lib/domains/pos/square/webhookSignature';

const notificationUrl = 'https://example.com/api/webhooks/pos/square';
const signatureKey = 'square-test-signature-key';
const rawBody = '{"type":"order.updated","merchant_id":"m-1"}';

function sign(body: string, url: string, key: string): string {
  return createHmac('sha256', key).update(url + body).digest('base64');
}

test('verifySquareWebhookSignature accepts a valid signature', () => {
  const signatureHeader = sign(rawBody, notificationUrl, signatureKey);
  assert.equal(
    verifySquareWebhookSignature({
      rawBody,
      signatureHeader,
      notificationUrl,
      signatureKey,
    }),
    true
  );
});

test('verifySquareWebhookSignature rejects a wrong key', () => {
  const signatureHeader = sign(rawBody, notificationUrl, signatureKey);
  assert.equal(
    verifySquareWebhookSignature({
      rawBody,
      signatureHeader,
      notificationUrl,
      signatureKey: 'other-key',
    }),
    false
  );
});

test('verifySquareWebhookSignature rejects a tampered body', () => {
  const signatureHeader = sign(rawBody, notificationUrl, signatureKey);
  assert.equal(
    verifySquareWebhookSignature({
      rawBody: rawBody.replace('order.updated', 'payment.updated'),
      signatureHeader,
      notificationUrl,
      signatureKey,
    }),
    false
  );
});

test('verifySquareWebhookSignature rejects a wrong notification url', () => {
  const signatureHeader = sign(rawBody, notificationUrl, signatureKey);
  assert.equal(
    verifySquareWebhookSignature({
      rawBody,
      signatureHeader,
      notificationUrl: 'https://wrong.example/api/webhooks/pos/square',
      signatureKey,
    }),
    false
  );
});

test('verifySquareWebhookSignature rejects a missing header without throwing', () => {
  assert.equal(
    verifySquareWebhookSignature({
      rawBody,
      signatureHeader: null,
      notificationUrl,
      signatureKey,
    }),
    false
  );
});

test('verifySquareWebhookSignature rejects a different-length header without throwing', () => {
  assert.equal(
    verifySquareWebhookSignature({
      rawBody,
      signatureHeader: 'short',
      notificationUrl,
      signatureKey,
    }),
    false
  );
});