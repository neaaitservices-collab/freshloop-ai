/** Normalized POS sale line consumed by ledger posting. */
export interface PosSale {
  storeId: string;
  /** Catalog product id when the item is matched. */
  productId: string | null;
  /** FreshLoop bundle id when the Square item is linked to a bundle. */
  bundleId?: string | null;
  externalItemId: string;
  externalItemName?: string | null;
  externalOrderId: string;
  externalLineId: string;
  quantity: number;
  unitLabel: string;
  /** Line total in CAD. */
  lineRevenueCad: number;
  /** When the sale completed, store-local (Toronto) instant. */
  soldAt: Date;
  isRefund: boolean;
  /** Square amount-only return: idempotent import only, no inventory reversal. */
  amountOnlyRefund?: boolean;
  /** Original sale order id from a Square return (`returns[].source_order_id`). Lookup only. */
  sourceOrderId?: string;
  /** Original sale line uid from a Square return (`return_line_items[].source_line_item_uid`). Lookup only. */
  sourceLineUid?: string;
}

export type PosProviderId = 'SQUARE' | 'CLOVER' | 'LIGHTSPEED' | 'SHOPIFY';