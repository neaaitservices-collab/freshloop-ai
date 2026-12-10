import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('DeliLabelSurface and settings panel wire preview and print dimensions', () => {
  const surface = readFileSync('components/features/labels/DeliLabelSurface.tsx', 'utf8');
  assert.match(surface, /data-label-width-mm/);
  assert.match(surface, /data-label-legacy/);
  assert.match(surface, /showBarcode/);
  assert.match(surface, /logoSignedUrl/);
  assert.doesNotMatch(surface, /targetRetailPrice \/ 8/);
  assert.match(surface, /deliLabelUnitPriceLine/);
  assert.match(surface, /max-w-\[320px\]/);

  const panel = readFileSync('components/features/admin/LabelSettingsPanel.tsx', 'utf8');
  assert.match(panel, /DeliLabelSurface/);
  assert.match(panel, /SAMPLE_DELI_LABEL_RECIPE/);
  assert.match(panel, /Save label format/);
  assert.match(panel, /activeUser\?\.role === 'ADMIN'/);
  assert.match(panel, /Standard \(legacy\)/);
  assert.match(panel, /canShowDeliUnitPrice/);

  const modal = readFileSync('components/features/recipes/DeliLabelModal.tsx', 'utf8');
  assert.match(modal, /isLegacyLabelPreset/);
});