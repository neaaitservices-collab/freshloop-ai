import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { PosConnectionStatus, PosProvider } from '@prisma/client';
import { POST } from '@/app/api/webhooks/pos/square/route';
import { prisma } from '@/lib/db/prisma';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';
import {
  setSquareWebhookSyncHandlerForTest,
} from '@/lib/domains/pos/square/webhookEvents';

const hasDb = canRunDbIntegrationTests();
const notificationUrl = 'http://localhost/api/webhooks/pos/square';

function sign(body: string, key: string): string {
  return createHmac('sha256', key).update(notificationUrl + body).digest('base64');
}

function webhookRequest(body: string, headers?: Record<string, string>) {
  return new NextRequest(notificationUrl, {
    method: 'POST',
    body,
    headers: {
      host: 'localhost',
      ...(headers ?? {}),
    },
  });
}

test('Square webhook returns 503 when signature key is unset', async () => {
  const prevKey = process.env.SQUARE_WEBHOOK_SIGNATURE_KEY;
  const prevUrl = process.env.SQUARE_WEBHOOK_NOTIFICATION_URL;
  delete process.env.SQUARE_WEBHOOK_SIGNATURE_KEY;
  process.env.SQUARE_WEBHOOK_NOTIFICATION_URL = notificationUrl;
  try {
    const res = await POST(webhookRequest('{}'));
    assert.equal(res.status, 503);
    const json = (await res.json()) as { success: boolean; error: string };
    assert.equal(json.success, false);
    assert.match(json.error, /not configured/i);
  } finally {
    if (prevKey === undefined) delete process.env.SQUARE_WEBHOOK_SIGNATURE_KEY;
    else process.env.SQUARE_WEBHOOK_SIGNATURE_KEY = prevKey;
    if (prevUrl === undefined) delete process.env.SQUARE_WEBHOOK_NOTIFICATION_URL;
    else process.env.SQUARE_WEBHOOK_NOTIFICATION_URL = prevUrl;
  }
});

test('Square webhook returns 401 when signature header is missing', async () => {
  const prevKey = process.env.SQUARE_WEBHOOK_SIGNATURE_KEY;
  const prevUrl = process.env.SQUARE_WEBHOOK_NOTIFICATION_URL;
  process.env.SQUARE_WEBHOOK_SIGNATURE_KEY = 'test-webhook-key';
  process.env.SQUARE_WEBHOOK_NOTIFICATION_URL = notificationUrl;
  try {
    const res = await POST(webhookRequest('{"type":"order.updated"}'));
    assert.equal(res.status, 401);
  } finally {
    if (prevKey === undefined) delete process.env.SQUARE_WEBHOOK_SIGNATURE_KEY;
    else process.env.SQUARE_WEBHOOK_SIGNATURE_KEY = prevKey;
    if (prevUrl === undefined) delete process.env.SQUARE_WEBHOOK_NOTIFICATION_URL;
    else process.env.SQUARE_WEBHOOK_NOTIFICATION_URL = prevUrl;
  }
});

test('Square webhook returns 401 for a bad signature', async () => {
  const prevKey = process.env.SQUARE_WEBHOOK_SIGNATURE_KEY;
  const prevUrl = process.env.SQUARE_WEBHOOK_NOTIFICATION_URL;
  process.env.SQUARE_WEBHOOK_SIGNATURE_KEY = 'test-webhook-key';
  process.env.SQUARE_WEBHOOK_NOTIFICATION_URL = notificationUrl;
  try {
    const body = '{"type":"order.updated","merchant_id":"m-1"}';
    const res = await POST(
      webhookRequest(body, { 'x-square-hmacsha256-signature': 'not-valid-signature-value' })
    );
    assert.equal(res.status, 401);
  } finally {
    if (prevKey === undefined) delete process.env.SQUARE_WEBHOOK_SIGNATURE_KEY;
    else process.env.SQUARE_WEBHOOK_SIGNATURE_KEY = prevKey;
    if (prevUrl === undefined) delete process.env.SQUARE_WEBHOOK_NOTIFICATION_URL;
    else process.env.SQUARE_WEBHOOK_NOTIFICATION_URL = prevUrl;
  }
});

