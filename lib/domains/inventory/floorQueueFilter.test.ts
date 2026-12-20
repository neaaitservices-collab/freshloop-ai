import assert from 'node:assert/strict';
import test from 'node:test';
import { filterFloorQueueRows, type FloorQueueMode } from '@/lib/domains/inventory/floorQueueFilter';
import { effectivePullDays } from '@/lib/domains/inventory/pullSensitivity';
import type { StockLevel } from '@/lib/domains/inventory/stock';

type QueueRow = Pick<StockLevel, 'daysRemaining' | 'pullSensitivityDays'> & { id: string };

function row(
  id: string,
  daysRemaining: number,
  pullSensitivityDays: number | null = null
): QueueRow {
  return { id, daysRemaining, pullSensitivityDays };
}

function rowNullableDays(
  id: string,
  daysRemaining: null,
  pullSensitivityDays: number | null = null
): QueueRow {
  return { id, daysRemaining: daysRemaining as unknown as number, pullSensitivityDays };
}

function asQueueRows(rows: QueueRow[]): Pick<StockLevel, 'daysRemaining' | 'pullSensitivityDays'>[] {
  return rows;
}

function priorityIds(rows: QueueRow[], storeDays: 2 | 3 | 4): Set<string> {
  return new Set(
    (filterFloorQueueRows(asQueueRows(rows), storeDays, 'priority') as QueueRow[]).map((r) => r.id)
  );
}

test('priority returns only rows inside the effective pull window', () => {
  const storeDays = 3 as const;
  const rows = [
    row('in-window', 3, null),
    row('above-store', 4, null),
    row('override-in', 2, 2),
    row('override-out', 3, 2),
    row('wider-in', 4, 4),
    rowNullableDays('null-days', null, null),
  ];

  const priority = filterFloorQueueRows(asQueueRows(rows), storeDays, 'priority') as QueueRow[];
  assert.deepEqual(
    priority.map((r) => r.id).sort(),
    ['in-window', 'override-in', 'wider-in'].sort()
  );

  for (const r of priority) {
    const labeled = effectivePullDays(r.pullSensitivityDays, storeDays);
    assert.ok(
      r.daysRemaining != null && r.daysRemaining <= labeled,
      `${r.id} should be in window`
    );
  }
});

test('nonPriority is the complement and partitions with priority', () => {
  const storeDays = 4 as const;
  const rows = [
    row('a', 4, null),
    row('b', 5, null),
    row('c', 2, 2),
    rowNullableDays('d', null, null),
    row('e', 0, null),
  ];

  const priority = filterFloorQueueRows(asQueueRows(rows), storeDays, 'priority') as QueueRow[];
  const nonPriority = filterFloorQueueRows(
    asQueueRows(rows),
    storeDays,
    'nonPriority'
  ) as QueueRow[];

  assert.equal(priority.length + nonPriority.length, rows.length);

  const pSet = new Set(priority.map((r) => r.id));
  for (const r of nonPriority) {
    assert.equal(pSet.has(r.id), false, `overlap on ${r.id}`);
  }

  assert.ok(nonPriority.some((r) => r.id === 'd'), 'null daysRemaining stays non-priority');
});

test('all returns every row unchanged', () => {
  const rows = [row('x', 1), row('y', 99), rowNullableDays('z', null)];
  const all = filterFloorQueueRows(asQueueRows(rows), 3, 'all') as QueueRow[];
  assert.equal(all.length, rows.length);
  assert.notEqual(all, rows);
  assert.deepEqual(all, rows);
});

test('partition holds for every mode and store window', () => {
  const storeDays = 3 as const;
  const rows = [
    row('1', 1, null),
    row('2', 3, null),
    row('3', 4, null),
    rowNullableDays('4', null, 2),
    row('5', 2, 4),
  ];

  const modes: FloorQueueMode[] = ['priority', 'nonPriority', 'all'];
  for (const mode of modes) {
    const result = filterFloorQueueRows(asQueueRows(rows), storeDays, mode);
    if (mode === 'all') {
      assert.equal(result.length, rows.length);
    }
  }

  const priority = filterFloorQueueRows(asQueueRows(rows), storeDays, 'priority') as QueueRow[];
  const nonPriority = filterFloorQueueRows(
    asQueueRows(rows),
    storeDays,
    'nonPriority'
  ) as QueueRow[];
  assert.equal(priority.length + nonPriority.length, rows.length);
  assert.equal(priorityIds(rows, storeDays).size, priority.length);
});