import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const ledgerPath = path.join(process.cwd(), 'lib/domains/inventory/ledger.ts');
const ledger = fs.readFileSync(ledgerPath, 'utf8');

test('waste sales path stays on per-line realized revenue after conflict merges', () => {
  assert.equal(ledger.includes('salesTimeSql'), false);
  assert.equal(ledger.includes('t."extended_revenue"'), false);
  assert.equal(ledger.includes('recorded?'), false);
  assert.match(ledger, /sumRecognizedGrossSales\(saleLines\)/);
  const wasteFn = ledger.slice(
    ledger.indexOf('export async function calculateRealTimeWastePct'),
    ledger.indexOf('const wasteKpiCache')
  );
  assert.match(wasteFn, /realizedLineRevenue:\s*true/);
  assert.equal(wasteFn.includes('p."retailPrice"'), false);
  assert.match(ledger, /realizedLineRevenue:\s*plan\.recorded\.realizedLineRevenue/);
  assert.match(
    wasteFn,
    /ABS\(t\."Qty_Change"\) \* t\."Unit_Cost_At_Time"/,
    'discard $ in the waste KPI still uses stored unit cost, not shelf price'
  );
});