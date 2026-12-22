import assert from 'node:assert/strict';
import test from 'node:test';
import {
  countRequestRowPrimaryAction,
  countRequestShowCancel,
} from '@/lib/domains/inventory/countSessions/countRequestRowActions';

test('countRequestRowPrimaryAction shows Start for OPEN or STARTED without a linked draft', () => {
  assert.equal(
    countRequestRowPrimaryAction({ status: 'OPEN', linkedDraftSessionId: null }),
    'start'
  );
  assert.equal(
    countRequestRowPrimaryAction({ status: 'STARTED', linkedDraftSessionId: null }),
    'start'
  );
  assert.equal(
    countRequestRowPrimaryAction({ status: 'STARTED', linkedDraftSessionId: 'sess-1' }),
    'resume'
  );
  assert.equal(
    countRequestRowPrimaryAction({ status: 'OPEN', linkedDraftSessionId: 'sess-1' }),
    'resume'
  );
});

test('countRequestShowCancel only for OPEN rows without a draft', () => {
  assert.equal(countRequestShowCancel({ status: 'OPEN', linkedDraftSessionId: null }), true);
  assert.equal(countRequestShowCancel({ status: 'STARTED', linkedDraftSessionId: null }), false);
  assert.equal(countRequestShowCancel({ status: 'OPEN', linkedDraftSessionId: 'sess-1' }), false);
});