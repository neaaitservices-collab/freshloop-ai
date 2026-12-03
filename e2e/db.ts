import { prisma } from '@/lib/domains/inventory/ledger';

export async function countProductsNamed(name: string): Promise<number> {
  return prisma.product.count({ where: { name: { equals: name, mode: 'insensitive' } } });
}

export async function countLedgerRowsForStaffSince(staffId: string, since: Date): Promise<number> {
  return prisma.inventoryTransaction.count({
    where: { staffId, timestamp: { gte: since } },
  });
}

export async function cleanupE2eRun(state: {
  staffId: string;
  supplierId: string;
  draftId: string;
  lineName: string;
}): Promise<void> {
  const products = await prisma.product.findMany({
    where: { name: { equals: state.lineName, mode: 'insensitive' } },
    select: { id: true },
  });
  const productIds = products.map((row) => row.id);
  if (productIds.length > 0) {
    await prisma.inventoryLot.deleteMany({ where: { productId: { in: productIds } } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: { in: productIds } } });
    await prisma.receivingDelivery.deleteMany({
      where: { OR: [{ catalogProductId: { in: productIds } }, { productId: { in: productIds } }] },
    });
    await prisma.product.deleteMany({ where: { id: { in: productIds } } });
  }
  await prisma.invoiceOcrDraft.deleteMany({ where: { id: state.draftId } });
  await prisma.user.deleteMany({ where: { id: state.staffId } });
  await prisma.supplier.deleteMany({ where: { id: state.supplierId } });
}