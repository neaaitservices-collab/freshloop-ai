import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const SOURCE_PATH = 'components/features/receive/InvoicePageScanSheet.tsx';

function loadSource(): string {
  return readFileSync(SOURCE_PATH, 'utf8');
}

function footerBlock(source: string): string {
  const start = source.indexOf('<footer className="border-t border-slate-800');
  assert.ok(start >= 0, 'footer element missing');
  const end = source.indexOf('</footer>', start);
  assert.ok(end > start, 'footer closing tag missing');
  return source.slice(start, end);
}

test('aboveListAlerts renders in scrollable review body before footer', () => {
  const source = loadSource();
  const footerStart = source.indexOf('<footer className="border-t border-slate-800');
  const reviewBodyStart = source.indexOf("{step === 'review' && view ? (");
  assert.ok(reviewBodyStart >= 0 && reviewBodyStart < footerStart);
  const reviewBody = source.slice(reviewBodyStart, footerStart);
  assert.match(reviewBody, /aboveListAlerts\.length > 0/);
  assert.match(reviewBody, /aboveListAlerts\.map/);
  assert.match(reviewBody, /Above price list/);
  const footer = footerBlock(source);
  assert.doesNotMatch(footer, /aboveListAlerts\.map/);
});

test('priceBlocked and unresolvedCatalog warnings sit above footer button row', () => {
  const source = loadSource();
  const footer = footerBlock(source);
  const flexRow = footer.indexOf('<div className="flex gap-2">');
  assert.ok(flexRow >= 0);
  const beforeButtons = footer.slice(0, flexRow);
  assert.match(beforeButtons, /priceBlocked/);
  assert.match(beforeButtons, /unresolvedCatalog/);
});

test('review step footer button row contains only Discard scan and Confirm invoice', () => {
  const source = loadSource();
  const footer = footerBlock(source);
  const flexRow = footer.indexOf('<div className="flex gap-2">');
  const flexSection = footer.slice(flexRow);
  const reviewBranch = flexSection.match(/\{step === 'review' \? \(\s*<>[\s\S]*?<\/>\s*\) : null\}/);
  assert.ok(reviewBranch?.[0], 'review branch inside flex gap-2 missing');
  const branch = reviewBranch[0];
  assert.doesNotMatch(branch, /aboveListAlerts/);
  assert.doesNotMatch(branch, /Above price list/);
  assert.doesNotMatch(branch, /Enter a unit price on each Check line\. A manager/);
  assert.doesNotMatch(branch, /Some lines are not matched to the catalog/);
  assert.match(branch, /Discard scan/);
  assert.match(branch, /Confirm invoice/);
  const buttonCount = (branch.match(/<Button/g) ?? []).length;
  assert.equal(buttonCount, 2);
});