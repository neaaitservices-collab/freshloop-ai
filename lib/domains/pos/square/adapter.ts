import type { PosAdapter, PosCatalogItem, PosSyncWindow } from '@/lib/domains/pos/adapter';
import type { PosSale } from '@/lib/domains/pos/types';
import { STORE_TIME_ZONE } from '@/lib/domains/stats/storeTime';
import { squareApiRequest, squareOAuthRequest } from '@/lib/domains/pos/square/http';
import { fetchSquareActiveLocationIds, type SquareApiRequestFn } from '@/lib/domains/pos/square/locations';
import { squareLineRevenueCad, squareRefundExternalLineId } from '@/lib/domains/pos/square/lineRevenue';

interface SquareCatalogItemVariation {
  id?: string;
  sku?: string;
  upc?: string;
}

interface SquareCatalogObject {
  id?: string;
  type?: string;
  item_data?: {
    name?: string;
    variations?: SquareCatalogItemVariation[];
  };
}

interface SquareOrderLineItem {
  uid?: string;
  catalog_object_id?: string;
  name?: string;
  quantity?: string;
  total_money?: { amount?: number; currency?: string };
  total_tax_money?: { amount?: number; currency?: string };
  total_discount_money?: { amount?: number; currency?: string };
}

interface SquareOrderRefund {
  id?: string;
  created_at?: string;
}

interface SquareOrder {
  id?: string;
  state?: string;
  created_at?: string;
  closed_at?: string;
  line_items?: SquareOrderLineItem[];
  refunds?: SquareOrderRefund[];
}

function parseTorontoInstant(iso: string | undefined): Date {
  if (!iso) return new Date();
  return new Date(iso);
}

export function mapSquareOrderLine(input: {
  storeId: string;
  order: SquareOrder;
  line: SquareOrderLineItem;
  productId: string | null;
  externalItemId: string;
  isRefund: boolean;
  refundId?: string | null;
}): PosSale | null {
  const qty = Number.parseFloat(input.line.quantity ?? '0');
  if (!Number.isFinite(qty) || qty <= 0) return null;
  const lineRevenueCad = squareLineRevenueCad(input.line);
  const soldAt = parseTorontoInstant(input.order.closed_at ?? input.order.created_at);
  if (input.order.id == null || input.line.uid == null) return null;

  const externalLineId = input.isRefund
    ? squareRefundExternalLineId(input.line.uid, input.refundId)
    : input.line.uid;

  return {
    storeId: input.storeId,
    productId: input.productId,
    externalItemId: input.externalItemId,
    externalOrderId: input.order.id,
    externalLineId,
    quantity: qty,
    unitLabel: 'each',
    lineRevenueCad,
    soldAt,
    isRefund: input.isRefund,
  };
}

export function createSquareAdapter(input: {
  accessToken: string;
  refreshToken: string | null;
  storeId: string;
  resolveProduct: (externalItemId: string, sku: string | null, barcode: string | null) => Promise<string | null>;
  apiRequest?: SquareApiRequestFn;
}): PosAdapter {
  let accessToken = input.accessToken;
  let refreshToken = input.refreshToken;
  const request = input.apiRequest ?? squareApiRequest;

  return {
    provider: 'SQUARE' as const,
    async listCatalogItems(): Promise<PosCatalogItem[]> {
      const out: PosCatalogItem[] = [];
      let cursor: string | undefined;
      do {
        const payload = await request<{
          objects?: SquareCatalogObject[];
          cursor?: string;
        }>({
          method: 'POST',
          path: '/v2/catalog/search',
          accessToken,
          body: {
            object_types: ['ITEM'],
            cursor,
          },
        });
        for (const object of payload.objects ?? []) {
          if (object.type !== 'ITEM' || !object.id) continue;
          const variations = object.item_data?.variations ?? [];
          for (const variation of variations) {
            const variationId = variation.id ?? object.id;
            out.push({
              externalItemId: variationId,
              name: object.item_data?.name ?? variationId,
              sku: variation.sku?.trim() || null,
              barcode: variation.upc?.trim() || null,
            });
          }
          if (variations.length === 0) {
            out.push({
              externalItemId: object.id,
              name: object.item_data?.name ?? object.id,
              sku: null,
              barcode: null,
            });
          }
        }
        cursor = payload.cursor;
      } while (cursor);
      return out;
    },
    async fetchSales(window: PosSyncWindow): Promise<PosSale[]> {
      const locationIds = await fetchSquareActiveLocationIds(accessToken, request);
      if (locationIds.length === 0) return [];

      const sales: PosSale[] = [];
      let cursor: string | undefined;
      const start = window.since?.toISOString();
      const end = window.until.toISOString();
      do {
        const payload = await request<{
          orders?: SquareOrder[];
          cursor?: string;
        }>({
          method: 'POST',
          path: '/v2/orders/search',
          accessToken,
          body: {
            location_ids: locationIds,
            query: {
              filter: {
                date_time_filter: {
                  closed_at: {
                    start_at: start,
                    end_at: end,
                  },
                },
                state_filter: { states: ['COMPLETED'] },
              },
              sort: { sort_field: 'CLOSED_AT', sort_order: 'ASC' },
            },
            cursor,
          },
        });
        for (const order of payload.orders ?? []) {
          for (const line of order.line_items ?? []) {
            const catalogId = line.catalog_object_id ?? line.uid ?? '';
            if (!catalogId) continue;
            const productId = await input.resolveProduct(catalogId, null, null);
            const mapped = mapSquareOrderLine({
              storeId: input.storeId,
              order,
              line,
              productId,
              externalItemId: catalogId,
              isRefund: false,
            });
            if (mapped) sales.push(mapped);
          }
          for (const refund of order.refunds ?? []) {
            for (const line of order.line_items ?? []) {
              const catalogId = line.catalog_object_id ?? line.uid ?? '';
              if (!catalogId) continue;
              const productId = await input.resolveProduct(catalogId, null, null);
              const mapped = mapSquareOrderLine({
                storeId: input.storeId,
                order,
                line,
                productId,
                externalItemId: catalogId,
                isRefund: true,
                refundId: refund.id,
              });
              if (mapped) sales.push(mapped);
            }
          }
        }
        cursor = payload.cursor;
      } while (cursor);
      return sales;
    },
    async refreshAccessToken() {
      if (!refreshToken) {
        return { accessToken, refreshToken, expiresAt: null };
      }
      const payload = await squareOAuthRequest<{
        access_token: string;
        refresh_token?: string;
        expires_at?: string;
      }>({
        path: '/oauth2/token',
        body: {
          grant_type: 'refresh_token',
          refresh_token: refreshToken,
        },
      });
      accessToken = payload.access_token;
      refreshToken = payload.refresh_token ?? refreshToken;
      return {
        accessToken,
        refreshToken,
        expiresAt: payload.expires_at ? new Date(payload.expires_at) : null,
      };
    },
    async revokeConnection() {
      await squareOAuthRequest({
        path: '/oauth2/revoke',
        body: {
          access_token: accessToken,
        },
      });
    },
  };
}

export function torontoLabel(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: STORE_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}