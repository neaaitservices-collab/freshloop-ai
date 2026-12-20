import assert from 'node:assert/strict';
import test from 'node:test';
import { INVOICE_PHOTO_MAX_EDGE } from '@/lib/domains/ai/invoiceScan';
import {
  limitInvoiceOcrUpload,
  OCR_IMAGE_JPEG_QUALITY,
  OCR_IMAGE_MAX_EDGE,
  OCR_PDF_JPEG_QUALITY,
  OCR_UPLOAD_BODY_MAX_BYTES,
  OCR_UPLOAD_TIGHTEN_EDGE,
  OCR_UPLOAD_TIGHTEN_QUALITY,
  ocrPayloadFitsUpload,
} from '@/lib/utils/prepareImageForOcr';

test('client and server OCR quality constants align', () => {
  assert.equal(OCR_IMAGE_MAX_EDGE, 2000);
  assert.equal(OCR_IMAGE_MAX_EDGE, INVOICE_PHOTO_MAX_EDGE);
  assert.equal(OCR_IMAGE_JPEG_QUALITY, 0.85);
  assert.equal(OCR_PDF_JPEG_QUALITY, 0.85);
  assert.equal(OCR_UPLOAD_TIGHTEN_EDGE, 1200);
  assert.equal(OCR_UPLOAD_TIGHTEN_QUALITY, 0.7);
  assert.equal(OCR_UPLOAD_BODY_MAX_BYTES, 4 * 1024 * 1024);
});

test('limitInvoiceOcrUpload leaves three sub-cap pages unchanged', async () => {
  const payload = 'A'.repeat(600_000);
  const pages = [
    { dataUrl: `data:image/jpeg;base64,${payload}`, mimeType: 'image/jpeg' },
    { dataUrl: `data:image/jpeg;base64,${payload}`, mimeType: 'image/jpeg' },
    { dataUrl: `data:image/jpeg;base64,${payload}`, mimeType: 'image/jpeg' },
  ];
  const limited = await limitInvoiceOcrUpload(pages);
  assert.deepEqual(limited, pages);
});

test('ocrPayloadFitsUpload rules are unchanged', () => {
  assert.equal(ocrPayloadFitsUpload('image/jpeg', 'abc'), true);
  assert.equal(ocrPayloadFitsUpload('image/webp', 'abc'), true);
  assert.equal(ocrPayloadFitsUpload('image/jpeg', 'x'.repeat(1_800_001)), false);
  assert.equal(ocrPayloadFitsUpload('application/pdf', 'JVBERi0'), false);
  assert.equal(ocrPayloadFitsUpload('image/heic', 'abc'), false);
});