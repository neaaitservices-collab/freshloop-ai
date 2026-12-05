import type { CatalogUnitRecord } from '@/lib/domains/catalog/unitCatalog';

const OCR_UNIT_ALIASES: Record<string, string> = {
  cs: 'case',
  ctn: 'case',
  ct: 'case',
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

function catalogAbbrevSet(units: CatalogUnitRecord[]): Set<string> {
  return new Set(units.map((row) => row.abbreviation.toLowerCase()));
}

/**
 * Maps a printed invoice unit string onto a catalog abbreviation.
 * Low confidence when OCR confidence is weak or the token is ambiguous.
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