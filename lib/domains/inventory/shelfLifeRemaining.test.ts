import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  computeShelfLifeDaysLeft,
  formatShelfLifeDisplay,
} from '@/lib/domains/inventory/shelfLifeRemaining';

describe('shelfLifeRemaining', () => {
  test('FIFO without shelf_life_set_at returns Set shelf life', () => {
    const display = formatShelfLifeDisplay({
      row: {
        rotationMode: 'FRESHNESS_WINDOW',
        shelfLifeDays: 7,
        shelfLifeSetAt: null,
        oldestOpenLotReceivedAt: new Date('2026-03-01T12:00:00Z'),
        earliestOpenLotExpiration: null,
        onHand: 5,
      },
      pullDays: 3,
      now: new Date('2026-03-05T17:00:00Z'),
    });
    assert.equal(display.text, 'Set shelf life');
    assert.equal(display.muted, true);
  });

  test('FIFO countdown uses Toronto day boundaries', () => {
    const display = formatShelfLifeDisplay({
      row: {
        rotationMode: 'FRESHNESS_WINDOW',
        shelfLifeDays: 7,
        shelfLifeSetAt: new Date('2026-03-01T00:00:00Z'),
        oldestOpenLotReceivedAt: new Date('2026-03-01T05:00:00Z'),
        earliestOpenLotExpiration: null,
        onHand: 2,
      },
      pullDays: 3,
      now: new Date('2026-03-05T05:00:00Z'),
    });
    assert.match(display.text, /left \(of 7d\)/);
    const daysLeft = computeShelfLifeDaysLeft(
      {
        rotationMode: 'FRESHNESS_WINDOW',
        shelfLifeDays: 7,
        shelfLifeSetAt: new Date('2026-03-01T00:00:00Z'),
        oldestOpenLotReceivedAt: new Date('2026-03-01T05:00:00Z'),
        earliestOpenLotExpiration: null,
        onHand: 2,
      },
      new Date('2026-03-05T05:00:00Z')
    );
    assert.equal(daysLeft, 3);
  });

  test('pull window boundary flags low styling', () => {
    const display = formatShelfLifeDisplay({
      row: {
        rotationMode: 'EXPIRATION_DATE',
        shelfLifeDays: 7,
        shelfLifeSetAt: new Date(),
        oldestOpenLotReceivedAt: new Date('2026-03-01T00:00:00Z'),
        earliestOpenLotExpiration: new Date('2026-03-08T12:00:00Z'),
        onHand: 4,
      },
      pullDays: 3,
      now: new Date('2026-03-06T12:00:00Z'),
    });
    assert.equal(display.inPullWindow, true);
  });
});