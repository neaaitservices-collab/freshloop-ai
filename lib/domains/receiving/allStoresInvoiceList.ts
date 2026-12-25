import { prisma } from '@/lib/db/prisma';
import { invoiceResultFromStoredDraft } from '@/lib/domains/receiving/openInvoiceScan';
import {
  buildPendingInvoiceQueue,
  type PendingQueueRow,
} from '@/lib/domains/receiving/pendingInvoiceQueue';
import { vendorInvoiceDuplicateKey } from '@/lib/domains/receiving/invoiceOcrCommit';
import { isValidYmd } from '@/lib/domains/stats/storeTime';
import { getDefaultStoreId } from '@/lib/domains/stores/activeStore';

export type AllStoresInvoiceRow =
  | {
      kind: 'queue';
      id: string;
      storeId: string;
      storeName: string;
      invoiceNumber: string;
      supplierName: string;
      date: string;
      lineCount: number;
      total: number;
      scanStatus: 'ready' | 'scanning' | 'failed';
    }
  | {
      kind: 'received';
      id: string;
      storeId: string;
      storeName: string;
      invoiceNumber: string;
      supplierName: string;
      date: string;
      lineCount: number;
      total: number | null;
    };

export type AllStoresInvoiceListFilters = {
  storeId?: string | null;
  status?: 'all' | 'queue' | 'received';
  search?: string | null;
};

export type AllStoresInvoiceListResult = {
  stores: { id: string; name: string }[];
  rows: AllStoresInvoiceRow[];
  counts: { inQueue: number; received: number };
};

function storeBucket(storeId: string | null | undefined, defaultStoreId: string): string {
  return storeId ?? defaultStoreId;
}

/** Matches OCR commit: `new Date(\`${dateKey}T00:00:00.000Z\`)` in `invoiceOcrCommit.ts`. */
function vendorInvoiceDateAtUtcMidnight(ymd: string): Date {
  return new Date(`${ymd}T00:00:00.000Z`);
}

