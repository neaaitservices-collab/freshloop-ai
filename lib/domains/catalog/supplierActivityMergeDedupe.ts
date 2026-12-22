export function isIndexedAutoPriceChange(row: {
  type: string;
  source: string;
  note: string | null;
  productId: string | null;
  vendorInvoiceId: string | null;
}): boolean {
  return (
    row.type === 'PRICE_CHANGE' &&
    row.source === 'AUTO' &&
    row.note === null &&
    row.productId !== null &&
    row.vendorInvoiceId !== null
  );
}