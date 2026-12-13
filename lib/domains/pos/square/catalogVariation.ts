/** Square Catalog variation fields (top-level or nested under item_variation_data). */

export interface SquareCatalogVariationLike {
  sku?: string;
  upc?: string;
  item_variation_data?: {
    sku?: string;
    upc?: string;
    price_money?: { amount?: number | bigint | string | null; currency?: string };
  };
}

export function readSquareVariationCatalogFields(variation: SquareCatalogVariationLike): {
  sku: string | null;
  barcode: string | null;
  retailPrice: number | null;
} {
  const data = variation.item_variation_data;
  const skuRaw = data?.sku ?? variation.sku;
  const upcRaw = data?.upc ?? variation.upc;
  const sku = typeof skuRaw === 'string' ? skuRaw.trim() || null : null;
  const barcode = typeof upcRaw === 'string' ? upcRaw.trim() || null : null;

  const amountRaw = data?.price_money?.amount;
  let retailPrice: number | null = null;
  if (amountRaw !== undefined && amountRaw !== null) {
    const cents = typeof amountRaw === 'bigint' ? Number(amountRaw) : Number(amountRaw);
    if (Number.isFinite(cents) && cents > 0) {
      retailPrice = Number((cents / 100).toFixed(2));
    }
  }

  return { sku, barcode, retailPrice };
}