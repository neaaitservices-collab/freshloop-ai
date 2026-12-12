import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  areAllGroupsOpen,
  collapseAll,
  expandAll,
  initialGroupState,
  isGroupOpen,
  partitionDepartmentsByActive,
  sectionForHash,
  summarizeGroup,
  toggleGroup,
} from '@/lib/domains/ui/collapsibleGroups';

test('initialGroupState default collapsed leaves every group closed', () => {
  const state = initialGroupState(['produce', 'dairy', 'bakery'], false);
  assert.equal(isGroupOpen(state, 'produce', { autoExpand: false }), false);
  assert.equal(isGroupOpen(state, 'dairy', { autoExpand: false }), false);
  assert.equal(isGroupOpen(state, 'bakery', { autoExpand: false }), false);
  assert.equal(areAllGroupsOpen(state), false);
});

test('initialGroupState defaultOpen true opens all groups', () => {
  const state = initialGroupState(['produce', 'dairy'], true);
  assert.equal(isGroupOpen(state, 'produce', { autoExpand: false }), true);
  assert.equal(isGroupOpen(state, 'dairy', { autoExpand: false }), true);
  assert.equal(areAllGroupsOpen(state), true);
});

test('toggleGroup opens and closes a single group without changing others', () => {
  let state = initialGroupState(['a', 'b', 'c'], false);
  state = toggleGroup(state, 'b');
  assert.equal(isGroupOpen(state, 'a', { autoExpand: false }), false);
  assert.equal(isGroupOpen(state, 'b', { autoExpand: false }), true);
  assert.equal(isGroupOpen(state, 'c', { autoExpand: false }), false);

  state = toggleGroup(state, 'a');
  assert.equal(isGroupOpen(state, 'a', { autoExpand: false }), true);
  assert.equal(isGroupOpen(state, 'b', { autoExpand: false }), true);
  assert.equal(isGroupOpen(state, 'c', { autoExpand: false }), false);

  state = toggleGroup(state, 'b');
  assert.equal(isGroupOpen(state, 'a', { autoExpand: false }), true);
  assert.equal(isGroupOpen(state, 'b', { autoExpand: false }), false);
  assert.equal(isGroupOpen(state, 'c', { autoExpand: false }), false);
});

test('expandAll opens every group and collapseAll closes every group', () => {
  let state = initialGroupState(['a', 'b'], false);
  state = toggleGroup(state, 'a');
  state = expandAll(state);
  assert.equal(isGroupOpen(state, 'a', { autoExpand: false }), true);
  assert.equal(isGroupOpen(state, 'b', { autoExpand: false }), true);
  assert.equal(areAllGroupsOpen(state), true);

  state = collapseAll(state);
  assert.equal(isGroupOpen(state, 'a', { autoExpand: false }), false);
  assert.equal(isGroupOpen(state, 'b', { autoExpand: false }), false);
  assert.equal(areAllGroupsOpen(state), false);
});

test('toggleGroup from expandAll closes only the clicked group', () => {
  let state = initialGroupState(['a', 'b', 'c'], true);
  state = toggleGroup(state, 'b');
  assert.equal(isGroupOpen(state, 'a', { autoExpand: false }), true);
  assert.equal(isGroupOpen(state, 'b', { autoExpand: false }), false);
  assert.equal(isGroupOpen(state, 'c', { autoExpand: false }), true);
});

test('autoExpand opens every group even when the state is collapsed', () => {
  const collapsed = initialGroupState(['a', 'b'], false);
  assert.equal(isGroupOpen(collapsed, 'a', { autoExpand: true }), true);
  assert.equal(isGroupOpen(collapsed, 'b', { autoExpand: true }), true);
  assert.equal(isGroupOpen(collapsed, 'a', { autoExpand: false }), false);

  const mixed = toggleGroup(collapsed, 'a');
  assert.equal(isGroupOpen(mixed, 'a', { autoExpand: false }), true);
  assert.equal(isGroupOpen(mixed, 'b', { autoExpand: false }), false);
  assert.equal(isGroupOpen(mixed, 'b', { autoExpand: true }), true);
});

test('partitionDepartmentsByActive splits rows and keeps original order', () => {
  const rows = [
    { id: '1', active: true, name: 'Produce' },
    { id: '2', active: false, name: 'Old dairy' },
    { id: '3', active: true, name: 'Bakery' },
    { id: '4', active: false, name: 'Closed pantry' },
    { id: '5', active: true, name: 'Grocery' },
  ];
  const { active, inactive } = partitionDepartmentsByActive(rows);
  assert.deepEqual(
    active.map((row) => row.id),
    ['1', '3', '5']
  );
  assert.deepEqual(
    inactive.map((row) => row.id),
    ['2', '4']
  );

  const noneInactive = partitionDepartmentsByActive([
    { id: 'a', active: true },
    { id: 'b', active: true },
  ]);
  assert.deepEqual(
    noneInactive.active.map((row) => row.id),
    ['a', 'b']
  );
  assert.deepEqual(noneInactive.inactive, []);
});

test('summarizeGroup counts rows and low stock only when low and onHand > 0', () => {
  const summary = summarizeGroup([
    { low: true, onHand: 4 },
    { low: true, onHand: 0 },
    { low: false, onHand: 8 },
    { low: true, onHand: 0.5 },
    { onHand: 2 },
  ]);
  assert.equal(summary.count, 5);
  assert.equal(summary.lowCount, 2);

  const empty = summarizeGroup([]);
  assert.deepEqual(empty, { count: 0, lowCount: 0 });
});

test('sectionForHash maps settings hashes to collapsible section ids', () => {
  assert.equal(sectionForHash('#labels'), 'labels');
  assert.equal(sectionForHash('pos'), 'pos');
  assert.equal(sectionForHash('#orders'), 'orders');
  assert.equal(sectionForHash('#staff'), 'staff');
  assert.equal(sectionForHash('#profile'), 'profile');
  assert.equal(sectionForHash('#store-settings'), 'store-settings');
  assert.equal(sectionForHash('#waste-pulls'), 'store-settings');
  assert.equal(sectionForHash('#kitchen-scrap'), 'store-settings');
  assert.equal(sectionForHash('#unknown'), null);
  assert.equal(sectionForHash(''), null);
  assert.equal(sectionForHash('#'), null);
});

test('DepartmentAdminTable renders mobile cards with md:hidden and keeps the table off mobile', () => {
  const source = readFileSync('components/features/admin/DepartmentAdminTable.tsx', 'utf8');
  assert.match(source, /md:hidden/);
  assert.match(source, /hidden md:block/);
  const mobileBlock = source.slice(source.indexOf('md:hidden'), source.indexOf('hidden md:block'));
  assert.equal(mobileBlock.includes('min-w-[720px]'), false);
});

test('SlateInventory no longer routes to /operations', () => {
  const source = readFileSync('components/features/inventory/SlateInventory.tsx', 'utf8');
  assert.equal(source.includes('/operations'), false);
  assert.equal(source.includes('Ledger'), false);
});
