import assert from 'node:assert/strict';
import test from 'node:test';
import { InventoryLocation } from '@prisma/client';
import { formatLotShortfallMessage } from '@/lib/domains/inventory/lotShortfallMessage';

test('shortfall names the prep location and stock on the retail floor', () => {
  const message = formatLotShortfallMessage({
    short: 0.1,
    location: InventoryLocation.Kitchen_Prep,
    elsewhere: [
      { location: InventoryLocation.Kitchen_Prep, onHand: 0.9 },
      { location: InventoryLocation.Retail_Floor, onHand: 88 },
      { location: InventoryLocation.Main_Storage, onHand: 0 },
      { location: InventoryLocation.Deli_Grab_N_Go, onHand: 0 },
      { location: InventoryLocation.Waste_Bin, onHand: 5 },
    ],
  });
  assert.equal(message, 'Short 0.1 at Kitchen Prep, 88 on Retail Floor');
  assert.equal(message.includes('Waste'), false);
  assert.equal(message.includes('0.9'), false);
});

test('shortfall with balances at more than one other location lists them', () => {
  const message = formatLotShortfallMessage({
    short: 1,
    location: InventoryLocation.Main_Storage,
    elsewhere: [
      { location: InventoryLocation.Retail_Floor, onHand: 88 },
      { location: InventoryLocation.Kitchen_Prep, onHand: 4 },
      { location: InventoryLocation.Main_Storage, onHand: 0 },
    ],
  });
  assert.equal(message, 'Short 1 at Main Storage, 88 on Retail Floor, 4 at Kitchen Prep');
});

test('shortfall with no stock anywhere does not invent a balance', () => {
  const message = formatLotShortfallMessage({
    short: 0.1,
    location: InventoryLocation.Kitchen_Prep,
    elsewhere: [
      { location: InventoryLocation.Main_Storage, onHand: 0 },
      { location: InventoryLocation.Retail_Floor, onHand: 0 },
      { location: InventoryLocation.Deli_Grab_N_Go, onHand: 0 },
    ],
  });
  assert.equal(message, 'Short 0.1 at Kitchen Prep, no stock at other locations');
  assert.equal(message.includes('Insufficient'), false);
});
