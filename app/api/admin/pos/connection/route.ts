import { NextRequest, NextResponse } from 'next/server';
import { requireAdminStaff } from '@/lib/auth/guardRoute';
import { updateSalesSyncFrom } from '@/lib/domains/pos/connections';
import { getCallerSquareConnection } from '@/lib/domains/pos/connections';
import { handleApiRouteError } from '@/lib/domains/ai/apiError';
import { parseJsonBody } from '@/lib/security/parseJsonBody';
import { posSalesSyncFromBodySchema } from '@/lib/security/schemas/posConnector';

export const dynamic = 'force-dynamic';

export async function PATCH(req: NextRequest) {
  try {
    await requireAdminStaff();
    const connection = await getCallerSquareConnection();
    if (!connection) {
      return NextResponse.json({ success: false, error: 'Square is not connected.' }, { status: 400 });
    }
    const body = await parseJsonBody(req, posSalesSyncFromBodySchema);
    const updated = await updateSalesSyncFrom(connection.id, new Date(body.salesSyncFrom));
    return NextResponse.json({
      success: true,
      salesSyncFrom: updated.salesSyncFrom?.toISOString() ?? null,
    });
  } catch (error) {
    return handleApiRouteError(
      'PATCH /api/admin/pos/connection',
      error,
      'Could not update sales sync start date.'
    );
  }
}