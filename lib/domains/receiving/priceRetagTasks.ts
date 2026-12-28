import { prisma } from '@/lib/db/prisma';
import type { LotTx } from '@/lib/domains/inventory/lots';
import { loadInvoicePriceChanges, type InvoicePriceChangeRow } from '@/lib/domains/receiving/invoicePriceChanges';
import { getOperationalStoreForRequest } from '@/lib/domains/stores/operationalStoreScope';
import { storeIdForWrite } from '@/lib/domains/stores/storeStamp';

export type PriceRetagTaskView = {
  id: string;
  vendorInvoiceId: string;
  vendorName: string;
  invoiceNumber: string;
  createdByName: string | null;
  status: string;
  createdAt: string;
  completedAt: string | null;
  doneCount: number;
  lineCount: number;
  lines: Array<{
    id: string;
    productId: string;
    itemName: string;
    oldUnitCost: number;
    newUnitCost: number;
    shelfPriceAtPost: number | null;
    suggested35: number | null;
    suggested40: number | null;
    doneAt: string | null;
    doneBy: string | null;
  }>;
};

function mapLines(
  rows: Array<{
    id: string;
    productId: string;
    itemName: string;
    oldUnitCost: number;
    newUnitCost: number;
    shelfPriceAtPost: number | null;
    suggested35: number | null;
    suggested40: number | null;
    doneAt: Date | null;
    doneBy: string | null;
  }>
) {
  return rows.map((row) => ({
    id: row.id,
    productId: row.productId,
    itemName: row.itemName,
    oldUnitCost: row.oldUnitCost,
    newUnitCost: row.newUnitCost,
    shelfPriceAtPost: row.shelfPriceAtPost,
    suggested35: row.suggested35,
    suggested40: row.suggested40,
    doneAt: row.doneAt?.toISOString() ?? null,
    doneBy: row.doneBy,
  }));
}

async function snapshotRowsForInvoice(invoiceId: string): Promise<InvoicePriceChangeRow[]> {
  const loaded = await loadInvoicePriceChanges(invoiceId);
  return loaded?.rows ?? [];
}

async function taskInOperationalScope(taskStoreId: string | null): Promise<boolean> {
  const scope = await getOperationalStoreForRequest();
  if (taskStoreId == null) return true;
  if (!scope.storeId) return true;
  return taskStoreId === scope.storeId;
}

export async function createPriceRetagTaskForInvoice(input: {
  invoiceId: string;
  createdBy: string;
}): Promise<PriceRetagTaskView | null> {
  const invoiceId = input.invoiceId.trim();
  if (!invoiceId) return null;
  const rows = await snapshotRowsForInvoice(invoiceId);
  if (rows.length === 0) return null;

  const storeId = (await storeIdForWrite()) ?? null;
  const existing = await prisma.priceRetagTask.findUnique({
    where: { vendorInvoiceId: invoiceId },
    include: { lines: true },
  });
  if (existing) {
    if (!(await taskInOperationalScope(existing.storeId))) return null;
    return hydrateTaskView(existing);
  }

  const created = await prisma.priceRetagTask.create({
    data: {
      vendorInvoiceId: invoiceId,
      createdBy: input.createdBy,
      storeId,
      lines: {
        create: rows.map((row) => ({
          productId: row.productId,
          itemName: row.itemName,
          oldUnitCost: row.oldUnitCost,
          newUnitCost: row.newUnitCost,
          shelfPriceAtPost: row.currentShelfPrice,
          suggested35: row.suggested35,
          suggested40: row.suggested40,
        })),
      },
    },
    include: { lines: true },
  });
  return hydrateTaskView(created);
}

