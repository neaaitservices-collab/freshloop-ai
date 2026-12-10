import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('admin settings opens label editor in a lazy modal with save and discard guards', () => {
  const page = readFileSync('app/admin/settings/page.tsx', 'utf8');
  assert.match(page, /LabelSettingsEntryCard/);
  assert.equal(page.includes('LabelSettingsPanel'), false);

  const entry = readFileSync('components/features/admin/LabelSettingsEntryCard.tsx', 'utf8');
  assert.match(entry, /Set up labels/);
  assert.match(entry, /LazyLabelSettingsModal/);
  assert.match(entry, /setOpen\(true\)/);

  const lazy = readFileSync('components/modals/lazyModals.tsx', 'utf8');
  assert.match(lazy, /LazyLabelSettingsModal/);
  assert.match(lazy, /LabelSettingsModalDynamic = dynamic</);
  assert.match(lazy, /LabelSettingsModal/);

  const modal = readFileSync('components/features/admin/LabelSettingsModal.tsx', 'utf8');
  assert.match(modal, /ModalShell/);
  assert.match(modal, /requestClose/);
  assert.match(modal, /LABEL_SETTINGS_DISCARD_CONFIRM/);
  assert.match(modal, /window\.confirm/);
  assert.match(modal, /aria-label="Close"/);
  assert.match(modal, /onSaved=\{\(\) =>/);
  assert.match(modal, /layout="modal"/);

  const panel = readFileSync('components/features/admin/LabelSettingsPanel.tsx', 'utf8');
  assert.match(panel, /onDirtyChange/);
  assert.match(panel, /onSaved\?\.\(\)/);
  assert.match(panel, /lg:grid-cols-2/);
});

test('unit catalog keeps add form visible and collapses the list with a count', () => {
  const units = readFileSync('components/features/admin/UnitsCatalogPanel.tsx', 'utf8');
  const addIndex = units.indexOf('Add unit');
  const detailsIndex = units.indexOf('<details');
  assert.ok(addIndex >= 0 && detailsIndex > addIndex, 'Add unit sits above the collapsible list');
  assert.match(units, /Units \(\{units\?\.length/);
  assert.match(units, /ChevronDown/);
  assert.equal(units.includes('<details open'), false, 'list collapsed by default');
  assert.match(units, /createUnit/);
});