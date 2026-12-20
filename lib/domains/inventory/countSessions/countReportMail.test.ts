import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildCountReportCompose,
  COUNT_REPORT_TRUNCATED_NOTE,
} from '@/lib/domains/inventory/countSessions/countReportMail';
import { GMAIL_COMPOSE_URL_LIMIT, MAILTO_URL_LIMIT } from '@/components/features/orders/supplierMail';

const header = ['Store', 'Physical Count Report', ''];

test('buildCountReportCompose rejects invalid recipients', () => {
  assert.deepEqual(buildCountReportCompose({ to: '', subject: 'S', headerLines: header, lineEntries: [] }), {
    ok: false,
    error: 'Enter one valid email address.',
  });
  assert.equal(
    buildCountReportCompose({ to: 'a@b.com, c@d.com', subject: 'S', headerLines: header, lineEntries: [] }).ok,
    false
  );
  assert.equal(
    buildCountReportCompose({ to: 'Name <a@b.com>', subject: 'S', headerLines: header, lineEntries: [] }).ok,
    false
  );
});

test('short report keeps every line', () => {
  const lines = ['line-a', 'line-b'];
  const result = buildCountReportCompose({
    to: 'buyer@store.test',
    subject: 'Physical Count Report',
    headerLines: header,
    lineEntries: lines,
  });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.truncated, false);
  assert.equal(result.includedLines, 2);
  assert.ok(result.mailtoUrl.length <= MAILTO_URL_LIMIT);
  assert.ok(result.gmailUrl.length <= GMAIL_COMPOSE_URL_LIMIT);
  const mailto = decodeURIComponent(result.mailtoUrl);
  assert.match(mailto, /Physical Count Report/);
  assert.match(mailto, /line-a/);
});

test('long report stays under limits with truncation note', () => {
  const longLines = Array.from({ length: 200 }, (_, index) => `ITEM ${index} `.repeat(20).trim());
  const result = buildCountReportCompose({
    to: 'buyer@store.test',
    subject: 'Physical Count Report - Produce - 2026-01-01',
    headerLines: header,
    lineEntries: longLines,
  });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.includedLines <= 25, true);
  assert.ok(result.mailtoUrl.length <= MAILTO_URL_LIMIT);
  assert.ok(result.gmailUrl.length <= GMAIL_COMPOSE_URL_LIMIT);
  assert.equal(result.truncated, true);
  const dropped = longLines.length - result.includedLines;
  const mailto = decodeURIComponent(result.mailtoUrl);
  assert.match(mailto, new RegExp(`\\(\\+${dropped} more lines`));
  assert.match(mailto, /printed report\)/);
});

test('25-line cap', () => {
  const lines = Array.from({ length: 40 }, (_, index) => `short-${index}`);
  const result = buildCountReportCompose({
    to: 'buyer@store.test',
    subject: 'Count',
    headerLines: header,
    lineEntries: lines,
  });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.ok(result.includedLines <= 25);
});