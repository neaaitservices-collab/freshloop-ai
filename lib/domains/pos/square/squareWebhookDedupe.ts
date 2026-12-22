import { prisma } from '@/lib/db/prisma';
import { prismaErrorCode } from '@/lib/db/prismaErrorCode';

export async function claimSquareWebhookEvent(input: {
  eventId: string;
  merchantId: string | null;
  eventType: string | null;
}): Promise<'new' | 'duplicate'> {
  try {
    await prisma.squareWebhookEvent.create({
      data: {
        eventId: input.eventId,
        merchantId: input.merchantId,
        eventType: input.eventType,
      },
    });
    return 'new';
  } catch (error) {
    if (prismaErrorCode(error) === 'P2002') {
      return 'duplicate';
    }
    throw error;
  }
}