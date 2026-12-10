import assert from 'node:assert/strict';
import test from 'node:test';
import {
  detectRasterImageKind,
  sanitizeSvgMarkup,
  validateLogoUpload,
} from '@/lib/domains/labels/logoValidation';

const MINIMAL_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const MINIMAL_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);

test('validateLogoUpload enforces type and size', () => {
  const png = validateLogoUpload('logo.png', 'image/png', MINIMAL_PNG);
  assert.ok('ok' in png);
  const big = validateLogoUpload('logo.png', 'image/png', Buffer.alloc(1_024 * 1_024 + 1));
  assert.ok('error' in big);
  const gif = validateLogoUpload('logo.gif', 'image/gif', Buffer.from('GIF'));
  assert.ok('error' in gif);
});

test('raster logos require magic bytes (renamed extension is rejected)', () => {
  assert.equal(detectRasterImageKind(MINIMAL_JPEG), 'jpeg');
  const renamed = validateLogoUpload('logo.png', 'image/png', MINIMAL_JPEG);
  assert.ok('error' in renamed);
});

test('unsafe SVG logos are rejected including encoded javascript URIs', () => {
  assert.equal(sanitizeSvgMarkup('<svg><script>alert(1)</script></svg>'), null);
  const safe = sanitizeSvgMarkup(
    '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg>'
  );
  assert.ok(safe);
  const parsed = validateLogoUpload(
    'logo.svg',
    'image/svg+xml',
    Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>', 'utf8')
  );
  assert.ok('ok' in parsed);
  assert.equal(sanitizeSvgMarkup('<svg onload="x()"><rect/></svg>'), null);
  const encodedJs = sanitizeSvgMarkup(
    '<svg xmlns="http://www.w3.org/2000/svg"><a xlink:href="javascript&#58;alert(1)"><rect/></a></svg>'
  );
  assert.equal(encodedJs, null);
  const externalUse = sanitizeSvgMarkup(
    '<svg xmlns="http://www.w3.org/2000/svg"><use href="https://evil.test/x#y"/></svg>'
  );
  assert.equal(externalUse, null);
});