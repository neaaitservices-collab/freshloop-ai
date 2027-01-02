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
}

export type PosProviderId = 'SQUARE' | 'CLOVER' | 'LIGHTSPEED' | 'SHOPIFY';