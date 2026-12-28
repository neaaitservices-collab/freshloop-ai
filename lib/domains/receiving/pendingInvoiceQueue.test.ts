import assert from 'node:assert/strict';
import test from 'node:test';
import { DEMO_INVOICE_NUMBER } from '@/lib/domains/receiving/sampleReceivingGuard';
import type { RestoredInvoiceScan } from '@/lib/domains/receiving/openInvoiceScan';
import {
  PENDING_INVOICE_TTL_MS,
  buildPendingInvoiceQueue,
  discardedDraftResult,
  isDiscardedDraftResult,
  pendingDiscardMessage,
  pendingInvoiceAgeLabel,
  pendingInvoiceStatusLabel,
  pendingInvoiceTitle,
  readPendingQueueResponse,
  type PendingQueueRow,
} from '@/lib/domains/receiving/pendingInvoiceQueue';
import { OCR_DRAFT_TTL_MS } from '@/lib/domains/receiving/invoiceOcrCommit';

const now = new Date('2026-12-01T12:00:00.000Z');

function restored(overrides: Partial<RestoredInvoiceScan> = {}): RestoredInvoiceScan {
  return {
    vendorName: 'Acme Produce',
    invoiceNumber: 'INV-9',
    invoiceDate: '2026-11-28',
    totalAmount: 120.5,
    departmentBreakdown: { PRODUCE: 120.5, DAIRY: 0, BAKERY: 0, PANTRY: 0, DELI_KITCHEN: 0, GROCERY: 0 },
    lineItems: [{ name: 'Apples', department: 'PRODUCE', quantity: 2, unit: 'cases', casePackSize: 1, subUnit: 'units', unitCost: 60, totalCost: 120 }],
    draftId: 'draft-a',
    postedLineIndexes: [0],
    pageScan: {
      scanStatus: 'ready',
      scanAudited: true,
      pageCount: 2,
      pages: [{ index: 0, status: 'read' }, { index: 1, status: 'read' }],
      dedupedCount: 0,
      dedupedFrom: [],
      totalsFromPage: 120,
      duplicateNote: '',
      blockers: [],
      reviewFlags: [],
    },
    ...overrides,
  };
}

function row(
  overrides: Partial<PendingQueueRow> & Pick<PendingQueueRow, 'id' | 'staffId' | 'createdAt'>
): PendingQueueRow {
  return {
    payload: { invoiceNumber: 'INV-9' },
    expiresAt: new Date('2026-12-03T12:00:00.000Z'),
    consumedAt: null,
    ...overrides,
  };
}

test('shared queue includes every staff and ownedByViewer only for the viewer', () => {
  const restore = (r: PendingQueueRow) =>
    restored({ draftId: r.id, vendorName: `Vendor ${r.staffId}` });
  const rows = [
    row({ id: 'd1', staffId: 'clerk-a', createdAt: new Date('2026-12-01T10:00:00.000Z') }),
    row({ id: 'd2', staffId: 'clerk-b', createdAt: new Date('2026-12-01T09:00:00.000Z') }),
    row({ id: 'd3', staffId: 'mgr-1', createdAt: new Date('2026-12-01T08:00:00.000Z') }),
  ];
  const queue = buildPendingInvoiceQueue(rows, { viewerId: 'clerk-b', now, restore });
  assert.equal(queue.length, 3);
  assert.deepEqual(
    queue.map((item) => item.draftId),
    ['d1', 'd2', 'd3']
  );
  assert.equal(queue.filter((item) => item.ownedByViewer).length, 1);
  assert.equal(queue.find((item) => item.draftId === 'd2')?.ownedByViewer, true);
});

test('filters consumed, legacy, sample, and null restore without throwing, and keeps expired rows', () => {
  const restore = (r: PendingQueueRow) => {
    if (r.id === 'bad-restore') return null;
    if (r.id === 'no-page') return restored({ pageScan: undefined });
    return restored({ draftId: r.id });
  };
  const rows = [
    row({ id: 'open', staffId: 's1', createdAt: new Date('2026-12-01T11:00:00.000Z') }),
    row({
      id: 'consumed',
      staffId: 's1',
      createdAt: new Date('2026-12-01T11:30:00.000Z'),
      consumedAt: new Date('2026-12-01T11:40:00.000Z'),
    }),
    row({
      id: 'expired',
      staffId: 's1',
      createdAt: new Date('2026-12-01T11:20:00.000Z'),
      expiresAt: new Date('2026-12-01T11:00:00.000Z'),
    }),
    row({ id: 'no-page', staffId: 's1', createdAt: new Date('2026-12-01T11:10:00.000Z') }),
    row({ id: 'bad-restore', staffId: 's1', createdAt: new Date('2026-12-01T11:05:00.000Z') }),
    row({
      id: 'demo-blocked',
      staffId: 's1',
      createdAt: new Date('2026-12-01T11:02:00.000Z'),
      payload: { invoiceNumber: DEMO_INVOICE_NUMBER },
    }),
  ];
  const queue = buildPendingInvoiceQueue(rows, { viewerId: 's1', now, restore });
  assert.deepEqual(queue.map((item) => item.draftId), ['expired', 'open']);
});

