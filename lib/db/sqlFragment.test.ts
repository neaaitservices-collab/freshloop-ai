import assert from 'node:assert/strict';
import test from 'node:test';
import { isSqlFragment, rebuildSqlValue } from '@/lib/db/sqlFragment';

test('nested SQL fragments are rebuilt and plain values are left alone', () => {
  const inner = { strings: ['p.department::text AS department'], values: [], sql: 'p.department::text AS department' };
  const outer = {
    strings: ['SELECT ', ''],
    values: [inner],
    sql: 'SELECT ?',
  };
  assert.equal(isSqlFragment(outer), true);
  assert.equal(isSqlFragment('PANTRY'), false);
  assert.equal(isSqlFragment({ strings: ['x'], values: [] }), false);

  const rebuilt = rebuildSqlValue(outer, (strings, values) => ({ strings, values }));
  assert.deepEqual(rebuilt, {
    strings: ['SELECT ', ''],
    values: [{ strings: ['p.department::text AS department'], values: [] }],
  });
  assert.equal(rebuildSqlValue('PANTRY', () => 'nope'), 'PANTRY');
});
