const MAX_LOGO_BYTES = 1_024 * 1_024;
const ALLOWED_MIME = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/svg+xml']);
const ALLOWED_EXT = new Set(['png', 'jpg', 'jpeg', 'svg']);

export type ParsedLogoUpload = {
  buffer: Buffer;
  contentType: string;
  extension: string;
};

export function extensionForLogo(fileName: string, mime: string): string | null {
  const fromName = fileName.split('.').pop()?.toLowerCase() ?? '';
  if (ALLOWED_EXT.has(fromName)) return fromName === 'jpeg' ? 'jpg' : fromName;
  if (mime === 'image/png') return 'png';
  if (mime === 'image/jpeg' || mime === 'image/jpg') return 'jpg';
  if (mime === 'image/svg+xml') return 'svg';
  return null;
}

/** Strip scripts and dangerous SVG constructs; returns null when unsafe. */
export function sanitizeSvgMarkup(raw: string): string | null {
  const lower = raw.toLowerCase();
  if (/<script[\s>]/i.test(raw)) return null;
  if (/\bon\w+\s*=/.test(lower)) return null;
  if (/javascript:/i.test(raw)) return null;
  if (/<foreignobject/i.test(raw)) return null;
  return raw
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/\s+on\w+="[^"]*"/gi, '')
    .replace(/\s+on\w+='[^']*'/gi, '');
}

export function validateLogoUpload(
  fileName: string,
  mime: string,
  buffer: Buffer
): { ok: ParsedLogoUpload } | { error: string } {
  if (buffer.byteLength > MAX_LOGO_BYTES) {
    return { error: 'Logo must be 1 MB or smaller.' };
  }
  const normalizedMime = mime.toLowerCase();
  if (!ALLOWED_MIME.has(normalizedMime)) {
    return { error: 'Logo must be PNG, JPG, or SVG.' };
  }
  const extension = extensionForLogo(fileName, normalizedMime);
  if (!extension) {
    return { error: 'Logo must be PNG, JPG, or SVG.' };
  }

  if (extension === 'svg') {
    const text = buffer.toString('utf8');
    const sanitized = sanitizeSvgMarkup(text);
    if (!sanitized || !/<svg[\s>]/i.test(sanitized)) {
      return { error: 'SVG logo is not safe or is invalid.' };
    }
    return {
      ok: {
        buffer: Buffer.from(sanitized, 'utf8'),
        contentType: 'image/svg+xml',
        extension: 'svg',
      },
    };
  }

  return {
    ok: {
      buffer,
      contentType: extension === 'png' ? 'image/png' : 'image/jpeg',
      extension,
    },
  };
}