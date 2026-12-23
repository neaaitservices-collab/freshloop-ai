import { NextResponse } from 'next/server';
import { requireAdminStaff } from '@/lib/auth/guardRoute';
import { posStoreIdForAdminRequest } from '@/lib/domains/pos/operationalPosStore';
import { prisma } from '@/lib/db/prisma';
import {
  clearSquareConnection,
  getStoreSquareConnection,
  readConnectionTokens,
} from '@/lib/domains/pos/connections';
import { createSquareAdapter } from '@/lib/domains/pos/square/adapter';
import { handleApiRouteError } from '@/lib/domains/ai/apiError';

export const dynamic = 'force-dynamic';

export async function POST() {
  try {
    await requireAdminStaff();
    const storeId = await posStoreIdForAdminRequest();
    const connection = await getStoreSquareConnection(storeId);
    if (connection?.encryptedAccessToken) {
      try {
        const tokens = readConnectionTokens(connection);
        const adapter = createSquareAdapter({
          accessToken: tokens.accessToken,
          refreshToken: tokens.refreshToken,
          storeId,
          resolveProduct: async () => null,
        });
        await adapter.revokeConnection();
      } catch {
        // Best-effort revoke; still clear local tokens.
      }
    }
    await clearSquareConnection(storeId);
    return NextResponse.json({ success: true });
  } catch (error) {
    return handleApiRouteError('POST /api/admin/pos/square/disconnect', error, 'Disconnect failed.');
  }
}