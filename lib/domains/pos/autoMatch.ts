import type { Prisma, PrismaClient } from '@prisma/client';

export async function resolveProductForExternalItem(
  db: Prisma.TransactionClient | PrismaClient,
  input: {
    connectionId: string;
    externalItemId: string;
    sku: string | null;
    barcode: string | null;
  }
): Promise<string | null> {
  const existing = await db.posItemMatch.findUnique({
    where: {
      connectionId_externalItemId: {
        connectionId: input.connectionId,
        externalItemId: input.externalItemId,
      },
    },
    select: { productId: true },
  });
  if (existing?.productId) return existing.productId;

  const sku = input.sku?.trim();
  const barcode = input.barcode?.trim();
  if (barcode) {
    const byBarcode = await db.product.findFirst({
      where: { barcode, catalogActive: true },
      select: { id: true },
    });
    if (byBarcode) return byBarcode.id;
  }
  if (sku) {
    const byId = await db.product.findFirst({
      where: { id: sku, catalogActive: true },
      select: { id: true },
    });
    if (byId) return byId.id;
    const byBarcodeSku = await db.product.findFirst({
      where: { barcode: sku, catalogActive: true },
      select: { id: true },
    });
    if (byBarcodeSku) return byBarcodeSku.id;
  }
  return null;
}

export async function upsertUnmatchedItem(
  db: Prisma.TransactionClient,
  input: {
    connectionId: string;
    externalItemId: string;
    name: string;
    sku: string | null;
    productId: string | null;
  }
): Promise<void> {
  await db.posItemMatch.upsert({
    where: {
      connectionId_externalItemId: {
        connectionId: input.connectionId,
        externalItemId: input.externalItemId,
      },
    },
    create: {
      connectionId: input.connectionId,
      externalItemId: input.externalItemId,
      externalName: input.name,
      externalSku: input.sku,
      productId: input.productId,
    },
    update: {
      externalName: input.name,
      externalSku: input.sku,
      ...(input.productId ? { productId: input.productId } : {}),
    },
  });
}