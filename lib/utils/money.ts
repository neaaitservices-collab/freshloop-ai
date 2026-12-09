/** Currency helpers — store/display as dollars; compute in integer cents to reduce drift. */

export function toCents(dollars: number): number {
  if (!Number.isFinite(dollars)) return 0;
  return Math.round(dollars * 100);
}

export function fromCents(cents: number): number {
  if (!Number.isFinite(cents)) return 0;
  return Number((cents / 100).toFixed(2));
}

/** Round a dollar amount to cents. */
export function roundCad(dollars: number): number {
  return fromCents(toCents(dollars));
}

/**
 * Ledger unit costs are stored at 4 decimal places (finer than a cent).
 * Round a CAD amount once, at the end of a cost formula.
 */
export function roundCadUnitCost(dollars: number): number {
  if (!Number.isFinite(dollars)) return 0;
  return Number(dollars.toFixed(4));
}

const cadMoney = new Intl.NumberFormat('en-CA', {
  style: 'currency',
  currency: 'CAD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** Shared store money. Missing values stay an em dash. */
export function formatCad(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '—';
  return cadMoney.format(value);
}

export function formatCadDigits(value: number, digits: 0 | 2 | 4): string {
  if (!Number.isFinite(value)) return '—';
  return new Intl.NumberFormat('en-CA', {
    style: 'currency',
    currency: 'CAD',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
}

export function formatCadCompact(value: number): string {
  if (!Number.isFinite(value)) return '—';
  if (Math.abs(value) >= 1000) {
    return new Intl.NumberFormat('en-CA', {
      style: 'currency',
      currency: 'CAD',
      notation: 'compact',
      maximumFractionDigits: 1,
    }).format(value);
  }
  return formatCadDigits(value, 0);
}

export function multiplyMoney(unitPriceDollars: number, quantity: number): number {
  const cents = Math.round(toCents(unitPriceDollars) * quantity);
  return fromCents(cents);
}

export function markdownRevenueImpact(
  quantityUnits: number,
  regularPrice: number,
  markdownPrice: number
): number {
  const perUnitCents = Math.max(0, toCents(regularPrice) - toCents(markdownPrice));
  return fromCents(Math.round(perUnitCents * quantityUnits));
}
