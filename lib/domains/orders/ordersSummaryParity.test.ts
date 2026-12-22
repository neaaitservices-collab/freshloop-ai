import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { summaryStrip, type OrdersLayoutRow } from '@/lib/domains/orders/ordersLayoutView';

function row(
  id: string,
  supplier: string,
  lineCost: number,
  belowPar: boolean
): OrdersLayoutRow {
  return { id, name: id, supplier, lineCost, belowPar };
}

test('summaryStrip counts below-par attention rows including out-of-stock lows', () => {
  const rows: OrdersLayoutRow[] = [
    row('a', 'North Dock', 40, true),
    row('b', 'North Dock', 12.5, true),
    row('c', 'Valley', 0, true),
    row('d', 'Dairy', 8, false),
    row('e', 'Dairy', 15, true),
    row('f', 'Sent Co', 22, true),
  ];
  const summary = summaryStrip(rows);
  assert.equal(summary.belowPar, 5);
  assert.equal(summary.total, 97.5);
  assert.equal(summary.suppliers, 4);
});

test('BuyList desktop banner uses phoneSummary for below-par and supplier totals', () => {
  const source = readFileSync('components/features/orders/BuyList.tsx', 'utf8');
  assert.match(source, /phoneSummary\.belowPar/);
  assert.match(source, /phoneSummary\.suppliers/);
  assert.doesNotMatch(source, /\$\{stockAlerts\.belowPar\} below par/);
});