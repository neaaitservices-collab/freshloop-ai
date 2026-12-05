export type OcrQuantityKind = 'units' | 'cases';

const WEIGHT_OR_VOLUME_INVOICE_UNITS = new Set([
  'lb',
  'lbs',
  'pound',
  'pounds',
  'kg',
  'kgs',
  'kilogram',
  'kilograms',
  'g',
  'gram',
  'grams',
  'oz',
  'ounce',
  'ounces',
  'l',
  'liter',
  'litre',
  'liters',
  'litres',
  'ml',
  'milliliter',
  'millilitre',
  'milliliters',
  'millilitres',
]);

/** A printed count is already sellable pieces. Pack size does not turn it into cases. */
const COUNT_INVOICE_UNITS = new Set([
  'ea',
  'each',
  'unit',
  'units',
  'pc',
  'pcs',
  'piece',
  'pieces',
  'ct',
  'count',
  'dz',
  'doz',
  'dozen',
  'bunch',
  'bn',
  'tub',
]);

/** One printed container is one case when the quantity is a whole number. */
const CONTAINER_INVOICE_UNITS = new Set([
  'bag',
  'bags',
  'bg',
  'sack',
  'sacks',
  'sk',
  'box',
  'boxes',
  'bx',
  'crate',
  'crates',
  'carton',
  'cartons',
  'ctn',
  'pkg',
  'pkgs',
  'package',
  'packages',
  'tote',
  'totes',
  'bundle',
  'bundles',
  'case',
  'cases',
  'cs',
  'flat',
  'flats',
  'tray',
  'trays',
  'pail',
  'pails',
]);

function normalizeInvoiceUnit(unit: string | undefined): string {
  return (unit ?? '').trim().toLowerCase().replace(/\.+$/g, '');
}

/** A missing quantity does not block a container. A fraction stays sellable units. */
function quantityIsWhole(quantity: number | null | undefined): boolean {
  if (quantity == null) return true;
  return Number.isFinite(quantity) && Number.isInteger(quantity);
}

/**
 * A bag, box, flat, or other container is one case only when the quantity is whole.
 * Count units (pc, ea, each) and weight or volume stay units. Pack size is not a kind.
 */
export function quantityKindForInvoiceUnit(
  unit: string | undefined,
  explicit?: OcrQuantityKind,
  quantity?: number | null
): OcrQuantityKind {
  if (explicit === 'cases' || explicit === 'units') return explicit;
  const value = normalizeInvoiceUnit(unit);
  if (!value) return 'units';
  if (WEIGHT_OR_VOLUME_INVOICE_UNITS.has(value) || COUNT_INVOICE_UNITS.has(value)) return 'units';
  if (CONTAINER_INVOICE_UNITS.has(value) || value.includes('case')) {
    return quantityIsWhole(quantity) ? 'cases' : 'units';
  }
  return 'units';
}
