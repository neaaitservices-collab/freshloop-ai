import type { PosSale } from '@/lib/domains/pos/types';

export interface PosCatalogItem {
  externalItemId: string;
  name: string;
  sku: string | null;
  barcode: string | null;
  retailPrice?: number | null;
  categoryName?: string | null;
}

export interface PosSyncWindow {
  since: Date | null;
  until: Date;
}

/** Provider-specific sync; returns normalized sales only. */
export interface PosAdapter {
  readonly provider: 'SQUARE';
  listCatalogItems(): Promise<PosCatalogItem[]>;
  fetchSales(window: PosSyncWindow): Promise<PosSale[]>;
  refreshAccessToken(): Promise<{ accessToken: string; refreshToken: string | null; expiresAt: Date | null }>;
  revokeConnection(): Promise<void>;
}