import { NextRequest, NextResponse } from 'next/server';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import { authErrorResponse } from '@/lib/auth/http';
import { requireInventoryManagerStaff } from '@/lib/auth/guardRoute';
import { runSupplierActivity } from '@/lib/domains/suppliers/supplierActivity';
import { supplierActivityDb } from '@/lib/domains/suppliers/supplierActivityStore';
import { parseJsonBody } from '@/lib/security/parseJsonBody';
import { patchActivitySchema } from '@/lib/security/schemas/supplierActivity';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';

export const dynamic = 'force-dynamic';

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string; activityId: string }> }
) {
  try {
    const actor = await requireInventoryManagerStaff();
    const limited = assertMutationRateLimit(actor.id, 'supplier-activity-receive', 60);
    if (limited) return limited;
    const { id, activityId } = await context.params;
    const body = await parseJsonBody(req, patchActivitySchema);
    const action = 'resolved' in body ? ('resolve' as const) : ('receive' as const);
    const result = await runSupplierActivity({
      actor,
      supplierId: id,
      activityId,
      action,
      body,
      db: supplierActivityDb,
    });
    return NextResponse.json(result.body, { status: result.status });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Activity could not be updated.');
  }
}