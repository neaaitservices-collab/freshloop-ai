import { NextRequest, NextResponse } from 'next/server';
import { requireInventoryManagerStaff } from '@/lib/auth/guardRoute';
import { authErrorResponse } from '@/lib/auth/http';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import { listOpenInventoryLots, setInventoryLotExpiration } from '@/lib/domains/inventory/stock';
import { prisma } from '@/lib/db/prisma';
import { getOperationalStoreForRequest } from '@/lib/domains/stores/operationalStoreScope';
import { listOperationalOpenInventoryLots } from '@/lib/domains/stores/operationalStockLevels';
import { productIdSchema } from '@/lib/security/schemas/common';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const patchSchema = z.object({
  productId: productIdSchema,
  lotId: z.string().uuid(),
  expirationDate: z.union([z.string().datetime(), z.literal(''), z.null()]),
});

export async function GET(req: NextRequest) {
  try {
    await requireInventoryManagerStaff();
    const productId = productIdSchema.parse(req.nextUrl.searchParams.get('productId')?.trim() ?? '');
    const scope = await getOperationalStoreForRequest();
    const lots = scope.multiStore
      ? await listOperationalOpenInventoryLots(scope, productId)
      : await listOpenInventoryLots(productId);
    return NextResponse.json({ success: true, lots });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Open lots could not be loaded.');
  }
}

function lotBelongsToOperationalStore(
  lotStoreId: string | null,
  operationalStore: Awaited<ReturnType<typeof getOperationalStoreForRequest>>
): boolean {
  if (!operationalStore.multiStore) return true;
  if (lotStoreId === null) return operationalStore.isDefaultStore;
  return lotStoreId === operationalStore.storeId;
}

export async function PATCH(req: NextRequest) {
  try {
    await requireInventoryManagerStaff();
    const body = patchSchema.parse(await req.json());
    const operationalStore = await getOperationalStoreForRequest();
    if (operationalStore.multiStore) {
      const lot = await prisma.inventoryLot.findFirst({
        where: { id: body.lotId, productId: body.productId },
        select: { storeId: true },
      });
      if (!lot || !lotBelongsToOperationalStore(lot.storeId, operationalStore)) {
        return NextResponse.json({ success: false, error: 'Lot not found.' }, { status: 404 });
      }
    }
    await setInventoryLotExpiration({
      lotId: body.lotId,
      productId: body.productId,
      expirationDate: body.expirationDate,
    });
    const lots = operationalStore.multiStore
      ? await listOperationalOpenInventoryLots(operationalStore, body.productId)
      : await listOpenInventoryLots(body.productId);
    return NextResponse.json({ success: true, lots });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Lot expiration could not be saved.');
  }
}