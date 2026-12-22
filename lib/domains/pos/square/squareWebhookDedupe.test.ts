import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { claimSquareWebhookEvent } from '@/lib/domains/pos/square/squareWebhookDedupe';
import { prisma } from '@/lib/db/prisma';
import { isFreshloopCiTestDatabase } from '@/lib/testing/databaseTestGuard';

test('Square webhook route claims events before scheduling sync', () => {
  const source = fs.readFileSync(
    path.join(process.cwd(), 'app/api/webhooks/pos/square/route.ts'),
    'utf8',
  );
  const sigIndex = source.indexOf('verifySquareWebhookSignature');
  const claimIndex = source.indexOf('claimSquareWebhookEvent');
  const scheduleIndex = source.indexOf('scheduleSquareWebhookSync');
  assert.ok(sigIndex >= 0 && claimIndex > sigIndex && scheduleIndex > claimIndex);
});

test('claimSquareWebhookEvent returns new then duplicate on CI database', {
  skip: !isFreshloopCiTestDatabase(process.env.DATABASE_URL),
}, async () => {
  const eventId = `dedupe-${Date.now()}`;
  const first = await claimSquareWebhookEvent({
    eventId,
    merchantId: 'm1',
    eventType: 'order.updated',
  });
  assert.equal(first, 'new');
  const second = await claimSquareWebhookEvent({
    eventId,
    merchantId: 'm1',
    eventType: 'order.updated',
  });
  assert.equal(second, 'duplicate');
  await prisma.squareWebhookEvent.delete({ where: { eventId } });
});