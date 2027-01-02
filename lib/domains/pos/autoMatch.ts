import type { Prisma, PrismaClient } from '@prisma/client';
import { pickExternalName } from '@/lib/domains/pos/externalName';
import {
  isMissingPosItemMatchBundleColumn,
  readPosItemMatchLink,
} from '@/lib/domains/pos/posItemMatchBundle';

export async function resolveProductForExternalItem(
  db: Prisma.TransactionClient | PrismaClient,
  input: {
    connectionId: string;
    externalItemId: string;
    sku: string | null;
    barcode: string | null;
  }
): Promise<string | null> {
  const existing = await readPosItemMatchLink(db, {
    connectionId: input.connectionId,
    externalItemId: input.externalItemId,
  });
  if (existing?.bundleId) return null;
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

/** Exact SKU match only. Never auto-approves; callers surface this as a suggestion. */
export async function suggestBundleForExternalSku(
  db: Prisma.TransactionClient | PrismaClient,
  sku: string | null
): Promise<{ bundleId: string; name: string; componentCount: number } | null> {
  const trimmed = sku?.trim();
  if (!trimmed) return null;
  const bundle = await db.bundle.findFirst({
    where: { bundleSku: trimmed, isActive: true },
    select: { id: true, name: true, _count: { select: { items: true } } },
  });
  if (!bundle) return null;
  return { bundleId: bundle.id, name: bundle.name, componentCount: bundle._count.items };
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
  const existingLink = await readPosItemMatchLink(db, {
    connectionId: input.connectionId,
    externalItemId: input.externalItemId,
  });
  const existing = await db.posItemMatch.findUnique({
    where: {
      connectionId_externalItemId: {
        connectionId: input.connectionId,
        externalItemId: input.externalItemId,
      },
    },
    select: { externalName: true },
  });
  const externalName = existing
    ? pickExternalName({
        incoming: input.name,
        existing: existing.externalName,
        externalItemId: input.externalItemId,
      })
    : input.name;

  const keepBundle = Boolean(existingLink?.bundleId);
  const productId = keepBundle ? null : input.productId;

  try {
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
        externalName,
        externalSku: input.sku,
        productId,
      },
      update: {
        externalName,
        externalSku: input.sku,
        ...(productId && !keepBundle ? { productId } : {}),
      },
      select: { id: true },
    });
  } catch (error) {
    if (!isMissingPosItemMatchBundleColumn(error)) throw error;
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
        externalName,
        externalSku: input.sku,
        productId: input.productId,
      },
      update: {
        externalName,
        externalSku: input.sku,
        ...(input.productId ? { productId: input.productId } : {}),
      },
      select: { id: true },
    });
  }
}
