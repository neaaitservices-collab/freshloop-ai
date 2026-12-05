import type { CatalogUnitRecord } from '@/lib/domains/catalog/unitCatalog';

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

const OCR_UNIT_ALIASES: Record<string, string> = {
  cs: 'case',
  ctn: 'case',
  case: 'case',
  cases: 'case',
  bag: 'bag',
  bags: 'bag',
  bx: 'box',
  box: 'box',
  flat: 'flat',
  tray: 'tray',
  pail: 'pail',
  ea: 'each',
  each: 'each',
  unit: 'each',
  units: 'each',
  ct: 'each',
  count: 'each',
  pc: 'pc',
  pcs: 'pc',
  piece: 'pc',
  pieces: 'pc',
  lb: 'lb',
  lbs: 'lb',
  pound: 'lb',
  pounds: 'lb',
  oz: 'oz',
  ounce: 'oz',
  kg: 'kg',
  kilogram: 'kg',
  g: 'g',
  gram: 'g',
  grams: 'g',
  l: 'L',
  liter: 'L',
  litre: 'L',
  ml: 'ml',
  milliliter: 'ml',
  dozen: 'dozen',
  dz: 'dozen',
};

export type InvoiceUnitInference = {
  abbreviation: string;
  lowConfidence: boolean;
  unitInvalid: boolean;
};

/**
 * A bag, box, flat, or other container is one case only when the quantity is whole.
 * Count units (pc, ea, each, ct) and weight or volume stay units. Pack size is not a kind.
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

function catalogAbbrevSet(units: CatalogUnitRecord[]): Set<string> {
  return new Set(units.map((row) => row.abbreviation.toLowerCase()));
}

/**
 * Maps a printed invoice unit string onto a catalog abbreviation.
 * `ct` and `count` alias to `each`. Low confidence when OCR confidence is weak.
 */
export function inferInvoiceLineUnit(input: {
  rawUnit: string;
  ocrConfidence?: number | null;
  units: CatalogUnitRecord[];
}): InvoiceUnitInference {
  const allowed = catalogAbbrevSet(input.units);
  const raw = input.rawUnit.trim().toLowerCase();
  if (!raw) {
    return { abbreviation: 'each', lowConfidence: true, unitInvalid: true };
  }
  const direct = allowed.has(raw) ? raw : null;
  const alias = OCR_UNIT_ALIASES[raw];
  const resolved = direct ?? (alias && allowed.has(alias) ? alias : null);
  const lowFromOcr =
    input.ocrConfidence != null &&
    Number.isFinite(input.ocrConfidence) &&
    input.ocrConfidence > 0 &&
    input.ocrConfidence < 0.72;
  if (!resolved) {
    return { abbreviation: 'each', lowConfidence: true, unitInvalid: true };
  }
  const lowConfidence = lowFromOcr || raw !== resolved;
  return {
    abbreviation: resolved,
    lowConfidence,
    unitInvalid: false,
  };
}
