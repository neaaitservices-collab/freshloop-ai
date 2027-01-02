import { isReadableExternalName } from '@/lib/domains/pos/externalName';
import type { PosSale } from '@/lib/domains/pos/types';
import {
  moneyCad,
  squareAmountOnlyReturnLineId,
  squareLineRevenueCad,
  squareRefundExternalLineId,
} from '@/lib/domains/pos/square/lineRevenue';

export interface SquareOrderLineItem {
  uid?: string;
  catalog_object_id?: string;
  name?: string;
  variation_name?: string;
  quantity?: string;
  total_money?: { amount?: number; currency?: string };
  total_tax_money?: { amount?: number; currency?: string };
  total_discount_money?: { amount?: number; currency?: string };
}

export interface SquareReturnLineItem {
  uid?: string;
  source_line_item_uid?: string;
  catalog_object_id?: string;
  quantity?: string;
  total_money?: { amount?: number; currency?: string };
  total_tax_money?: { amount?: number; currency?: string };
}

export interface SquareOrderReturn {
  uid?: string;
  source_order_id?: string;
  created_at?: string;
  return_line_items?: SquareReturnLineItem[];
  return_amount?: { amount?: number; currency?: string };
  return_amounts?: { total_money?: { amount?: number; currency?: string } }[];
}

