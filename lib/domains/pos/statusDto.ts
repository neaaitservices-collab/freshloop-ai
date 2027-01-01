import { PosConnectionStatus, PosProvider } from '@prisma/client';
import { torontoLabel } from '@/lib/domains/pos/square/adapter';
import { squareTokenExpiryState } from '@/lib/domains/pos/syncError';

export function serializePosStatus(
  connection: {
    provider: PosProvider;
    status: PosConnectionStatus;
    lastSyncedAt: Date | null;
    merchantId: string | null;
    salesSyncFrom: Date | null;
    tokenExpiresAt?: Date | null;
    lastSyncError?: string | null;
    lastSyncErrorAt?: Date | null;
  } | null,
  now: Date = new Date()
) {
  const connected = connection?.status === PosConnectionStatus.CONNECTED;
  const expiry = squareTokenExpiryState(connection?.tokenExpiresAt, now);
  return {
    square: {
      provider: 'SQUARE' as const,
      status: connection?.status ?? PosConnectionStatus.DISCONNECTED,
      merchantId: connection?.merchantId ?? null,
      lastSyncedAt: connection?.lastSyncedAt?.toISOString() ?? null,
      lastSyncedLabel: connection?.lastSyncedAt ? torontoLabel(connection.lastSyncedAt) : null,
      salesSyncFrom: connection?.salesSyncFrom?.toISOString() ?? null,
      salesSyncFromLabel: connection?.salesSyncFrom ? torontoLabel(connection.salesSyncFrom) : null,
      connected,
      tokenExpiresAt: connection?.tokenExpiresAt?.toISOString() ?? null,
      tokenExpiresLabel: connection?.tokenExpiresAt ? torontoLabel(connection.tokenExpiresAt) : null,
      tokenExpiringSoon: Boolean(connected && expiry.expiringSoon),
      tokenExpired: Boolean(connected && expiry.expired),
      lastSyncError: connection?.lastSyncError ?? null,
      lastSyncErrorAt: connection?.lastSyncErrorAt?.toISOString() ?? null,
      lastSyncErrorLabel: connection?.lastSyncErrorAt ? torontoLabel(connection.lastSyncErrorAt) : null,
    },
    comingSoon: ['CLOVER', 'LIGHTSPEED', 'SHOPIFY'] as const,
  };
}
