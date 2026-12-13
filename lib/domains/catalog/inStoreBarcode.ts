/** UPC-A check digit (GS1) for 11-digit payload. */
export function upcACheckDigit(elevenDigitPayload: string): number {
  if (!/^\d{11}$/.test(elevenDigitPayload)) {
    throw new Error('UPC-A payload must be 11 digits.');
  }
  let sum = 0;
  for (let i = 0; i < 11; i += 1) {
    const digit = Number(elevenDigitPayload[i]);
    sum += i % 2 === 0 ? digit * 3 : digit;
  }
  return (10 - (sum % 10)) % 10;
}

/** 12-digit in-store UPC-A in prefix-2 restricted range with valid check digit. */
export function buildInStoreUpcA(payload11: string): string {
  const check = upcACheckDigit(payload11);
  return `${payload11}${check}`;
}

export function randomInStorePayload11(): string {
  const suffix = Math.floor(Math.random() * 10_000_000_000)
    .toString()
    .padStart(10, '0');
  return `2${suffix}`;
}

export function generateInStoreBarcodeCandidate(): string {
  return buildInStoreUpcA(randomInStorePayload11());
}

export type BarcodeCollisionCheck = (barcode: string) => Promise<boolean>;

const MAX_BARCODE_ATTEMPTS = 12;

export async function generateUniqueInStoreBarcode(
  isTaken: BarcodeCollisionCheck
): Promise<string> {
  for (let attempt = 0; attempt < MAX_BARCODE_ATTEMPTS; attempt += 1) {
    const candidate = generateInStoreBarcodeCandidate();
    const taken = await isTaken(candidate);
    if (!taken) return candidate;
  }
  throw new Error('Could not allocate a unique in-store barcode. Try again.');
}