function squareSourceRef(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

export interface SquareOrderForPos {
  id?: string;
  created_at?: string;
  closed_at?: string;
  updated_at?: string;
  line_items?: SquareOrderLineItem[];
  returns?: SquareOrderReturn[];
}

function squareOrderLineDisplayName(line: SquareOrderLineItem): string | undefined {
  const name = line.name?.trim();
  if (!name) return undefined;
  const variation = line.variation_name?.trim();
  if (variation && variation.toLowerCase() !== name.toLowerCase()) {
    return `${name} - ${variation}`;
  }
  return name;
}

function orderSaleSoldAt(order: SquareOrderForPos): Date {
  const iso = order.closed_at ?? order.created_at;
  return iso ? new Date(iso) : new Date();
}

/** When a return has no `created_at`, use the order update time so refunds land on the correct day. */
function orderRefundFallbackSoldAt(order: SquareOrderForPos): Date {
  const iso = order.updated_at ?? order.closed_at ?? order.created_at;
  return iso ? new Date(iso) : new Date();
}

export function mapSquareSaleLine(input: {
  storeId: string;
  order: SquareOrderForPos;
  line: SquareOrderLineItem;
  productId: string | null;
  externalItemId: string;
}): PosSale | null {
  const qty = Number.parseFloat(input.line.quantity ?? '0');
  if (!Number.isFinite(qty) || qty <= 0) return null;
  if (!input.order.id || !input.line.uid) return null;

  const displayName = squareOrderLineDisplayName(input.line);
  return {
    storeId: input.storeId,
    productId: input.productId,
    externalItemId: input.externalItemId,
    externalOrderId: input.order.id,
    externalLineId: input.line.uid,
    quantity: qty,
    unitLabel: 'each',
    lineRevenueCad: squareLineRevenueCad(input.line),
    soldAt: orderSaleSoldAt(input.order),
    isRefund: false,
    ...(isReadableExternalName(displayName, input.externalItemId)
      ? { externalItemName: displayName }
      : {}),
  };
}

export function mapSquareReturnLineItem(input: {
  storeId: string;
  order: SquareOrderForPos;
  returnUid: string;
  returnLine: SquareReturnLineItem;
  productId: string | null;
  externalItemId: string;
  soldAt?: Date;
  sourceOrderId?: string;
}): PosSale | null {
  const qty = Number.parseFloat(input.returnLine.quantity ?? '0');
  if (!Number.isFinite(qty) || qty <= 0) return null;
  if (!input.order.id || !input.returnLine.uid) return null;

  const sourceOrderId = squareSourceRef(input.sourceOrderId);
  const sourceLineUid = squareSourceRef(input.returnLine.source_line_item_uid);
  return {
    storeId: input.storeId,
    productId: input.productId,
    externalItemId: input.externalItemId,
    externalOrderId: input.order.id,
    externalLineId: squareRefundExternalLineId(input.returnUid, input.returnLine.uid),
    quantity: qty,
    unitLabel: 'each',
    lineRevenueCad: squareLineRevenueCad(input.returnLine),
    soldAt: input.soldAt ?? orderRefundFallbackSoldAt(input.order),
    isRefund: true,
    amountOnlyRefund: false,
    ...(sourceOrderId ? { sourceOrderId } : {}),
    ...(sourceLineUid ? { sourceLineUid } : {}),
  };
}

export function mapSquareAmountOnlyReturn(input: {
  storeId: string;
  order: SquareOrderForPos;
  orderReturn: SquareOrderReturn;
  soldAt?: Date;
}): PosSale | null {
  const returnUid = input.orderReturn.uid?.trim();
  if (!input.order.id || !returnUid) return null;
  const amountCad = resolveAmountOnlyReturnCad(input.orderReturn);
  if (amountCad <= 0) return null;

  const sourceOrderId = squareSourceRef(input.orderReturn.source_order_id);
  return {
    storeId: input.storeId,
    productId: null,
    externalItemId: `amount-only:${returnUid}`,
    externalOrderId: input.order.id,
    externalLineId: squareAmountOnlyReturnLineId(returnUid),
    quantity: 0,
    unitLabel: 'each',
    lineRevenueCad: amountCad,
    soldAt: input.soldAt ?? orderRefundFallbackSoldAt(input.order),
    isRefund: true,
    amountOnlyRefund: true,
    ...(sourceOrderId ? { sourceOrderId } : {}),
  };
}

export function resolveAmountOnlyReturnCad(row: SquareOrderReturn): number {
  const direct = moneyCad(row.return_amount);
  if (direct > 0) return direct;
  const fromAmounts = row.return_amounts?.[0]?.total_money;
  return moneyCad(fromAmounts);
}

export async function collectSquareOrderPosSales(input: {
  storeId: string;
  order: SquareOrderForPos;
  resolveProduct: (externalItemId: string) => Promise<string | null>;
}): Promise<PosSale[]> {
  const sales: PosSale[] = [];

  for (const line of input.order.line_items ?? []) {
    const catalogId = line.catalog_object_id ?? line.uid ?? '';
    if (!catalogId) continue;
    const productId = await input.resolveProduct(catalogId);
    const mapped = mapSquareSaleLine({
      storeId: input.storeId,
      order: input.order,
      line,
      productId,
      externalItemId: catalogId,
    });
    if (mapped) sales.push(mapped);
  }

  for (const orderReturn of input.order.returns ?? []) {
    const returnUid = orderReturn.uid?.trim();
    if (!returnUid) continue;
    const soldAt = orderReturn.created_at
      ? new Date(orderReturn.created_at)
      : orderRefundFallbackSoldAt(input.order);
    const returnLines = orderReturn.return_line_items ?? [];

    if (returnLines.length === 0) {
      const amountOnly = mapSquareAmountOnlyReturn({
        storeId: input.storeId,
        order: input.order,
        orderReturn,
        soldAt,
      });
      if (amountOnly) sales.push(amountOnly);
      continue;
    }

    for (const returnLine of returnLines) {
      const catalogId = returnLine.catalog_object_id ?? '';
      if (!catalogId) continue;
      const productId = await input.resolveProduct(catalogId);
      const mapped = mapSquareReturnLineItem({
        storeId: input.storeId,
        order: input.order,
        returnUid,
        returnLine,
        productId,
        externalItemId: catalogId,
        soldAt,
        sourceOrderId: orderReturn.source_order_id,
      });
      if (mapped) sales.push(mapped);
    }
  }

  return sales;
}