async function hydrateTaskView(task: {
  id: string;
  vendorInvoiceId: string;
  createdBy: string;
  status: string;
  createdAt: Date;
  completedAt: Date | null;
  lines: Array<{
    id: string;
    productId: string;
    itemName: string;
    oldUnitCost: number;
    newUnitCost: number;
    shelfPriceAtPost: number | null;
    suggested35: number | null;
    suggested40: number | null;
    doneAt: Date | null;
    doneBy: string | null;
  }>;
}): Promise<PriceRetagTaskView> {
  const invoice = await prisma.vendorInvoice.findUnique({
    where: { id: task.vendorInvoiceId },
    select: { vendorName: true, invoiceNumber: true },
  });
  const creator = await prisma.user.findUnique({
    where: { id: task.createdBy },
    select: { name: true },
  });
  const doneCount = task.lines.filter((line) => line.doneAt != null).length;
  return {
    id: task.id,
    vendorInvoiceId: task.vendorInvoiceId,
    vendorName: invoice?.vendorName ?? '',
    invoiceNumber: invoice?.invoiceNumber ?? '',
    createdByName: creator?.name ?? null,
    status: task.status,
    createdAt: task.createdAt.toISOString(),
    completedAt: task.completedAt?.toISOString() ?? null,
    doneCount,
    lineCount: task.lines.length,
    lines: mapLines(task.lines),
  };
}

export async function listOpenPriceRetagTasks(): Promise<PriceRetagTaskView[]> {
  const scope = await getOperationalStoreForRequest();
  const tasks = await prisma.priceRetagTask.findMany({
    where: {
      status: 'OPEN',
      ...(scope.storeId ? { storeId: scope.storeId } : {}),
    },
    include: { lines: true },
    orderBy: { createdAt: 'desc' },
  });
  const out: PriceRetagTaskView[] = [];
  for (const task of tasks) {
    const view = await hydrateTaskView(task);
    out.push(view);
  }
  return out;
}

async function markTaskDoneIfComplete(tx: LotTx, taskId: string): Promise<void> {
  const open = await tx.priceRetagTaskLine.count({
    where: { taskId, doneAt: null },
  });
  if (open === 0) {
    await tx.priceRetagTask.update({
      where: { id: taskId },
      data: { status: 'DONE', completedAt: new Date() },
    });
  }
}

export async function markPriceRetagLineDone(input: {
  taskId: string;
  lineId: string;
  actorId: string;
}): Promise<PriceRetagTaskView | null> {
  const taskScope = await prisma.priceRetagTask.findUnique({
    where: { id: input.taskId },
    select: { id: true, storeId: true },
  });
  if (!taskScope || !(await taskInOperationalScope(taskScope.storeId))) return null;
  const line = await prisma.priceRetagTaskLine.findFirst({
    where: { id: input.lineId, taskId: input.taskId },
    select: { id: true, taskId: true },
  });
  if (!line) return null;

  await prisma.$transaction(async (tx) => {
    await tx.priceRetagTaskLine.update({
      where: { id: line.id },
      data: { doneAt: new Date(), doneBy: input.actorId },
    });
    await markTaskDoneIfComplete(tx, line.taskId);
  });

  const task = await prisma.priceRetagTask.findUnique({
    where: { id: input.taskId },
    include: { lines: true },
  });
  return task ? hydrateTaskView(task) : null;
}

export async function markAllPriceRetagLinesDone(input: {
  taskId: string;
  actorId: string;
}): Promise<PriceRetagTaskView | null> {
  const task = await prisma.priceRetagTask.findUnique({
    where: { id: input.taskId },
    select: { id: true, storeId: true },
  });
  if (!task || !(await taskInOperationalScope(task.storeId))) return null;

  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.priceRetagTaskLine.updateMany({
      where: { taskId: task.id, doneAt: null },
      data: { doneAt: now, doneBy: input.actorId },
    });
    await tx.priceRetagTask.update({
      where: { id: task.id },
      data: { status: 'DONE', completedAt: now },
    });
  });

  const refreshed = await prisma.priceRetagTask.findUnique({
    where: { id: task.id },
    include: { lines: true },
  });
  return refreshed ? hydrateTaskView(refreshed) : null;
}