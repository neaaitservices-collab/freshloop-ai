import { INVOICE_PRODUCT_RESOLUTION_HINT } from '@/lib/domains/receiving/invoiceLineReview';

export interface InvoiceMatchChoice {
  productId?: string;
  productName?: string;
  productPicked?: boolean;
  remember?: boolean;
  unlink?: boolean;
  createNew?: boolean;
  pickerOpen?: boolean;
  /** Clerk-confirmed invoice quantity unit (catalog abbreviation). */
  lineQuantityUnit?: string;
  lineQuantityUnitLowConfidence?: boolean;
  /** Entered unit price for a $0 misread. */
  unitCost?: number;
  /** Manager marks a misread line not stocked. */
  notStocked?: boolean;
  notStockedReason?: string;
  /** Clerk-entered shelf price for a new catalog item. */
  retailPrice?: number;
  /** Compact pack unit chip: EA, LB, KG, CS, L, ML, G. */
  packUnit?: string;
  /** Optional shelf life in days for a new catalog item. */
  shelfLifeDays?: number;
  /** Clerk-selected department on a create-new line. */
  department?: string;
}

export interface InvoiceMatchResolutionLine {
  index: number;
  product_id?: string;
  remember?: boolean;
  unlink?: boolean;
  create_new?: boolean;
  unit_cost?: number;
  not_stocked?: boolean;
  not_stocked_reason?: string;
  retail_price?: number;
  pack_unit?: string;
  shelf_life_days?: number;
  department?: string;
  case_pack_size?: number;
  line_name?: string;
}

/** Clerk picks sent with a receive save. Blank product ids are left off. */
export function invoiceMatchResolutions(
  logs: ReadonlyArray<{ id: string; draftLineIndex?: number }>,
  choices: Readonly<Record<string, InvoiceMatchChoice | undefined>>,
  supplierSaved: boolean
): { lines: InvoiceMatchResolutionLine[] } | undefined {
  const lines: InvoiceMatchResolutionLine[] = [];
  for (const log of logs) {
    if (typeof log.draftLineIndex !== 'number') continue;
    const choice = choices[log.id];
    if (!choice) continue;
    const productId = choice.productId?.trim() ?? '';
    const picked = choice.productPicked === true && Boolean(productId);
    const unlink = choice.unlink === true;
    const notStocked = choice.notStocked === true;
    const createNew = choice.createNew === true && !picked && !notStocked;
    const reason = choice.notStockedReason?.trim() ?? '';
    const priced = typeof choice.unitCost === 'number' && Number.isFinite(choice.unitCost) && choice.unitCost > 0;
    const retail =
      typeof choice.retailPrice === 'number' && Number.isFinite(choice.retailPrice) && choice.retailPrice >= 0
        ? choice.retailPrice
        : undefined;
    const packUnit = choice.packUnit?.trim() ?? '';
    const shelfLife =
      typeof choice.shelfLifeDays === 'number' &&
      Number.isInteger(choice.shelfLifeDays) &&
      choice.shelfLifeDays >= 1 &&
      choice.shelfLifeDays <= 365
        ? choice.shelfLifeDays
        : undefined;
    const department = choice.department?.trim() ?? '';
    if (!picked && !unlink && !createNew && !notStocked && !priced) continue;
    lines.push({
      index: log.draftLineIndex,
      ...(picked ? { product_id: productId } : {}),
      ...(picked || createNew ? { remember: supplierSaved && choice.remember !== false } : {}),
      ...(unlink ? { unlink: true } : {}),
      ...(createNew ? { create_new: true } : {}),
      ...(priced ? { unit_cost: choice.unitCost } : {}),
      ...(notStocked ? { not_stocked: true, ...(reason ? { not_stocked_reason: reason } : {}) } : {}),
      ...(createNew && retail !== undefined ? { retail_price: retail } : {}),
      ...(createNew && packUnit ? { pack_unit: packUnit } : {}),
      ...(createNew && shelfLife !== undefined ? { shelf_life_days: shelfLife } : {}),
      ...(createNew && department ? { department } : {}),
    });
  }
  return lines.length > 0 ? { lines } : undefined;
}

/** True when the line will post with a catalog id or an explicit create-new flag. */
export function receiveLineCatalogResolved(
  log: { productId?: string | null },
  choice?: InvoiceMatchChoice
): boolean {
  if (choice?.createNew === true) return true;
  if (choice?.productPicked === true && choice.productId?.trim()) return true;
  if (choice?.unlink === true) return false;
  return Boolean(log.productId?.trim());
}

export function receiveLineCatalogResolutionMessage(
  log: { productId?: string | null },
  choice?: InvoiceMatchChoice
): string | null {
  return receiveLineCatalogResolved(log, choice) ? null : INVOICE_PRODUCT_RESOLUTION_HINT;
}

/** A line still needs a catalog pick or an explicit create-new before stock can post. */
export function lineUnresolvedForReceive(
  catalogProductId: string | null | undefined,
  choice: InvoiceMatchChoice | undefined
): boolean {
  if (choice?.createNew === true) return false;
  const picked = choice?.productPicked === true && Boolean(choice.productId?.trim());
  const id = picked ? choice.productId : catalogProductId;
  return !id?.trim();
}

export function catalogSearchSeedFromInvoiceName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return '';
  const simplified = trimmed
    .replace(/\b\d+\s*(ct|count|pk|pack|x\d+|lb|lbs|kg)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const words = simplified.split(' ').filter(Boolean);
  return (words.slice(0, 4).join(' ') || trimmed).slice(0, 64);
}
