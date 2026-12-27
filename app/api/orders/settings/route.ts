import { NextRequest, NextResponse } from 'next/server';
import { authErrorResponse } from '@/lib/auth/http';
import { requireInventoryManagerStaff } from '@/lib/auth/guardRoute';
import { apiError, apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import { prisma } from '@/lib/db/prisma';
import {
  CODE_DEFAULT_ORDERING_SETTINGS,
  getEffectiveOrderingSettingsForStore,
  getGlobalOrderingSettingsResponse,
  getOperationalOrderingSettings,
  getResolvedGlobalOrderingSettings,
  orderingSettingsPermissions,
  patchOrderingSettings,
} from '@/lib/domains/orders/orderingSettings';
import { getOperationalStoreForRequest } from '@/lib/domains/stores/operationalStoreScope';
import { parseJsonBody } from '@/lib/security/parseJsonBody';
import { orderingSettingsPatchSchema } from '@/lib/security/schemas/orderingSettings';
import { NO_STORE_HEADERS } from '@/lib/domains/http/noStoreHeaders';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const actor = await requireInventoryManagerStaff();
    const scope = await getOperationalStoreForRequest();
    const view = req.nextUrl.searchParams.get('view')?.trim();
    const requestedStoreId = req.nextUrl.searchParams.get('storeId')?.trim() || scope.storeId;
    const staffUser = await prisma.user.findUnique({
      where: { id: actor.id },
      select: { storeId: true },
    });
    const perms = orderingSettingsPermissions({
      role: actor.role,
      staffStoreId: staffUser?.storeId ?? scope.storeId,
      defaultStoreId: scope.defaultStoreId,
      targetStoreId: requestedStoreId,
    });
    if (view !== 'defaults') {
      if (perms.allowedStoreIds !== 'all') {
        if (
          perms.allowedStoreIds.length === 0 ||
          !perms.allowedStoreIds.includes(requestedStoreId)
        ) {
          return apiError('Forbidden', 403);
        }
      }
    }

    const effective =
      view === 'defaults'
        ? await getGlobalOrderingSettingsResponse()
        : await getEffectiveOrderingSettingsForStore(requestedStoreId);
    const stores =
      perms.allowedStoreIds === 'all'
        ? await prisma.store.findMany({
            select: { id: true, name: true },
            orderBy: { name: 'asc' },
          })
        : await prisma.store.findMany({
            where: { id: { in: perms.allowedStoreIds } },
            select: { id: true, name: true },
            orderBy: { name: 'asc' },
          });

    return NextResponse.json(
      {
        success: true,
        codeDefaults: CODE_DEFAULT_ORDERING_SETTINGS,
        globalDefaults: await getResolvedGlobalOrderingSettings(),
        effective,
        operational: await getOperationalOrderingSettings(),
        stores,
        permissions: perms,
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    const status =
      typeof error === 'object' &&
      error !== null &&
      'statusCode' in error &&
      typeof (error as { statusCode?: unknown }).statusCode === 'number'
        ? (error as { statusCode: number }).statusCode
        : 500;
    if (status === 403) return apiError('Forbidden', 403);
    return apiErrorFromUnknown(error, 'Ordering settings could not be loaded.');
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const actor = await requireInventoryManagerStaff();
    const input = await parseJsonBody(req, orderingSettingsPatchSchema);
    const staffUser = await prisma.user.findUnique({
      where: { id: actor.id },
      select: { storeId: true },
    });
    const scope = await getOperationalStoreForRequest();
    await patchOrderingSettings(
      { id: actor.id, role: actor.role, staffStoreId: staffUser?.storeId ?? scope.storeId },
      input
    );
    const targetStoreId =
      input.scope === 'store' && input.targetStoreId ? input.targetStoreId.trim() : scope.storeId;
    const effective = await getEffectiveOrderingSettingsForStore(targetStoreId);
    return NextResponse.json({ success: true, effective }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    const status =
      typeof error === 'object' &&
      error !== null &&
      'statusCode' in error &&
      typeof (error as { statusCode?: unknown }).statusCode === 'number'
        ? (error as { statusCode: number }).statusCode
        : 500;
    if (status === 403) return apiError('Forbidden', 403);
    if (status === 404) return apiError('Store not found.', 404);
    if (status === 400) {
      const message = error instanceof Error ? error.message : 'Invalid request.';
      return apiError(message, 400);
    }
    return apiErrorFromUnknown(error, 'Ordering settings could not be saved.');
  }
}