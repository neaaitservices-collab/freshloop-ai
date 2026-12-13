import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { JSDOM } from 'jsdom';
import { PRICE_LIST_NEEDS_REVIEW_UNIT } from '@/lib/domains/suppliers/priceListParse';
import {
  buildPriceListPreviewDisplayLines,
  priceListPreviewHasUnresolvedReview,
  priceListUnitFieldDisplay,
  type PriceListLine,
} from '@/components/features/suppliers/SupplierPriceListPanel';

function line(id: string, unit: string, rawName = `Product ${id}`): PriceListLine {
  return {
    id,
    supplierSku: null,
    rawName,
    packDescription: null,
    unitCost: 2,
    unit,
    productId: null,
  };
}

function installDom(): () => void {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/',
  });
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  const previousHtmlElement = globalThis.HTMLElement;
  const previousNode = globalThis.Node;
  const view = dom.window;
  globalThis.window = view as unknown as Window & typeof globalThis;
  globalThis.document = view.document;
  globalThis.HTMLElement = view.HTMLElement;
  globalThis.Node = view.Node;
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  return () => {
    globalThis.window = previousWindow;
    globalThis.document = previousDocument;
    globalThis.HTMLElement = previousHtmlElement;
    globalThis.Node = previousNode;
  };
}

test('buildPriceListPreviewDisplayLines keeps flagged rows after the 40-line cap', () => {
  const reviewId = 'line-41';
  const lines: PriceListLine[] = [];
  for (let index = 0; index < 45; index += 1) {
    lines.push(line(`line-${index}`, 'units', `Row ${index}`));
  }
  lines[41] = line(reviewId, PRICE_LIST_NEEDS_REVIEW_UNIT, 'Late flagged row');
  const reviewLineIds = new Set([reviewId]);
  const display = buildPriceListPreviewDisplayLines(lines, reviewLineIds, new Set());
  assert.ok(display.some((row) => row.id === reviewId), 'flagged row beyond index 40 must appear');
  assert.equal(display[0]?.id, reviewId, 'flagged rows render first');
});

test('priceListPreviewHasUnresolvedReview clears after edit or exclude for late flagged row', () => {
  const reviewId = 'line-41';
  const draft = [line(reviewId, PRICE_LIST_NEEDS_REVIEW_UNIT, 'Late flagged row')];
  const reviewLineIds = new Set([reviewId]);
  assert.equal(priceListPreviewHasUnresolvedReview(true, draft, reviewLineIds, new Set()), true);
  assert.equal(
    priceListPreviewHasUnresolvedReview(true, [{ ...draft[0]!, unit: 'cases' }], reviewLineIds, new Set()),
    false
  );
  assert.equal(priceListPreviewHasUnresolvedReview(true, draft, reviewLineIds, new Set([reviewId])), false);
});

test('priceListUnitFieldDisplay leaves unit empty when needs_review', () => {
  const flagged = priceListUnitFieldDisplay(line('a', PRICE_LIST_NEEDS_REVIEW_UNIT), true);
  assert.equal(flagged.value, '');
  assert.equal(flagged.placeholder, 'Unit required');
  assert.equal(flagged.unitInvalid, true);
  assert.notEqual(flagged.value, 'units');
});

test('flagged unit input renders empty value with Unit required placeholder', async () => {
  const restoreDom = installDom();
  const container = document.getElementById('root');
  assert.ok(container);
  const root = createRoot(container!);
  const unitField = priceListUnitFieldDisplay(line('x', PRICE_LIST_NEEDS_REVIEW_UNIT), true);
  try {
    await act(async () => {
      root.render(
        createElement('input', {
          'data-testid': 'unit',
          value: unitField.value,
          placeholder: unitField.placeholder,
          readOnly: true,
        })
      );
    });
    const input = document.querySelector('[data-testid="unit"]') as HTMLInputElement | null;
    assert.ok(input);
    assert.equal(input.value, '');
    assert.equal(input.getAttribute('placeholder'), 'Unit required');
    assert.notEqual(input.value, 'units');
  } finally {
    await act(async () => {
      root.unmount();
    });
    restoreDom();
  }
});

test('SupplierPriceListPanel does not prefill flagged unit inputs with units', () => {
  const source = readFileSync('components/features/suppliers/SupplierPriceListPanel.tsx', 'utf8');
  assert.doesNotMatch(source, /NEEDS_REVIEW_UNIT \? 'units'/);
  assert.match(source, /value=\{unitField\.value\}/);
  assert.match(source, /placeholder=\{unitField\.placeholder\}/);
});

test('deleteDraft requires confirmation before posting delete', () => {
  const source = readFileSync('components/features/suppliers/SupplierPriceListPanel.tsx', 'utf8');
  assert.match(source, /window\.confirm\('Delete this draft price list\? This cannot be undone\.'\)/);
});