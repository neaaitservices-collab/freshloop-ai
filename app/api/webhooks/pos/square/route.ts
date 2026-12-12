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

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

function resolveSquareNotificationUrl(req: NextRequest): string {
  const fromEnv = process.env.SQUARE_WEBHOOK_NOTIFICATION_URL?.trim();
  if (fromEnv) return fromEnv;
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host');
  if (host) {
    const proto = req.headers.get('x-forwarded-proto') ?? 'https';
    return `${proto}://${host}/api/webhooks/pos/square`;
  }
  return `${req.nextUrl.origin}/api/webhooks/pos/square`;
}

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
    after(() => {
      void run();
    });
  } catch {
    await run();
  }
  return connections.length;
}

export async function POST(req: NextRequest) {
  const signatureKey = process.env.SQUARE_WEBHOOK_SIGNATURE_KEY?.trim();
  if (!signatureKey) {
    return NextResponse.json(
      { success: false, error: 'Square webhook is not configured.' },
      { status: 503 }
    );
  }

  const rawBody = await req.text();
  const notificationUrl = resolveSquareNotificationUrl(req);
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