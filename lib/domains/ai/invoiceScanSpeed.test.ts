import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';
import {
  downscaleInvoicePhoto,
  INVOICE_PHOTO_MAX_EDGE,
  prepareInvoicePagesForModel,
} from '@/lib/domains/ai/invoiceScan';
import { OCR_IMAGE_MAX_EDGE } from '@/lib/utils/prepareImageForOcr';

test('invoice OCR max edge is 1500 on client and server', () => {
  assert.equal(OCR_IMAGE_MAX_EDGE, 1500);
  assert.equal(INVOICE_PHOTO_MAX_EDGE, 1500);
});

test('small upright JPEGs skip re-encode; rotated or oversized images are normalized', async () => {
  const small = await sharp({
    create: { width: 1200, height: 900, channels: 3, background: { r: 10, g: 20, b: 30 } },
  })
    .jpeg()
    .toBuffer();
  const smallPayload = small.toString('base64');
  const passthrough = await downscaleInvoicePhoto(smallPayload, 'image/jpeg');
  assert.equal(passthrough.mimeType, 'image/jpeg');
  assert.equal(passthrough.data, smallPayload);

  const oriented = await sharp(small).withMetadata({ orientation: 6 }).jpeg().toBuffer();
  const orientedOut = await downscaleInvoicePhoto(oriented.toString('base64'), 'image/jpeg');
  assert.equal(orientedOut.mimeType, 'image/jpeg');
  assert.notEqual(orientedOut.data, oriented.toString('base64'));

  const png = await sharp({
    create: { width: 400, height: 400, channels: 3, background: { r: 1, g: 2, b: 3 } },
  })
    .png()
    .toBuffer();
  const pngOut = await downscaleInvoicePhoto(png.toString('base64'), 'image/png');
  assert.equal(pngOut.mimeType, 'image/jpeg');

  const webp = await sharp({
    create: { width: 400, height: 400, channels: 3, background: { r: 4, g: 5, b: 6 } },
  })
    .webp()
    .toBuffer();
  const webpOut = await downscaleInvoicePhoto(webp.toString('base64'), 'image/webp');
  assert.equal(webpOut.mimeType, 'image/jpeg');

  const big = await sharp({
    create: { width: 2200, height: 1800, channels: 3, background: { r: 90, g: 80, b: 70 } },
  })
    .jpeg()
    .toBuffer();
  const bigOut = await downscaleInvoicePhoto(big.toString('base64'), 'image/jpeg');
  const bigMeta = await sharp(Buffer.from(bigOut.data, 'base64')).metadata();
  assert.equal(Math.max(bigMeta.width ?? 0, bigMeta.height ?? 0), INVOICE_PHOTO_MAX_EDGE);
});

test('prepareInvoicePagesForModel keeps page order when pages finish at different speeds', async () => {
  const makePage = async (size: number, color: { r: number; g: number; b: number }) => {
    const buf = await sharp({
      create: { width: size, height: size, channels: 3, background: color },
    })
      .jpeg()
      .toBuffer();
    return buf.toString('base64');
  };
  const [first, second, third] = await Promise.all([
    makePage(80, { r: 255, g: 0, b: 0 }),
    makePage(2000, { r: 0, g: 255, b: 0 }),
    makePage(80, { r: 0, g: 0, b: 255 }),
  ]);
  const prepared = await prepareInvoicePagesForModel([
    { base64: first, mimeType: 'image/jpeg' },
    { base64: second, mimeType: 'image/jpeg' },
    { base64: third, mimeType: 'image/jpeg' },
  ]);
  assert.equal(prepared.length, 3);
  const hashes = await Promise.all(
    prepared.map(async (page) => {
      const stats = await sharp(Buffer.from(page.data, 'base64')).stats();
      return stats.channels.map((channel) => channel.mean).join(',');
    })
  );
  const firstStats = await sharp(Buffer.from(first, 'base64')).stats();
  const thirdStats = await sharp(Buffer.from(third, 'base64')).stats();
  assert.equal(hashes[0], firstStats.channels.map((channel) => channel.mean).join(','));
  assert.equal(hashes[2], thirdStats.channels.map((channel) => channel.mean).join(','));
  const secondMeta = await sharp(Buffer.from(prepared[1].data, 'base64')).metadata();
  assert.equal(Math.max(secondMeta.width ?? 0, secondMeta.height ?? 0), INVOICE_PHOTO_MAX_EDGE);
});