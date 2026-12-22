import { after, NextRequest, NextResponse } from 'next/server';
import { PosConnectionStatus, PosProvider } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { logServerError } from '@/lib/domains/ai/apiError';
import { verifySquareWebhookSignature } from '@/lib/domains/pos/square/webhookSignature';
import {
  isRelevantSquareWebhookEvent,
  queueSquareWebhookSync,
  squareWebhookEventType,
  squareWebhookMerchantId,
} from '@/lib/domains/pos/square/webhookEvents';
import { claimSquareWebhookEvent } from '@/lib/domains/pos/square/squareWebhookDedupe';
import { assertHotPathRateLimit, clientIpKey } from '@/lib/security/rateLimit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

async function scheduleSquareWebhookSync(input: {
  merchantId: string;
  eventId: string | null;
}): Promise<number> {
  const connections = await prisma.posConnection.findMany({
    where: {
      provider: PosProvider.SQUARE,
      status: PosConnectionStatus.CONNECTED,
      merchantId: input.merchantId,
    },
    select: { id: true },
  });
  if (connections.length === 0) return 0;

  const run = () =>
    queueSquareWebhookSync({
      merchantId: input.merchantId,
      eventId: input.eventId,
    });

  try {
    after(() => run());
  } catch {
    await run();
  }
  return connections.length;
}

export async function POST(req: NextRequest) {
  const limited = assertHotPathRateLimit(clientIpKey(req), 'posWebhook');
  if (limited) return limited;

  const signatureKey = process.env.SQUARE_WEBHOOK_SIGNATURE_KEY?.trim();
  const notificationUrl = process.env.SQUARE_WEBHOOK_NOTIFICATION_URL?.trim();
  if (!signatureKey || !notificationUrl) {
    return NextResponse.json(
      { success: false, error: 'Square webhook is not configured.' },
      { status: 503 }
    );
  }

  const rawBody = await req.text();
  const signatureHeader = req.headers.get('x-square-hmacsha256-signature');
  const valid = verifySquareWebhookSignature({
    rawBody,
    signatureHeader,
    notificationUrl,
    signatureKey,
  });
  if (!valid) {
    return NextResponse.json({ success: false, error: 'Invalid signature.' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ success: false, error: 'Invalid JSON body.' }, { status: 400 });
  }

  const eventType = squareWebhookEventType(body);
  if (!isRelevantSquareWebhookEvent(eventType)) {
    return NextResponse.json({ success: true, ignored: true });
  }

  const merchantId = squareWebhookMerchantId(body);
  if (!merchantId) {
    return NextResponse.json({ success: true, ignored: true, reason: 'no_connection' });
  }

  const eventId =
    body && typeof body === 'object' && typeof (body as { event_id?: unknown }).event_id === 'string'
      ? (body as { event_id: string }).event_id
      : null;

  try {
    if (eventId) {
      const claim = await claimSquareWebhookEvent({
        eventId,
        merchantId,
        eventType,
      });
      if (claim === 'duplicate') {
        return NextResponse.json({ success: true, duplicate: true, queued: 0 });
      }
    }

    const queued = await scheduleSquareWebhookSync({ merchantId, eventId });
    if (queued === 0) {
      return NextResponse.json({ success: true, ignored: true, reason: 'no_connection' });
    }
    return NextResponse.json({ success: true, queued });
  } catch (error) {
    logServerError('pos.square.webhook', error, { merchantId, eventId });
    return NextResponse.json({ success: false, error: 'Webhook handler failed.' }, { status: 500 });
  }
}