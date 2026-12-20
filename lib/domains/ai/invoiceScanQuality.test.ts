import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';
import {
  downscaleInvoicePhoto,
  INVOICE_PHOTO_JPEG_QUALITY,
  INVOICE_PHOTO_MAX_EDGE,
} from '@/lib/domains/ai/invoiceScan';

test('server invoice photo targets 2000px edge and quality 85', () => {
  assert.equal(INVOICE_PHOTO_MAX_EDGE, 2000);
  assert.equal(INVOICE_PHOTO_JPEG_QUALITY, 85);
});

test('upright JPEG at or below max edge passes through unchanged', async () => {
  const jpeg1800 = await sharp({
    create: { width: 1800, height: 1200, channels: 3, background: { r: 10, g: 20, b: 30 } },
  })
    .jpeg()
    .toBuffer();
  const pass1800 = await downscaleInvoicePhoto(jpeg1800.toString('base64'), 'image/jpeg');
  assert.equal(pass1800.data, jpeg1800.toString('base64'));

  const jpeg2000 = await sharp({
    create: { width: 2000, height: 2000, channels: 3, background: { r: 5, g: 5, b: 5 } },
  })
    .jpeg()
    .toBuffer();
  const pass2000 = await downscaleInvoicePhoto(jpeg2000.toString('base64'), 'image/jpeg');
  assert.equal(pass2000.data, jpeg2000.toString('base64'));
});

test('oversized JPEG downscales longest edge to 2000', async () => {
  const big = await sharp({
    create: { width: 2400, height: 1800, channels: 3, background: { r: 40, g: 80, b: 120 } },
  })
    .jpeg()
    .toBuffer();
  const prepared = await downscaleInvoicePhoto(big.toString('base64'), 'image/jpeg');
  const meta = await sharp(Buffer.from(prepared.data, 'base64')).metadata();
  assert.equal(Math.max(meta.width ?? 0, meta.height ?? 0), 2000);

  const wide = await sharp({
    create: { width: 2001, height: 1500, channels: 3, background: { r: 1, g: 2, b: 3 } },
  })
    .jpeg()
    .toBuffer();
  const preparedWide = await downscaleInvoicePhoto(wide.toString('base64'), 'image/jpeg');
  const metaWide = await sharp(Buffer.from(preparedWide.data, 'base64')).metadata();
  assert.equal(Math.max(metaWide.width ?? 0, metaWide.height ?? 0), 2000);
});

test('WebP and PNG re-encode once to JPEG with correct geometry', async () => {
  const webp = await sharp({
    create: { width: 1800, height: 1200, channels: 3, background: { r: 200, g: 100, b: 50 } },
  })
    .webp()
    .toBuffer();
  const fromWebp = await downscaleInvoicePhoto(webp.toString('base64'), 'image/webp');
  assert.equal(fromWebp.mimeType, 'image/jpeg');
  const webpMeta = await sharp(Buffer.from(fromWebp.data, 'base64')).metadata();
  assert.equal(webpMeta.width, 1800);
  assert.equal(webpMeta.height, 1200);

  const png = await sharp({
    create: { width: 2400, height: 1600, channels: 3, background: { r: 22, g: 33, b: 44 } },
  })
    .png()
    .toBuffer();
  const fromPng = await downscaleInvoicePhoto(png.toString('base64'), 'image/png');
  const pngMeta = await sharp(Buffer.from(fromPng.data, 'base64')).metadata();
  assert.equal(Math.max(pngMeta.width ?? 0, pngMeta.height ?? 0), 2000);
});

function lcgNoise(width: number, height: number): Buffer {
  const channels = 3;
  const data = Buffer.alloc(width * height * channels);
  let state = 12_345;
  for (let i = 0; i < data.length; i += channels) {
    state = (state * 16_807 + 0) % 2_147_483_647;
    const value = state % 256;
    data[i] = value;
    data[i + 1] = (value * 3) % 256;
    data[i + 2] = (value * 7) % 256;
  }
  return data;
}

test('re-encoded invoice JPEG beats legacy q72 size on noisy art', async () => {
  const width = 1600;
  const height = 1200;
  const raw = lcgNoise(width, height);
  const webp = await sharp(raw, { raw: { width, height, channels: 3 } }).webp().toBuffer();
  const prepared = await downscaleInvoicePhoto(webp.toString('base64'), 'image/webp');
  const legacy = await sharp(raw, { raw: { width, height, channels: 3 } }).jpeg({ quality: 72 }).toBuffer();
  assert.ok(Buffer.from(prepared.data, 'base64').length > legacy.length);
});

test('re-encoded JPEG uses 4:4:4 chroma subsampling', async () => {
  const png = await sharp({
    create: { width: 800, height: 600, channels: 3, background: { r: 90, g: 180, b: 45 } },
  })
    .png()
    .toBuffer();
  const prepared = await downscaleInvoicePhoto(png.toString('base64'), 'image/png');
  const meta = await sharp(Buffer.from(prepared.data, 'base64')).metadata();
  assert.equal(meta.chromaSubsampling, '4:4:4');
});