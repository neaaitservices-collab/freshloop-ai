import { PosConnectionStatus, PosProvider } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { logServerError } from '@/lib/domains/ai/apiError';
import { syncSquareConnectionForStore } from '@/lib/domains/pos/syncSquare';

const RELEVANT_EVENT_TYPES = new Set([
  'order.created',
  'order.updated',
  'order.fulfillment.updated',
  'payment.updated',
]);

export type SquareWebhookSyncHandler = (input: {
  storeId: string;
  staffId: string;
}) => Promise<unknown>;

let webhookSyncHandler: SquareWebhookSyncHandler | null = null;

export function setSquareWebhookSyncHandlerForTest(handler: SquareWebhookSyncHandler | null): void {
  webhookSyncHandler = handler;
}

function resolveSyncHandler(): SquareWebhookSyncHandler {
  return (
    webhookSyncHandler ??
    ((input) =>
      syncSquareConnectionForStore({
        storeId: input.storeId,
        staffId: input.staffId,
      }))
  );
}

export function squareWebhookEventType(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const type = (body as { type?: unknown }).type;
  return typeof type === 'string' ? type : null;
}

export function squareWebhookMerchantId(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const merchantId = (body as { merchant_id?: unknown }).merchant_id;
  return typeof merchantId === 'string' && merchantId.trim() ? merchantId.trim() : null;
}

export function isRelevantSquareWebhookEvent(type: string | null): boolean {
  return type !== null && RELEVANT_EVENT_TYPES.has(type);
}

export async function queueSquareWebhookSync(input: {
  merchantId: string;
  eventId?: string | null;
  staffId?: string;
  runSync?: SquareWebhookSyncHandler;
}): Promise<number> {
  const connections = await prisma.posConnection.findMany({
    where: {
      provider: PosProvider.SQUARE,
      status: PosConnectionStatus.CONNECTED,
      merchantId: input.merchantId,
    },
    select: { storeId: true },
  });
  if (connections.length === 0) return 0;

  const staffId = input.staffId ?? 'square-webhook';
  const sync = input.runSync ?? resolveSyncHandler();

  for (const connection of connections) {
    try {
      await sync({ storeId: connection.storeId, staffId });
    } catch (error) {
      logServerError('pos.square.webhook', error, {
        merchantId: input.merchantId,
        eventId: input.eventId ?? undefined,
        storeId: connection.storeId,
      });
    }
  }
  return connections.length;
}