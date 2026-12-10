import { matchProductWithScore } from '@/lib/domains/inventory/productMatching';
import {
  loadActiveSupplierProductLinks,
  normalizeSupplierCode,
  type SupplierProductLinkRef,
} from '@/lib/domains/receiving/supplierProductMatch';
import type { ParsedPriceListRow } from '@/lib/domains/suppliers/priceListParse';
import type { Prisma } from '@prisma/client';

export type PriceListMatchResult = {
  line: number;
  productId: string | null;
  productName: string | null;
  matchSource: 'barcode' | 'supplier_code' | 'name' | null;
  score: number | null;
};

type CatalogProduct = { id: string; name: string; barcode: string | null };

type Db = Prisma.TransactionClient | { product: Prisma.TransactionClient['product']; supplierProductMatch: Prisma.TransactionClient['supplierProductMatch'] };

function byBarcode(catalog: readonly CatalogProduct[], sku: string): CatalogProduct | null {
  const key = sku.trim();
  if (!key) return null;
  return catalog.find((row) => row.barcode?.trim() === key) ?? null;
}

function bySupplierCode(
  links: readonly SupplierProductLinkRef[],
  catalog: readonly CatalogProduct[],
  sku: string
): CatalogProduct | null {
  const codeKey = normalizeSupplierCode(sku);
  if (!codeKey) return null;
  const link = links.find((row) => row.matchType === 'code' && row.matchKey === codeKey);
  if (!link) return null;
  return catalog.find((row) => row.id === link.productId) ?? null;
}

export function matchPriceListRow(input: {
  row: ParsedPriceListRow;
  links: readonly SupplierProductLinkRef[];
  catalog: readonly CatalogProduct[];
}): PriceListMatchResult {
  const base = {
    line: input.row.line,
    productId: null as string | null,
    productName: null as string | null,
    matchSource: null as PriceListMatchResult['matchSource'],
    score: null as number | null,
  };
  if (input.row.error) return base;
  const sku = input.row.supplierSku?.trim() ?? '';
  if (sku) {
    const barcodeHit = byBarcode(input.catalog, sku);
    if (barcodeHit) {
      return { ...base, productId: barcodeHit.id, productName: barcodeHit.name, matchSource: 'barcode', score: 100 };
    }
    const codeHit = bySupplierCode(input.links, input.catalog, sku);
    if (codeHit) {
      return { ...base, productId: codeHit.id, productName: codeHit.name, matchSource: 'supplier_code', score: 100 };
    }
  }
  const fuzzy = matchProductWithScore(input.row.rawName, [...input.catalog]);
  if (!fuzzy) return base;
  return {
    ...base,
    productId: fuzzy.product.id,
    productName: fuzzy.product.name,
    matchSource: 'name',
    score: fuzzy.score,
  };
}

export async function matchPriceListRows(
  db: Db,
  supplierId: string,
  rows: ParsedPriceListRow[]
): Promise<PriceListMatchResult[]> {
  const links = await loadActiveSupplierProductLinks(supplierId, db as Prisma.TransactionClient);
  const catalog = await db.product.findMany({
    where: { catalogActive: true, isManufactured: false },
    select: { id: true, name: true, barcode: true },
    orderBy: { name: 'asc' },
  });
  return rows.map((row) => matchPriceListRow({ row, links, catalog }));
}