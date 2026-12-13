import { PosConnectionStatus, PosProvider } from '@prisma/client';
import { torontoLabel } from '@/lib/domains/pos/square/adapter';

export function serializePosStatus(connection: {
  provider: PosProvider;
  status: PosConnectionStatus;
  lastSyncedAt: Date | null;
  merchantId: string | null;
  salesSyncFrom: Date | null;
} | null) {
  return {
    square: {
      provider: 'SQUARE' as const,
      status: connection?.status ?? PosConnectionStatus.DISCONNECTED,
      merchantId: connection?.merchantId ?? null,
      lastSyncedAt: connection?.lastSyncedAt?.toISOString() ?? null,
      lastSyncedLabel: connection?.lastSyncedAt ? torontoLabel(connection.lastSyncedAt) : null,
      salesSyncFrom: connection?.salesSyncFrom?.toISOString() ?? null,
      salesSyncFromLabel: connection?.salesSyncFrom ? torontoLabel(connection.salesSyncFrom) : null,
      connected: connection?.status === PosConnectionStatus.CONNECTED,
    },
    comingSoon: ['CLOVER', 'LIGHTSPEED', 'SHOPIFY'] as const,
  };
}