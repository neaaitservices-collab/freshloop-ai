import assert from 'node:assert/strict';
import test from 'node:test';
import { computePhysicalCountOverride } from '@/lib/domains/inventory/stockOverrideDelta';
import { signedCaseDeltaFromSellableQty } from '@/lib/domains/inventory/stock';

test('override from 48 units to 1 case at 12 per case yields -36 unit shrink', () => {
  const { targetUnits, currentCases } = computePhysicalCountOverride({
    countedCases: 1,
    currentShelfUnits: 48,
    sellablePerCase: 12,
  });
  assert.equal(targetUnits, 12);
  assert.equal(currentCases, 4);
  assert.equal(Number((targetUnits - 48).toFixed(4)), -36);
  const { qtyCases } = signedCaseDeltaFromSellableQty(-36, {
    receivePackSize: 12,
    splitFactor: 1,
    casePackSize: 12,
  });
  assert.equal(qtyCases, -3);
});

test('override from 0 to 2.83 cases at 12 per case adds fractional units and cases', () => {
  const { targetUnits, currentCases } = computePhysicalCountOverride({
    countedCases: 2.83,
    currentShelfUnits: 0,
    sellablePerCase: 12,
  });
  assert.equal(targetUnits, 33.96);
  assert.equal(currentCases, 0);
  assert.equal(Number((targetUnits - 0).toFixed(4)), 33.96);
  const { qtyCases } = signedCaseDeltaFromSellableQty(33.96, {
    receivePackSize: 12,
    splitFactor: 1,
    casePackSize: 12,
  });
  assert.equal(qtyCases, 2.83);
});

test('shrink ledger row keeps qty_cases times sellable equal to Qty_Change', () => {
  for (const qtyChange of [-11, -36, -0.5]) {
    const { qtyCases, snapshot } = signedCaseDeltaFromSellableQty(qtyChange, {
      receivePackSize: 12,
      splitFactor: 1,
      casePackSize: 12,
    });
    assert.equal(
      Number((qtyCases * snapshot.snapshotSellablePerCase).toFixed(4)),
      qtyChange
    );
  }
});
