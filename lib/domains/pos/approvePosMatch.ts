import { prisma } from '@/lib/db/prisma';
import { invalidateInventoryCaches } from '@/lib/domains/inventory/inventoryCache';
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
  productId: string;
  posBarcode?: string | null;
}): Promise<{ barcodeConflict: boolean }> {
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

  await prisma.posItemMatch.update({
    where: { id: input.matchId },
    data: { productId: product.id },
  });

  if (!barcodeConflict) {
    invalidateInventoryCaches();
  }
  return { barcodeConflict };
}