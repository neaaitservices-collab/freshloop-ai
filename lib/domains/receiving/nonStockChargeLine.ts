/** Single source of truth for invoice fee and charge lines that must not post stock. */

const NON_STOCK_SUPPLIER_CODES = new Set(['FUEL', 'XCALL']);
const CHARGE_UNITS = new Set(['chrg', 'charge', 'charges', 'fee', 'fees']);
const CHARGE_NAME =
  /\b(?:fees?|charges?|surcharges?|deliver(?:y|ies)|service\s+fees?|deposits?|fuel)\b/i;

export function isNonStockChargeLine(line: {
  supplierCode?: string | null;
  itemName?: string | null;
  unit?: string | null;
}): boolean {
  const code = (line.supplierCode ?? '').trim().toUpperCase();
  if (code && NON_STOCK_SUPPLIER_CODES.has(code)) return true;
  const unit = (line.unit ?? '').trim().toLowerCase();
  if (unit && CHARGE_UNITS.has(unit)) return true;
  const name = (line.itemName ?? '').trim();
  const lower = name.toLowerCase();
  if (lower === 'fuel surcharge' || lower === 'see comment line') return true;
  return CHARGE_NAME.test(name);
}
