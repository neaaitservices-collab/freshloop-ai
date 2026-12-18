import type { PosAdapter, PosCatalogItem, PosSyncWindow } from '@/lib/domains/pos/adapter';
import type { PosSale } from '@/lib/domains/pos/types';
import { STORE_TIME_ZONE } from '@/lib/domains/stats/storeTime';
import { squareApiRequest, squareOAuthRequest } from '@/lib/domains/pos/square/http';
import { fetchSquareActiveLocationIds, type SquareApiRequestFn } from '@/lib/domains/pos/square/locations';
import { buildSquareOrdersSearchBody } from '@/lib/domains/pos/square/orderSearch';
import {
  collectSquareOrderPosSales,
  type SquareOrderForPos,
} from '@/lib/domains/pos/square/returns';
import {
  readSquareVariationCatalogFields,
  type SquareCatalogVariationLike,
} from '@/lib/domains/pos/square/catalogVariation';

interface SquareCatalogItemVariation extends SquareCatalogVariationLike {
  id?: string;
}

interface SquareCatalogCategoryRef {
  id?: string;
}

interface SquareCatalogObject {
  id?: string;
  type?: string;
  category_data?: {
    name?: string;
  };
  item_data?: {
    name?: string;
    reporting_category?: SquareCatalogCategoryRef;
    categories?: SquareCatalogCategoryRef[];
    category_id?: string;
    variations?: SquareCatalogItemVariation[];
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
          related_objects?: SquareCatalogObject[];
          cursor?: string;
        }>({
          method: 'POST',
          path: '/v2/catalog/search',
          accessToken,
          body: {
            object_types: ['ITEM'],
            include_related_objects: true,
            cursor,
          },
        });
        const categoryNameById = new Map<string, string>();
        for (const related of payload.related_objects ?? []) {
          if (related.type !== 'CATEGORY' || !related.id) continue;
          const name = related.category_data?.name?.trim();
          if (name) categoryNameById.set(related.id, name);
        }
        for (const object of payload.objects ?? []) {
          if (object.type !== 'ITEM' || !object.id) continue;
          const categoryId =
            object.item_data?.reporting_category?.id ??
            object.item_data?.categories?.[0]?.id ??
            object.item_data?.category_id ??
            null;
          const categoryName = categoryId ? (categoryNameById.get(categoryId) ?? null) : null;
          const variations = object.item_data?.variations ?? [];
          for (const variation of variations) {
            const variationId = variation.id ?? object.id;
            const fields = readSquareVariationCatalogFields(variation);
            out.push({
              externalItemId: variationId,
              name: object.item_data?.name ?? variationId,
              sku: fields.sku,
              barcode: fields.barcode,
              categoryName,
              ...(fields.retailPrice != null ? { retailPrice: fields.retailPrice } : {}),
            });
          }
          if (variations.length === 0) {
            out.push({
              externalItemId: object.id,
              name: object.item_data?.name ?? object.id,
              sku: null,
              barcode: null,
              categoryName,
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
          orders?: SquareOrderForPos[];
          cursor?: string;
        }>({
          method: 'POST',
          path: '/v2/orders/search',
          accessToken,
          body: buildSquareOrdersSearchBody({
            locationIds,
            since: start,
            until: end,
            cursor,
          }),
        });
        for (const order of payload.orders ?? []) {
          const orderLines = await collectSquareOrderPosSales({
            storeId: input.storeId,
            order,
            resolveProduct: (externalItemId) => input.resolveProduct(externalItemId, null, null),
          });
          sales.push(...orderLines);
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