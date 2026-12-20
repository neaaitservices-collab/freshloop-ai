const WEIGHT_VOLUME_UNITS = new Set(['lb', 'lbs', 'kg', 'g', 'oz', 'l', 'ml']);

export const INVOICE_OCR_SWAP_REVIEW_CONFIDENCE = 0.84;

function atMostTwoDecimals(value: number): boolean {
  return Math.abs(value * 100 - Math.round(value * 100)) < 1e-9;
}

export function looksLikeQtyPriceSwap(input: { quantity: number; unitCost: number; unit: string }): boolean {
  const { quantity, unitCost, unit } = input;
  if (!(quantity > 1)) return false;
  if (Number.isInteger(quantity)) return false;
  if (!atMostTwoDecimals(quantity)) return false;
  if (!Number.isInteger(unitCost) || unitCost < 1) return false;
  const normalizedUnit = unit.trim().toLowerCase();
  if (WEIGHT_VOLUME_UNITS.has(normalizedUnit)) return false;
  return true;
}

export function qtyPriceSwapGap(lineNumber: number, quantity: number, unitCost: number): string {
  return `Line ${lineNumber} quantity ${quantity} and unit cost ${unitCost.toFixed(2)} may be swapped (quantity × cost still equals the total). Check the quantity against the invoice.`;
}

function normalizeConfidenceFraction(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return INVOICE_OCR_SWAP_REVIEW_CONFIDENCE;
  }
  if (raw > 1 && raw <= 100) {
    return Math.min(raw / 100, INVOICE_OCR_SWAP_REVIEW_CONFIDENCE);
  }
  if (raw >= 0 && raw <= 1) {
    return Math.min(raw, INVOICE_OCR_SWAP_REVIEW_CONFIDENCE);
  }
  return INVOICE_OCR_SWAP_REVIEW_CONFIDENCE;
}

export function capSwapConfidence(raw: unknown): number {
  return normalizeConfidenceFraction(raw);
}

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;

export function invoiceNotesGap(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const stripped = raw.replace(CONTROL_CHARS, ' ').replace(/\s+/g, ' ').trim();
  if (!stripped) return null;
  const capped = stripped.length > 160 ? stripped.slice(0, 160) : stripped;
  return `Invoice note: "${capped}" (read from the page, not applied to stock).`;
}