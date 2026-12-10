import DOMPurify from 'isomorphic-dompurify';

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

function bufferStartsWith(buffer: Buffer, bytes: number[]): boolean {
  if (buffer.length < bytes.length) return false;
  return bytes.every((byte, index) => buffer[index] === byte);
}

export function detectRasterImageKind(buffer: Buffer): 'png' | 'jpeg' | null {
  if (bufferStartsWith(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return 'png';
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'jpeg';
  }
  return null;
}

function decodeUriForInspection(value: string): string {
  let decoded = value;
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // keep partial string
  }
  return decoded.replace(/&#x([0-9a-f]+);/gi, (_match, hex: string) =>
    String.fromCharCode(parseInt(hex, 16))
  ).replace(/&#(\d+);/g, (_match, digits: string) => String.fromCharCode(Number(digits)));
}

function isUnsafeUri(value: string): boolean {
  const collapsed = decodeUriForInspection(value).replace(/\s+/g, '').toLowerCase();
  if (collapsed.includes('javascript:')) return true;
  if (collapsed.startsWith('data:')) return true;
  if (/^https?:/i.test(collapsed)) return true;
  if (/^\/\//.test(collapsed)) return true;
  return false;
}

function containsExternalCssUrl(raw: string): boolean {
  return /url\s*\(\s*['"]?(?:https?:|\/\/|data:)/i.test(raw);
}

let svgSanitizerReady = false;

function ensureSvgSanitizerHooks(): void {
  if (svgSanitizerReady) return;
  svgSanitizerReady = true;

  DOMPurify.addHook('uponSanitizeAttribute', (_node, data) => {
    const name = data.attrName.toLowerCase();
    if (name === 'href' || name === 'xlink:href' || name === 'src') {
      if (isUnsafeUri(data.attrValue)) {
        data.keepAttr = false;
      }
    }
    if (name === 'style' && containsExternalCssUrl(data.attrValue)) {
      data.keepAttr = false;
    }
  });

  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    if (node.tagName?.toLowerCase() === 'use') {
      const href =
        node.getAttribute('href') ?? node.getAttribute('xlink:href') ?? '';
      if (href && (href.startsWith('#') ? false : isUnsafeUri(href))) {
        node.parentNode?.removeChild(node);
      }
    }
    if (node.tagName?.toLowerCase() === 'image') {
      const href =
        node.getAttribute('href') ?? node.getAttribute('xlink:href') ?? '';
      if (href && isUnsafeUri(href)) {
        node.parentNode?.removeChild(node);
      }
    }
  });
}

function rawSvgContainsBlockedPayload(raw: string): boolean {
  const lower = decodeUriForInspection(raw).toLowerCase();
  if (/<script[\s>]/i.test(raw)) return true;
  if (/\bon\w+\s*=/.test(lower)) return true;
  if (/javascript\s*:/i.test(lower)) return true;
  if (/<foreignobject/i.test(lower)) return true;
  if (containsExternalCssUrl(raw)) return true;
  if (/<(?:image|use)\b/i.test(raw) && /(?:href|xlink:href)\s*=\s*["'][^#"']/i.test(raw)) {
    return true;
  }
  return false;
}

/** DOMPurify SVG profile; returns null when unsafe constructs remain. */
export function sanitizeSvgMarkup(raw: string): string | null {
  if (rawSvgContainsBlockedPayload(raw)) return null;
  ensureSvgSanitizerHooks();
  const sanitized = DOMPurify.sanitize(raw, {
    USE_PROFILES: { svg: true, svgFilters: true },
    RETURN_DOM: false,
  });
  if (!sanitized || !/<svg[\s>]/i.test(sanitized)) return null;

  const lower = sanitized.toLowerCase();
  if (/<script[\s>]/i.test(sanitized)) return null;
  if (/\bon\w+\s*=/.test(lower)) return null;
  if (/javascript:/i.test(sanitized)) return null;
  if (/data:/i.test(sanitized)) return null;
  if (/<(?:image|use)\b/i.test(sanitized) && /(?:href|xlink:href)\s*=\s*["'][^#"']/i.test(sanitized)) {
    return null;
  }
  if (containsExternalCssUrl(sanitized)) return null;

  return sanitized;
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

  const detected = detectRasterImageKind(buffer);
  if (!detected) {
    return { error: 'Logo file contents do not match PNG or JPG.' };
  }
  if (detected !== extension && extension !== 'jpg' && extension !== 'jpeg') {
    return { error: 'Logo file extension does not match file contents.' };
  }
  if (detected === 'png' && normalizedMime !== 'image/png') {
    return { error: 'Logo MIME type does not match file contents.' };
  }
  if (detected === 'jpeg' && normalizedMime !== 'image/jpeg' && normalizedMime !== 'image/jpg') {
    return { error: 'Logo MIME type does not match file contents.' };
  }

  return {
    ok: {
      buffer,
      contentType: detected === 'png' ? 'image/png' : 'image/jpeg',
      extension: detected === 'png' ? 'png' : 'jpg',
    },
  };
}