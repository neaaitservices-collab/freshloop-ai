import sharp from 'sharp';

/** Longest edge sent to Gemini for invoice photos. Matches the client prepare edge. */
export const INVOICE_PHOTO_MAX_EDGE = 2000;
export const INVOICE_PHOTO_JPEG_QUALITY = 85;
/** Decoded upload cap, checked before sharp runs. */
export const INVOICE_PHOTO_MAX_BYTES = 8 * 1024 * 1024;
/** Reject decompression bombs. A 48MP phone photo still fits. */
export const INVOICE_PHOTO_MAX_PIXELS = 50_000_000;
/** Invoice PDFs longer than this are rejected before they are sent. */
export const INVOICE_PDF_MAX_PAGES = 8;

export type InvoicePhotoKind = 'jpeg' | 'png' | 'webp' | 'pdf' | 'unknown';

export function invoicePhotoKind(input: Buffer): InvoicePhotoKind {
  if (input.length >= 3 && input[0] === 0xff && input[1] === 0xd8 && input[2] === 0xff) return 'jpeg';
  if (
    input.length >= 8 &&
    input[0] === 0x89 &&
    input[1] === 0x50 &&
    input[2] === 0x4e &&
    input[3] === 0x47 &&
    input[4] === 0x0d &&
    input[5] === 0x0a &&
    input[6] === 0x1a &&
    input[7] === 0x0a
  ) {
    return 'png';
  }
  if (
    input.length >= 12 &&
    input.toString('ascii', 0, 4) === 'RIFF' &&
    input.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'webp';
  }
  if (input.length >= 4 && input.toString('ascii', 0, 4) === '%PDF') return 'pdf';
  return 'unknown';
}

export function invoicePhotoWithinPixelCap(width: number, height: number): boolean {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return false;
  return width * height <= INVOICE_PHOTO_MAX_PIXELS;
}

/** Counts uncompressed page objects. Returns null when the file does not list them in clear text. */
export function invoicePdfPageCount(input: Buffer): number | null {
  const pages = input.toString('latin1').match(/\/Type\s*\/Page(?!s)/g);
  if (!pages || pages.length === 0) return null;
  return pages.length;
}

function assertInvoicePdf(input: Buffer): void {
  if (input.length > INVOICE_PHOTO_MAX_BYTES) {
    throw new Error('This PDF is too large. Send a smaller file.');
  }
  const text = input.toString('latin1');
  if (text.includes('/Encrypt')) {
    throw new Error('This PDF is encrypted. Send an unlocked copy.');
  }
  if (!text.includes('%%EOF')) {
    throw new Error('This PDF is incomplete. The file has no ending marker.');
  }
  const pages = invoicePdfPageCount(input);
  if (pages != null && pages > INVOICE_PDF_MAX_PAGES) {
    throw new Error(`This PDF has too many pages. Send ${INVOICE_PDF_MAX_PAGES} pages or fewer.`);
  }
}

function assertInvoicePhotoBytes(input: Buffer): void {
  if (input.length > INVOICE_PHOTO_MAX_BYTES) {
    throw new Error('Could not prepare the photo. The upload is too large.');
  }
  const kind = invoicePhotoKind(input);
  if (kind !== 'jpeg' && kind !== 'png' && kind !== 'webp') {
    throw new Error('Could not prepare the photo. The upload is not a JPEG, PNG, or WebP image.');
  }
}

/**
 * One Gemini attempt for an invoice page. A timed-out call leaves
 * `INVOICE_OCR_TOTAL_BUDGET_MS - this` (2s), which cannot start another 40s call.
 * The HTTP retry for a fast 429 stays inside this same abort signal.
 */
export const INVOICE_OCR_ATTEMPT_TIMEOUT_MS = 40_000;

/**
 * Deadline for that one attempt, measured after image prep.
 * Pages in a wave each get this deadline at the same time. The wave's wall clock
 * is the slowest page, plus prep and the response, not the page count times this.
 */
export const INVOICE_OCR_TOTAL_BUDGET_MS = 42_000;

