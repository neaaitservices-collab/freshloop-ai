import assert from 'node:assert/strict';
import test from 'node:test';
import { sanitizeSvgMarkup, validateLogoUpload } from '@/lib/domains/labels/logoValidation';

test('validateLogoUpload enforces type and size', () => {
  const png = validateLogoUpload('logo.png', 'image/png', Buffer.from([0x89, 0x50]));
  assert.ok('ok' in png);
  const big = validateLogoUpload('logo.png', 'image/png', Buffer.alloc(1_024 * 1_024 + 1));
  assert.ok('error' in big);
  const gif = validateLogoUpload('logo.gif', 'image/gif', Buffer.from('GIF'));
  assert.ok('error' in gif);
});

test('unsafe SVG logos are rejected or stripped', () => {
  assert.equal(sanitizeSvgMarkup('<svg><script>alert(1)</script></svg>'), null);
  const safe = sanitizeSvgMarkup('<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg>');
  assert.ok(safe);
  const parsed = validateLogoUpload(
    'logo.svg',
    'image/svg+xml',
    Buffer.from('<svg><rect width="1" height="1"/></svg>', 'utf8')
  );
  assert.ok('ok' in parsed);
  const evil = validateLogoUpload(
    'logo.svg',
    'image/svg+xml',
    Buffer.from('<svg onload="x()"><rect/></svg>', 'utf8')
  );
  assert.ok('error' in evil);
});