function resolveDocumentInvoiceDate(input: {
  invoiceDateKey: string | null;
  invoiceDate: string | null;
}): Date | null {
  if (input.invoiceDateKey && isValidYmd(input.invoiceDateKey)) {
    return vendorInvoiceDateAtUtcMidnight(input.invoiceDateKey);
  }
  const text = input.invoiceDate?.trim();
  if (!text) return null;
  const ymd = text.slice(0, 10);
  if (isValidYmd(ymd)) {
    return vendorInvoiceDateAtUtcMidnight(ymd);
  }
  const parsed = new Date(text);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

function resolveDocumentStoreId(
  documentStoreId: string | null,
  lineIds: string[],
  deliveryStoreByLineId: ReadonlyMap<string, string | null>,
  defaultStoreId: string
): string {
  if (documentStoreId) return documentStoreId;
  const fromDeliveries = new Set<string>();
  for (const lineId of lineIds) {
    const storeId = deliveryStoreByLineId.get(lineId);
    if (storeId) fromDeliveries.add(storeId);
  }
  if (fromDeliveries.size === 1) return [...fromDeliveries][0]!;
  return defaultStoreId;
}

function matchVendorTotal(input: {
  supplierId: string;
  invoiceNumber: string;
  invoiceDate: Date;
  storeId: string;
  defaultStoreId: string;
  vendorInvoices: {
    supplierId: string | null;
    storeId: string | null;
    invoiceNumber: string | null;
    invoiceDate: Date;
    totalAmount: number;
  }[];
}): number | null {
  const dup = vendorInvoiceDuplicateKey({
    supplierId: input.supplierId,
    invoiceNumber: input.invoiceNumber,
    invoiceDate: input.invoiceDate,
  });
  const bucket = storeBucket(input.storeId, input.defaultStoreId);
  for (const row of input.vendorInvoices) {
    if (row.supplierId !== dup.supplierId) continue;
    if (storeBucket(row.storeId, input.defaultStoreId) !== bucket) continue;
    if (row.invoiceDate.getTime() !== dup.invoiceDate.getTime()) continue;
    const num = (row.invoiceNumber ?? '').trim();
    if (dup.invoiceNumbers.includes(num)) return row.totalAmount;
  }
  return null;
}

const DELIVERY_LINE_ID_CHUNK = 2000;

async function loadDeliveryStoreByLineId(lineIds: string[]): Promise<Map<string, string | null>> {
  const map = new Map<string, string | null>();
  const unique = [...new Set(lineIds)];
  for (let offset = 0; offset < unique.length; offset += DELIVERY_LINE_ID_CHUNK) {
    const chunk = unique.slice(offset, offset + DELIVERY_LINE_ID_CHUNK);
    if (chunk.length === 0) continue;
    const rows = await prisma.receivingDelivery.findMany({
      where: { id: { in: chunk } },
      select: { id: true, storeId: true },
    });
    for (const row of rows) {
      map.set(row.id, row.storeId);
    }
  }
  return map;
}

function matchesInvoiceSearch(row: AllStoresInvoiceRow, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (row.invoiceNumber.toLowerCase().includes(q)) return true;
  if (row.supplierName.toLowerCase().includes(q)) return true;
  return false;
}

export async function loadAllStoresInvoiceList(
  viewerId: string,
  filters: AllStoresInvoiceListFilters = {},
  now = new Date()
): Promise<AllStoresInvoiceListResult> {
  const stores = await prisma.store.findMany({
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, name: true },
  });
  const storeNameById = new Map(stores.map((s) => [s.id, s.name]));
  const defaultStoreId = (await getDefaultStoreId(prisma)) ?? stores[0]?.id ?? '__default__';

  const [draftRows, documents, vendorInvoices] = await Promise.all([
    prisma.invoiceOcrDraft.findMany({
      where: { consumedAt: null },
      select: {
        id: true,
        staffId: true,
        storeId: true,
        payload: true,
        expiresAt: true,
        consumedAt: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.supplierInvoiceDocument.findMany({
      select: {
        id: true,
        storeId: true,
        supplierId: true,
        invoiceNumber: true,
        invoiceDate: true,
        invoiceDateKey: true,
        createdAt: true,
        supplier: { select: { name: true } },
        _count: { select: { lines: true } },
        lines: { select: { id: true } },
      },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.vendorInvoice.findMany({
      where: { status: 'RECEIVED' },
      select: {
        supplierId: true,
        storeId: true,
        invoiceNumber: true,
        invoiceDate: true,
        totalAmount: true,
      },
    }),
  ]);

  const draftById = new Map(draftRows.map((row) => [row.id, row]));
  const queueItems = buildPendingInvoiceQueue(draftRows as PendingQueueRow[], {
    viewerId,
    now,
    restore: (row) => invoiceResultFromStoredDraft(row),
  });

  const deliveryStoreByLineId = await loadDeliveryStoreByLineId(
    documents.flatMap((doc) => doc.lines.map((line) => line.id))
  );

  const queueRows: AllStoresInvoiceRow[] = queueItems.map((item) => {
    const draft = draftById.get(item.draftId);
    const storeId = storeBucket(draft?.storeId, defaultStoreId);
    return {
      kind: 'queue',
      id: item.draftId,
      storeId,
      storeName: storeNameById.get(storeId) ?? 'Store',
      invoiceNumber: item.invoiceNumber || '—',
      supplierName: item.vendorName.trim() || 'Unnamed supplier',
      date: item.invoiceDate || '',
      lineCount: item.lineCount,
      total: item.totalAmount,
      scanStatus: item.status,
    };
  });

  const receivedRows: AllStoresInvoiceRow[] = documents.map((doc) => {
    const storeId = resolveDocumentStoreId(
      doc.storeId,
      doc.lines.map((line) => line.id),
      deliveryStoreByLineId,
      defaultStoreId
    );
    const invoiceDate = resolveDocumentInvoiceDate({
      invoiceDateKey: doc.invoiceDateKey,
      invoiceDate: doc.invoiceDate,
    });
    const total =
      invoiceDate && doc.supplierId
        ? matchVendorTotal({
            supplierId: doc.supplierId,
            invoiceNumber: doc.invoiceNumber,
            invoiceDate,
            storeId,
            defaultStoreId,
            vendorInvoices,
          })
        : null;
    return {
      kind: 'received',
      id: doc.id,
      storeId,
      storeName: storeNameById.get(storeId) ?? 'Store',
      invoiceNumber: doc.invoiceNumber,
      supplierName: doc.supplier.name,
      date: doc.invoiceDate ?? doc.invoiceDateKey ?? '',
      lineCount: doc._count.lines,
      total,
    };
  });

  let rows: AllStoresInvoiceRow[] = [...queueRows, ...receivedRows];
  const counts = { inQueue: queueRows.length, received: receivedRows.length };

  const storeFilter = filters.storeId?.trim();
  if (storeFilter && storeFilter !== 'all') {
    rows = rows.filter((row) => row.storeId === storeFilter);
  }

  const status = filters.status ?? 'all';
  if (status === 'queue') rows = rows.filter((row) => row.kind === 'queue');
  if (status === 'received') rows = rows.filter((row) => row.kind === 'received');

  const search = filters.search ?? null;
  if (search?.trim()) {
    rows = rows.filter((row) => matchesInvoiceSearch(row, search));
  }

  return { stores, rows, counts };
}