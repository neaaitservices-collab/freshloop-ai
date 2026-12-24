import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const receiveScreen = fs.readFileSync(
  path.join(process.cwd(), 'components/features/receive/ReceiveScreen.tsx'),
  'utf8'
);
const scanSheet = fs.readFileSync(
  path.join(process.cwd(), 'components/features/receive/InvoicePageScanSheet.tsx'),
  'utf8'
);

test('ReceiveScreen shows already-received note when transactionsCreated is zero', () => {
  assert.match(receiveScreen, /Already received — no stock added\./);
  assert.match(receiveScreen, /result\?\.transactionsCreated === 0/);
});

test('InvoicePageScanSheet passes transactionsCreated to onReceived', () => {
  assert.match(scanSheet, /transactionsCreated:\s*\n?\s*typeof json\.transactionsCreated === 'number'/);
  assert.match(scanSheet, /onReceived\?\.\(view\.vendorName,/);
});