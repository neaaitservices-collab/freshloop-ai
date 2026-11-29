import { ocrLinePostsAsNewCatalogItem } from '@/lib/domains/receiving/invoiceLineReview';

export type OcrReceiveQuantityKind = 'units' | 'cases';

/** Preview lines say `unit: "cases"`. Posting must not treat that quantity as units. */
export function quantityKindForInvoiceUnit(
  unit: string | undefined,
  explicit?: OcrReceiveQuantityKind
): OcrReceiveQuantityKind {
  if (explicit === 'cases' || explicit === 'units') return explicit;
  const value = (unit ?? '').trim().toLowerCase();
  if (value.includes('case') || value === 'cs' || value === 'ctn') return 'cases';
  return 'units';
}

export type DraftLineForReceiving = {
  product_id?: string;
  product_picked?: boolean;
  create_new?: boolean;
  line_name?: string | null;
  quantity: number;
  quantity_kind?: OcrReceiveQuantityKind;
  unit?: string;
  unit_cost: number;
  case_pack_size?: number;
};

function draftPackSize(line: DraftLineForReceiving): number {
  const pack = Number(line.case_pack_size);
  if (Number.isFinite(pack) && pack > 0 && pack <= 1_000_000) return pack;
  return 1;
}

/** Pack and product identity for posting a saved OCR line to the ledger. */
export function draftLineReceivingFields(line: DraftLineForReceiving): {
  productId: string | undefined;
  catalogCreateNew: boolean;
  packSize: number;
  casesReceived: number;
  caseCost: number;
  unresolved: boolean;
} {
  const catalogCreateNew = line.create_new === true;
  const productId = line.product_id?.trim() || undefined;
  const unresolved = !catalogCreateNew && !productId;
  const kind = line.quantity_kind ?? quantityKindForInvoiceUnit(line.unit);
  return {
    productId: catalogCreateNew ? undefined : productId,
    catalogCreateNew,
    packSize: kind === 'cases' ? draftPackSize(line) : 1,
    casesReceived: line.quantity,
    caseCost: line.unit_cost,
    unresolved,
  };
}

/** Posting defaults unmatched lines to a new SKU unless the draft set create_new: false. */
export function draftLinePostingCatalog(line: DraftLineForReceiving): {
  productId: string | undefined;
  catalogCreateNew: boolean;
  packSize: number;
  casesReceived: number;
  caseCost: number;
  blocked: boolean;
} {
  const fields = draftLineReceivingFields(line);
  const implicitNew = ocrLinePostsAsNewCatalogItem(line);
  return {
    productId: fields.catalogCreateNew || implicitNew ? undefined : fields.productId,
    catalogCreateNew: fields.catalogCreateNew || implicitNew,
    packSize: fields.packSize,
    casesReceived: fields.casesReceived,
    caseCost: fields.caseCost,
    blocked: fields.unresolved && line.create_new === false,
  };
}