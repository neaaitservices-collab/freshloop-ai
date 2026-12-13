import assert from 'node:assert/strict';
import test from 'node:test';
import nextConfig from '../../../next.config';
import { extractTextFromPriceListPdf } from '@/lib/domains/suppliers/priceListPdf';

const PRICE_LIST_PDF_ROUTE = '/api/admin/suppliers/*/price-lists/route';
const PDF_WORKER_TRACE = './node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs';

function buildTextPdf(message: string): Buffer {
  const stream = `BT /F1 12 Tf 72 720 Td (${message}) Tj ET`;
  const objects = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n',
    '2 0 obj << /Type /Pages /Count 1 /Kids [3 0 R] >> endobj\n',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj\n',
    `4 0 obj << /Length ${stream.length} >> stream\n${stream}\nendstream endobj\n`,
    '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n',
  ];
  let body = '%PDF-1.4\n';
  const offsets = [0];
  for (const object of objects) {
    offsets.push(Buffer.byteLength(body));
    body += object;
  }
  const xrefStart = Buffer.byteLength(body);
  const size = objects.length + 1;
  let xref = `xref\n0 ${size}\n0000000000 65535 f \n`;
  for (let index = 1; index < size; index += 1) {
    xref += `${String(offsets[index]).padStart(10, '0')} 00000 n \n`;
  }
  xref += `trailer << /Size ${size} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return Buffer.from(body + xref);
}

test('next config externalizes pdfjs-dist and traces the legacy worker for price-list uploads', () => {
  assert.ok(nextConfig.serverExternalPackages?.includes('pdfjs-dist'));
  const traced = nextConfig.outputFileTracingIncludes?.[PRICE_LIST_PDF_ROUTE];
  assert.ok(traced?.includes(PDF_WORKER_TRACE));
});

test('extractTextFromPriceListPdf reads a minimal PDF without a worker error', async () => {
  const buffer = buildTextPdf('Romaine 4.50 lb');
  const extracted = await extractTextFromPriceListPdf(buffer);
  assert.equal(extracted.pageCount, 1);
  assert.match(extracted.text, /Romaine 4\.50 lb/);
});
