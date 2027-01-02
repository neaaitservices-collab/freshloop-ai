import { prisma } from '@/lib/db/prisma';
import { invalidateInventoryCaches } from '@/lib/domains/inventory/inventoryCache';
import { isMissingPosItemMatchBundleColumn } from '@/lib/domains/pos/posItemMatchBundle';

function isBarcodeUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: string }).code === 'P2002'
  );
}

export async function approvePosItemMatch(input: {
  matchId: string;
  connectionId: string;
  productId?: string;
  bundleId?: string;
  posBarcode?: string | null;
  storeId?: string;
}): Promise<{ barcodeConflict: boolean }> {
  const hasProduct = Boolean(input.productId?.trim());
  const hasBundle = Boolean(input.bundleId?.trim());
  if (hasProduct === hasBundle) {
    throw new Error('Send exactly one of productId or bundleId.');
  }

  const connection = await prisma.posConnection.findFirst({
    where: { id: input.connectionId },
    select: { id: true, storeId: true },
  });
  if (!connection) {
    throw new Error('Square connection not found.');
  }
  if (input.storeId && input.storeId !== connection.storeId) {
    throw new Error('This Square connection belongs to another store.');
  }

  if (hasBundle) {
    const bundleId = input.bundleId!.trim();
    const bundle = await prisma.bundle.findFirst({
      where: { id: bundleId },
      select: {
        id: true,
        isActive: true,
        items: {
          select: {
            productId: true,
            product: { select: { id: true, catalogActive: true, mergedIntoId: true } },
          },
        },
      },
    });
    if (!bundle) {
      throw new Error('Bundle not found.');
    }
    if (!bundle.isActive) {
      throw new Error('Bundle is inactive.');
    }
    if (bundle.items.length === 0) {
      throw new Error('Bundle has no component items.');
    }
    for (const item of bundle.items) {
      if (!item.product.catalogActive || item.product.mergedIntoId) {
        throw new Error('Every bundle component must be an active catalog product.');
      }
    }

    try {
      await prisma.posItemMatch.update({
        where: { id: input.matchId },
        data: { productId: null, bundleId: bundle.id },
        select: { id: true },
      });
    } catch (error) {
      if (isMissingPosItemMatchBundleColumn(error)) {
        throw new Error('Bundle matching needs the FreshLoop POS bundle migration.');
      }
      throw error;
    }
    invalidateInventoryCaches();
    return { barcodeConflict: false };
  }

  const product = await prisma.product.findFirst({
    where: { id: input.productId, catalogActive: true, mergedIntoId: null },
    select: { id: true, barcode: true },
  });
  if (!product) {
    throw new Error('Product not found.');
  }

  let barcodeConflict = false;
  const candidate = input.posBarcode?.trim().slice(0, 64) || null;
  if (candidate && !product.barcode?.trim()) {
    try {
      await prisma.product.update({
        where: { id: product.id },
        data: { barcode: candidate },
      });
    } catch (error) {
      if (isBarcodeUniqueViolation(error)) {
        barcodeConflict = true;
      } else {
        throw error;
      }
    }
  }

  try {
    await prisma.posItemMatch.update({
      where: { id: input.matchId },
      data: { productId: product.id, bundleId: null },
      select: { id: true },
    });
  } catch (error) {
    if (!isMissingPosItemMatchBundleColumn(error)) throw error;
    await prisma.posItemMatch.update({
      where: { id: input.matchId },
      data: { productId: product.id },
      select: { id: true },
    });
  }

  if (!barcodeConflict) {
    invalidateInventoryCaches();
  }
  return { barcodeConflict };
}
