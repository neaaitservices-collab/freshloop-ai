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

/** Units the receiver can pick on an invoice line. OCR text is mapped onto this list. */
export const RECEIVE_PICKER_UNITS = [
  'case',
  'each',
  'lb',
  'kg',
  'g',
  'L',
  'ml',
  'bag',
  'box',
  'flat',
  'tray',
  'pail',
] as const;

export type ReceivePickerUnit = (typeof RECEIVE_PICKER_UNITS)[number];

const RECEIVE_UNIT_ALIASES: Record<string, ReceivePickerUnit> = {
  case: 'case',
  cases: 'case',
  cs: 'case',
  each: 'each',
  ea: 'each',
  pc: 'each',
  pcs: 'each',
  piece: 'each',
  pieces: 'each',
  unit: 'each',
  units: 'each',
  ct: 'each',
  count: 'each',
  lb: 'lb',
  lbs: 'lb',
  pound: 'lb',
  pounds: 'lb',
  kg: 'kg',
  kgs: 'kg',
  kilogram: 'kg',
  kilograms: 'kg',
  g: 'g',
  gram: 'g',
  grams: 'g',
  l: 'L',
  liter: 'L',
  litre: 'L',
  liters: 'L',
  litres: 'L',
  ml: 'ml',
  milliliter: 'ml',
  millilitre: 'ml',
  milliliters: 'ml',
  millilitres: 'ml',
  bag: 'bag',
  bags: 'bag',
  bg: 'bag',
  box: 'box',
  boxes: 'box',
  bx: 'box',
  flat: 'flat',
  flats: 'flat',
  tray: 'tray',
  trays: 'tray',
  pail: 'pail',
  pails: 'pail',
};

const RECEIVE_CONTAINERS = new Set<ReceivePickerUnit>(['case', 'bag', 'box', 'flat', 'tray', 'pail']);

export function isReceivePickerUnit(value: string | null | undefined): value is ReceivePickerUnit {
  return RECEIVE_PICKER_UNITS.some((unit) => unit === value);
}

export function isReceiveContainer(unit: ReceivePickerUnit): boolean {
  return RECEIVE_CONTAINERS.has(unit);
}

/**
 * Prefill for the receive-unit picker.
 * A known alias wins. Any other container becomes case. Anything else becomes each.
 * A fractional container stays each, matching quantity kind.
 */
export function receiveUnitFromInvoiceUnit(
  unit: string | undefined,
  quantity?: number | null
): ReceivePickerUnit {
  const mapped = RECEIVE_UNIT_ALIASES[normalizeInvoiceUnit(unit)];
  if (mapped) {
    if (isReceiveContainer(mapped) && !quantityIsWhole(quantity)) return 'each';
    return mapped;
  }
  return quantityKindForInvoiceUnit(unit, undefined, quantity) === 'cases' ? 'case' : 'each';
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
