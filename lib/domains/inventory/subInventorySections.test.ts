import assert from 'node:assert/strict';
import test from 'node:test';
import { groupSubInventoryByDepartment } from '@/lib/domains/inventory/subInventorySections';

type Row = { productId: string; name: string; department?: string | null };

function row(productId: string, name: string, department?: string | null): Row {
  return { productId, name, department };
}

test('floor and prep rows group by department without reshuffling a section', () => {
  const rows = [
    row('milk', 'Milk', 'DAIRY'),
    row('romaine', 'Romaine', 'PRODUCE'),
    row('banana', 'Bananas', 'produce'),
    row('ham', 'Ham', 'Deli / Production'),
    row('beer', 'Lager', 'BEER_ALCOHOL'),
    row('mystery', 'Mystery', 'SEASONAL'),
    row('blank', 'Unassigned', ''),
    row('missing', 'No Dept', null),
    row('lettuce', 'Lettuce', '  '),
  ];

  const sections = groupSubInventoryByDepartment(rows);
  assert.deepEqual(
    sections.map((section) => section.label),
    ['Produce', 'Dairy', 'Deli / Production', 'Beer & Alcohol', 'SEASONAL', 'Other']
  );
  assert.deepEqual(
    sections.find((section) => section.key === 'PRODUCE')?.rows.map((item) => item.productId),
    ['romaine', 'banana']
  );
  assert.deepEqual(
    sections.find((section) => section.key === 'OTHER')?.rows.map((item) => item.productId),
    ['blank', 'missing', 'lettuce']
  );
  assert.equal(sections.find((section) => section.key === 'SEASONAL')?.rows[0]?.name, 'Mystery');
});

test('an empty list has no sections', () => {
  assert.deepEqual(groupSubInventoryByDepartment([]), []);
});