export function boundedAttemptMs(
  now: number,
  options?: { attemptTimeoutMs?: number; deadlineAtMs?: number }
): number | null | 'unlimited' {
  if (options?.attemptTimeoutMs == null && options?.deadlineAtMs == null) {
    return 'unlimited';
  }
  const cap = options.attemptTimeoutMs ?? Number.POSITIVE_INFINITY;
  const remaining = options.deadlineAtMs == null ? cap : options.deadlineAtMs - now;
  if (remaining <= 0) return null;
  return Math.min(cap, remaining);
}

export function createAttemptAbort(ms: number): { signal: AbortSignal; cancel: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return {
    signal: controller.signal,
    cancel: () => clearTimeout(timer),
  };
}

export function geminiFailureDetail(error: unknown): string {
  if (error instanceof Error) {
    if (error.name === 'AbortError' || error.name === 'TimeoutError') return 'timed out';
    return error.message || 'request failed';
  }
  return 'request failed';
}

/**
 * Downscale each page image for one Gemini call.
 * A raw PDF is still checked (magic bytes, encryption, ending marker, page count, size)
 * and is not attached to the model. The browser sends JPEG pages instead.
 */
export async function prepareInvoicePagesForModel(
  pages: Array<{ base64: string; mimeType?: string }>
): Promise<Array<{ data: string; mimeType: 'image/jpeg' }>> {
  if (pages.length === 0) {
    throw new Error('Could not prepare the photo. The upload was empty.');
  }
  if (pages.length > INVOICE_PDF_MAX_PAGES) {
    throw new Error(`This PDF has too many pages. Send ${INVOICE_PDF_MAX_PAGES} pages or fewer.`);
  }
  const prepared = await Promise.all(
    pages.map(async (page) => {
      const one = await downscaleInvoicePhoto(page.base64, page.mimeType || 'image/jpeg');
      if (one.mimeType !== 'image/jpeg') {
        throw new Error('Could not prepare the photo. Send the PDF as page images and try again.');
      }
      return { data: one.data, mimeType: 'image/jpeg' as const };
    })
  );
  return prepared;
}

/** Resize a photo. A raw PDF is checked and returned unchanged for those checks. */
export async function downscaleInvoicePhoto(
  base64: string,
  _mimeType: string
): Promise<{ data: string; mimeType: 'image/jpeg' | 'application/pdf' }> {
  const payload = base64.includes(',') ? (base64.split(',')[1] ?? '') : base64;
  const input = Buffer.from(payload, 'base64');
  if (input.length === 0) {
    throw new Error('Could not prepare the photo. The upload was empty.');
  }
  if (invoicePhotoKind(input) === 'pdf') {
    assertInvoicePdf(input);
    return { data: payload, mimeType: 'application/pdf' };
  }
  assertInvoicePhotoBytes(input);

  try {
    const image = sharp(input, {
      failOn: 'none',
      limitInputPixels: INVOICE_PHOTO_MAX_PIXELS,
      animated: false,
    });
    const meta = await image.metadata();
    if (!invoicePhotoWithinPixelCap(meta.width ?? 0, meta.height ?? 0)) {
      throw new Error('Could not prepare the photo. The image is too large.');
    }
    const width = meta.width ?? 0;
    const height = meta.height ?? 0;
    const orientation = meta.orientation;
    if (
      invoicePhotoKind(input) === 'jpeg' &&
      width <= INVOICE_PHOTO_MAX_EDGE &&
      height <= INVOICE_PHOTO_MAX_EDGE &&
      (orientation === undefined || orientation === 1)
    ) {
      return { data: payload, mimeType: 'image/jpeg' };
    }
    const output = await image
      .rotate()
      .resize({
        width: INVOICE_PHOTO_MAX_EDGE,
        height: INVOICE_PHOTO_MAX_EDGE,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .jpeg({ quality: INVOICE_PHOTO_JPEG_QUALITY, chromaSubsampling: '4:4:4' })
      .toBuffer();
    if (output.length === 0) {
      throw new Error('encoder returned an empty image');
    }
    return { data: output.toString('base64'), mimeType: 'image/jpeg' };
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Could not prepare the photo')) {
      throw error;
    }
    if (error instanceof Error && error.message.startsWith('This PDF')) {
      throw error;
    }
    if (error instanceof Error && /pixel limit/i.test(error.message)) {
      throw new Error('Could not prepare the photo. The image is too large.');
    }
    throw new Error('Could not prepare the photo before sending it to the reader.');
  }
}
