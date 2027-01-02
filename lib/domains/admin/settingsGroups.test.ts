import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  SETTINGS_GROUP_HEADING_CLASS,
  settingsGroupIsVisible,
  visibleSettingsCardOrder,
  visibleSettingsGroups,
} from '@/lib/domains/admin/settingsGroups';

const MAIN_ADMIN_LABELS_OFF = [
  'storeSettings',
  'ordering',
  'square',
  'unitCatalog',
  'staff',
  'profile',
] as const;

const MAIN_MANAGER_LABELS_OFF = [
  'storeSettings',
  'ordering',
  'unitCatalog',
  'staff',
  'profile',
] as const;

test('ADMIN with label printing off keeps the main card order and all four groups', () => {
  const groups = visibleSettingsGroups({ role: 'ADMIN', labelPrintingEnabled: false });
  assert.deepEqual(
    groups.map((group) => group.id),
    ['STORE', 'CONNECTIONS', 'PRODUCTS', 'PEOPLE']
  );
  assert.deepEqual(visibleSettingsCardOrder({ role: 'ADMIN', labelPrintingEnabled: false }), [
    ...MAIN_ADMIN_LABELS_OFF,
  ]);
  assert.deepEqual(groups.find((group) => group.id === 'STORE')?.cards, ['storeSettings', 'ordering']);
  assert.deepEqual(groups.find((group) => group.id === 'CONNECTIONS')?.cards, ['square']);
  assert.deepEqual(groups.find((group) => group.id === 'PRODUCTS')?.cards, ['unitCatalog']);
  assert.deepEqual(groups.find((group) => group.id === 'PEOPLE')?.cards, ['staff', 'profile']);
});

test('ADMIN with label printing on puts Labels in PRODUCTS after Unit catalog', () => {
  const groups = visibleSettingsGroups({ role: 'ADMIN', labelPrintingEnabled: true });
  assert.deepEqual(
    groups.map((group) => group.id),
    ['STORE', 'CONNECTIONS', 'PRODUCTS', 'PEOPLE']
  );
  assert.deepEqual(groups.find((group) => group.id === 'PRODUCTS')?.cards, ['unitCatalog', 'labels']);
  assert.deepEqual(visibleSettingsCardOrder({ role: 'ADMIN', labelPrintingEnabled: true }), [
    'storeSettings',
    'ordering',
    'square',
    'unitCatalog',
    'labels',
    'staff',
    'profile',
  ]);
});

test('STORE_MANAGER sees no CONNECTIONS group and no Square or Labels cards', () => {
  const groups = visibleSettingsGroups({ role: 'STORE_MANAGER', labelPrintingEnabled: true });
  assert.equal(settingsGroupIsVisible(groups, 'CONNECTIONS'), false);
  assert.deepEqual(
    groups.map((group) => group.id),
    ['STORE', 'PRODUCTS', 'PEOPLE']
  );
  assert.deepEqual(visibleSettingsCardOrder({ role: 'STORE_MANAGER', labelPrintingEnabled: false }), [
    ...MAIN_MANAGER_LABELS_OFF,
  ]);
  assert.equal(
    visibleSettingsCardOrder({ role: 'STORE_MANAGER', labelPrintingEnabled: true }).includes('square'),
    false
  );
  assert.equal(
    visibleSettingsCardOrder({ role: 'STORE_MANAGER', labelPrintingEnabled: true }).includes('labels'),
    false
  );
});

test('empty groups do not render', () => {
  const managerGroups = visibleSettingsGroups({
    role: 'STORE_MANAGER',
    labelPrintingEnabled: false,
  });
  assert.equal(
    managerGroups.some((group) => group.cards.length === 0),
    false
  );
  assert.equal(
    managerGroups.some((group) => group.id === 'CONNECTIONS'),
    false
  );

  const floorGroups = visibleSettingsGroups({ role: 'FLOOR_STAFF', labelPrintingEnabled: false });
  assert.equal(settingsGroupIsVisible(floorGroups, 'CONNECTIONS'), false);
  assert.deepEqual(floorGroups.find((group) => group.id === 'STORE')?.cards, ['storeSettings']);
});

test('group heading class reuses the AccountPage legend label style', () => {
  const account = readFileSync('components/features/admin/AccountPage.tsx', 'utf8');
  assert.match(account, /px-1 text-xs font-black uppercase tracking-wider text-slate-500/);
  assert.equal(
    SETTINGS_GROUP_HEADING_CLASS,
    'px-1 text-xs font-black uppercase tracking-wider text-slate-500'
  );

  const heading = readFileSync('components/features/admin/SettingsGroupHeading.tsx', 'utf8');
  assert.match(heading, /SETTINGS_GROUP_HEADING_CLASS/);
  assert.equal(heading.includes('useEffect'), false);
});

test('settings page wraps cards in the four groups and Square copy mentions bundles', () => {
  const page = readFileSync('app/admin/settings/page.tsx', 'utf8');
  const pos = readFileSync('components/features/admin/PosConnectionEntryCard.tsx', 'utf8');

  assert.match(page, /visibleSettingsGroups/);
  assert.match(page, /SettingsGroupHeading/);
  assert.match(page, /label="STORE"/);
  assert.match(page, /label="CONNECTIONS"/);
  assert.match(page, /label="PRODUCTS"/);
  assert.match(page, /label="PEOPLE"/);

  const storeAt = page.indexOf('label="STORE"');
  const connectionsAt = page.indexOf('label="CONNECTIONS"');
  const productsAt = page.indexOf('label="PRODUCTS"');
  const peopleAt = page.indexOf('label="PEOPLE"');
  assert.ok(storeAt < connectionsAt && connectionsAt < productsAt && productsAt < peopleAt);

  const orderingAt = page.indexOf('sectionId="ordering"');
  const squareAt = page.indexOf('sectionId="pos"', connectionsAt);
  const unitsAt = page.indexOf('title="Unit catalog"');
  const labelsAt = page.indexOf('title="Labels"');
  const staffAt = page.indexOf('id="staff"');
  const profileAt = page.indexOf('id="profile"');
  assert.ok(orderingAt < squareAt);
  assert.ok(squareAt < unitsAt);
  assert.ok(unitsAt < labelsAt);
  assert.ok(labelsAt < staffAt);
  assert.ok(staffAt < profileAt);

  assert.match(page, /Square sync for daily sales \(Toronto, CAD\) and bundles\./);
  assert.equal(page.includes('Square sync for daily sales (Toronto, CAD).'), false);
  assert.match(pos, /Square sync for daily sales \(Toronto, CAD\) and bundles\./);
  assert.equal(pos.includes('Square sync for daily sales (Toronto, CAD).'), false);
});