test('buildPendingInvoiceQueue keeps rows whose expiresAt is far in the past', () => {
  const restore = (r: PendingQueueRow) => restored({ draftId: r.id });
  const staleExpires = new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000);
  const queue = buildPendingInvoiceQueue(
    [
      row({
        id: 'stale',
        staffId: 's1',
        createdAt: new Date('2026-12-01T09:00:00.000Z'),
        expiresAt: staleExpires,
      }),
    ],
    { viewerId: 's1', now, restore }
  );
  assert.deepEqual(queue.map((item) => item.draftId), ['stale']);
});

test('sorts by createdAt desc with draftId tie-break asc', () => {
  const sameTime = new Date('2026-12-01T10:00:00.000Z');
  const restore = (r: PendingQueueRow) => restored({ draftId: r.id });
  const queue = buildPendingInvoiceQueue(
    [
      row({ id: 'z-draft', staffId: 's1', createdAt: sameTime }),
      row({ id: 'a-draft', staffId: 's1', createdAt: sameTime }),
      row({ id: 'mid', staffId: 's1', createdAt: new Date('2026-12-01T11:00:00.000Z') }),
    ],
    { viewerId: 's1', now, restore }
  );
  assert.deepEqual(queue.map((item) => item.draftId), ['mid', 'a-draft', 'z-draft']);
});

test('applies default limit 50 and custom limit', () => {
  const restore = (r: PendingQueueRow) => restored({ draftId: r.id });
  const many = Array.from({ length: 60 }, (_, index) =>
    row({
      id: `d-${String(index).padStart(2, '0')}`,
      staffId: 's1',
      createdAt: new Date(now.getTime() - index * 60_000),
    })
  );
  assert.equal(buildPendingInvoiceQueue(many, { viewerId: 's1', now, restore }).length, 50);
  assert.equal(buildPendingInvoiceQueue(many, { viewerId: 's1', now, restore, limit: 10 }).length, 10);
});

test('maps status and numeric fields from restored scan', () => {
  const restore = (r: PendingQueueRow): RestoredInvoiceScan | null => {
    if (r.id === 'scanning') {
      return restored({
        draftId: r.id,
        totalAmount: Number.NaN,
        lineItems: [
          { name: 'A', department: 'PRODUCE', quantity: 1, unit: 'cases', casePackSize: 1, subUnit: 'units', unitCost: 1, totalCost: 1 },
          { name: 'B', department: 'PRODUCE', quantity: 1, unit: 'cases', casePackSize: 1, subUnit: 'units', unitCost: 1, totalCost: 1 },
        ],
        postedLineIndexes: [],
        pageScan: {
          scanStatus: 'scanning',
          scanAudited: false,
          pageCount: 3,
          pages: [{ index: 0, status: 'read' }],
          dedupedCount: 0,
          dedupedFrom: [],
          totalsFromPage: null,
          duplicateNote: '',
          blockers: [],
          reviewFlags: [],
        },
      });
    }
    if (r.id === 'failed') {
      return restored({
        draftId: r.id,
        pageScan: {
          scanStatus: 'failed',
          scanAudited: false,
          pageCount: 1,
          pages: [{ index: 0, status: 'failed', error: 'x' }],
          dedupedCount: 0,
          dedupedFrom: [],
          totalsFromPage: null,
          duplicateNote: '',
          blockers: ['err'],
          reviewFlags: [],
        },
      });
    }
    return restored({ draftId: r.id });
  };
  const queue = buildPendingInvoiceQueue(
    [
      row({ id: 'ready', staffId: 's1', createdAt: new Date('2026-12-01T12:00:00.000Z') }),
      row({ id: 'scanning', staffId: 's1', createdAt: new Date('2026-12-01T11:00:00.000Z') }),
      row({ id: 'failed', staffId: 's1', createdAt: new Date('2026-12-01T10:00:00.000Z') }),
    ],
    { viewerId: 's1', now, restore, names: new Map([['s1', 'Sam']]) }
  );
  const ready = queue.find((item) => item.draftId === 'ready');
  assert.equal(ready?.status, 'ready');
  assert.equal(ready?.lineCount, 1);
  assert.equal(ready?.postedLineCount, 1);
  assert.equal(ready?.pageCount, 2);
  assert.equal(ready?.vendorName, 'Acme Produce');
  assert.equal(ready?.invoiceNumber, 'INV-9');
  assert.equal(queue.find((item) => item.draftId === 'scanning')?.status, 'scanning');
  assert.equal(queue.find((item) => item.draftId === 'scanning')?.totalAmount, 0);
  assert.equal(queue.find((item) => item.draftId === 'failed')?.status, 'failed');
  assert.equal(ready?.scannedByName, 'Sam');
});