test('Square webhook ignores unrelated event types with a valid signature', async () => {
  const prevKey = process.env.SQUARE_WEBHOOK_SIGNATURE_KEY;
  const prevUrl = process.env.SQUARE_WEBHOOK_NOTIFICATION_URL;
  const key = 'test-webhook-key';
  process.env.SQUARE_WEBHOOK_SIGNATURE_KEY = key;
  process.env.SQUARE_WEBHOOK_NOTIFICATION_URL = notificationUrl;
  try {
    const body = '{"type":"catalog.version.updated","merchant_id":"m-1"}';
    const res = await POST(
      webhookRequest(body, { 'x-square-hmacsha256-signature': sign(body, key) })
    );
    assert.equal(res.status, 200);
    const json = (await res.json()) as { success: boolean; ignored: boolean };
    assert.equal(json.success, true);
    assert.equal(json.ignored, true);
  } finally {
    if (prevKey === undefined) delete process.env.SQUARE_WEBHOOK_SIGNATURE_KEY;
    else process.env.SQUARE_WEBHOOK_SIGNATURE_KEY = prevKey;
    if (prevUrl === undefined) delete process.env.SQUARE_WEBHOOK_NOTIFICATION_URL;
    else process.env.SQUARE_WEBHOOK_NOTIFICATION_URL = prevUrl;
  }
});

test('Square webhook ignores unknown merchants', async () => {
  const prevKey = process.env.SQUARE_WEBHOOK_SIGNATURE_KEY;
  const prevUrl = process.env.SQUARE_WEBHOOK_NOTIFICATION_URL;
  const key = 'test-webhook-key';
  process.env.SQUARE_WEBHOOK_SIGNATURE_KEY = key;
  process.env.SQUARE_WEBHOOK_NOTIFICATION_URL = notificationUrl;
  try {
    const body = '{"type":"order.updated","merchant_id":"unknown-merchant-404"}';
    const res = await POST(
      webhookRequest(body, { 'x-square-hmacsha256-signature': sign(body, key) })
    );
    assert.equal(res.status, 200);
    const json = (await res.json()) as { success: boolean; ignored: boolean; reason: string };
    assert.equal(json.success, true);
    assert.equal(json.ignored, true);
    assert.equal(json.reason, 'no_connection');
  } finally {
    if (prevKey === undefined) delete process.env.SQUARE_WEBHOOK_SIGNATURE_KEY;
    else process.env.SQUARE_WEBHOOK_SIGNATURE_KEY = prevKey;
    if (prevUrl === undefined) delete process.env.SQUARE_WEBHOOK_NOTIFICATION_URL;
    else process.env.SQUARE_WEBHOOK_NOTIFICATION_URL = prevUrl;
  }
});

test('Square webhook queues sync for a connected merchant', { skip: !hasDb }, async (t) => {
  const prevKey = process.env.SQUARE_WEBHOOK_SIGNATURE_KEY;
  const prevUrl = process.env.SQUARE_WEBHOOK_NOTIFICATION_URL;
  const key = 'test-webhook-key';
  process.env.SQUARE_WEBHOOK_SIGNATURE_KEY = key;
  process.env.SQUARE_WEBHOOK_NOTIFICATION_URL = notificationUrl;

  const stamp = `sq-wh-${Date.now()}`;
  const store = await prisma.store.create({ data: { slug: stamp, name: 'Square webhook store' } });
  const merchantId = `merchant-${stamp}`;
  const connection = await prisma.posConnection.create({
    data: {
      storeId: store.id,
      provider: PosProvider.SQUARE,
      status: PosConnectionStatus.CONNECTED,
      merchantId,
    },
  });

  let syncCalls = 0;
  setSquareWebhookSyncHandlerForTest(async () => {
    syncCalls += 1;
  });

  const eventId = `ev-${stamp}`;

  t.after(async () => {
    setSquareWebhookSyncHandlerForTest(null);
    await prisma.squareWebhookEvent.delete({ where: { eventId } }).catch(() => undefined);
    await prisma.posConnection.delete({ where: { id: connection.id } });
    await prisma.store.delete({ where: { id: store.id } });
    if (prevKey === undefined) delete process.env.SQUARE_WEBHOOK_SIGNATURE_KEY;
    else process.env.SQUARE_WEBHOOK_SIGNATURE_KEY = prevKey;
    if (prevUrl === undefined) delete process.env.SQUARE_WEBHOOK_NOTIFICATION_URL;
    else process.env.SQUARE_WEBHOOK_NOTIFICATION_URL = prevUrl;
  });

  const body = JSON.stringify({ type: 'order.updated', merchant_id: merchantId, event_id: eventId });
  const res = await POST(
    webhookRequest(body, { 'x-square-hmacsha256-signature': sign(body, key) })
  );
  assert.equal(res.status, 200);
  const json = (await res.json()) as { success: boolean; queued: number };
  assert.equal(json.success, true);
  assert.equal(json.queued, 1);

  for (let i = 0; i < 20 && syncCalls < 1; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.equal(syncCalls, 1);
});