test('scannedByName null when name missing from map', () => {
  const restore = (r: PendingQueueRow) => restored({ draftId: r.id });
  const queue = buildPendingInvoiceQueue(
    [row({ id: 'x', staffId: 'unknown', createdAt: new Date('2026-12-01T12:00:00.000Z') })],
    { viewerId: 'v', now, restore }
  );
  assert.equal(queue[0]?.scannedByName, null);
});

test('pendingInvoiceAgeLabel and title helpers', () => {
  const anchor = new Date('2026-12-01T12:00:00.000Z');
  assert.equal(pendingInvoiceAgeLabel('2026-12-01T11:59:50.000Z', anchor), 'just now');
  assert.equal(pendingInvoiceAgeLabel('2026-12-01T11:48:00.000Z', anchor), '12 min ago');
  assert.equal(pendingInvoiceAgeLabel('2026-12-01T09:00:00.000Z', anchor), '3 h ago');
  assert.equal(pendingInvoiceAgeLabel('2026-11-29T12:00:00.000Z', anchor), '2 d ago');
  assert.equal(pendingInvoiceAgeLabel('not-a-date', anchor), 'just now');
  assert.equal(pendingInvoiceAgeLabel('2030-01-01T00:00:00.000Z', anchor), 'just now');

  assert.equal(
    pendingInvoiceTitle({
      draftId: 'd',
      vendorName: 'Tony',
      invoiceNumber: '',
      invoiceDate: '',
      totalAmount: 0,
      lineCount: 0,
      postedLineCount: 0,
      pageCount: 1,
      status: 'ready',
      scannedById: 's',
      scannedByName: null,
      ownedByViewer: true,
      createdAt: '',
      expiresAt: '',
    }),
    'Tony'
  );
  assert.equal(
    pendingInvoiceTitle({
      draftId: 'd',
      vendorName: '',
      invoiceNumber: '',
      invoiceDate: '',
      totalAmount: 0,
      lineCount: 0,
      postedLineCount: 0,
      pageCount: 1,
      status: 'scanning',
      scannedById: 's',
      scannedByName: null,
      ownedByViewer: false,
      createdAt: '',
      expiresAt: '',
    }),
    'Invoice (reading…)'
  );
  assert.equal(pendingInvoiceStatusLabel('ready'), 'Waiting for manager');
  assert.equal(pendingInvoiceStatusLabel('scanning'), 'Scanning');
  assert.equal(pendingInvoiceStatusLabel('failed'), 'Failed');
});

test('readPendingQueueResponse never throws and drops garbage', () => {
  assert.deepEqual(readPendingQueueResponse(undefined), []);
  assert.deepEqual(readPendingQueueResponse(null), []);
  assert.deepEqual(readPendingQueueResponse('x'), []);
  assert.deepEqual(readPendingQueueResponse({ pending: 'x' }), []);
  const good = {
    pending: [
      {
        draftId: 'd1',
        vendorName: 'V',
        invoiceNumber: '1',
        invoiceDate: '2026-01-01',
        totalAmount: 1,
        lineCount: 1,
        postedLineCount: 0,
        pageCount: 1,
        status: 'ready',
        scannedById: 's1',
        scannedByName: 'Sam',
        ownedByViewer: true,
        createdAt: '2026-01-01T00:00:00.000Z',
        expiresAt: '2026-01-02T00:00:00.000Z',
      },
      { draftId: '', status: 'ready' },
    ],
  };
  const parsed = readPendingQueueResponse(good);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0]?.draftId, 'd1');
});

test('pendingDiscardMessage and discarded result guard', () => {
  assert.equal(pendingDiscardMessage(409), 'This invoice was already received.');
  assert.equal(pendingDiscardMessage(404), 'That invoice is no longer in the queue.');
  assert.equal(pendingDiscardMessage(500), 'The invoice could not be discarded. Try again.');
  const stamp = new Date('2026-12-01T12:00:00.000Z');
  const discarded = discardedDraftResult('actor-1', stamp);
  assert.equal(isDiscardedDraftResult(discarded), true);
  assert.equal(isDiscardedDraftResult(null), false);
  assert.equal(isDiscardedDraftResult({}), false);
  assert.equal(isDiscardedDraftResult({ invoiceId: 'x', receipts: [] }), false);
  assert.equal(isDiscardedDraftResult({ discarded: 'yes' }), false);
});

test('PENDING_INVOICE_TTL_MS is 72 hours and exceeds legacy OCR draft TTL', () => {
  assert.equal(PENDING_INVOICE_TTL_MS, 72 * 60 * 60 * 1000);
  assert.ok(PENDING_INVOICE_TTL_MS > OCR_DRAFT_TTL_MS);
});