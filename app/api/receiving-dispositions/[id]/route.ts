import { NextRequest, NextResponse } from 'next/server';
import { listPendingVendorCredits, resolveVendorCredit } from '@/lib/domains/receiving/receivingDisposition';
import { authErrorResponse } from '@/lib/auth/http';
import { requireInventoryManagerStaff } from '@/lib/auth/guardRoute';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';
import { receivingDispositionIdSchema } from '@/lib/security/schemas/receivingDisposition';

export const dynamic = 'force-dynamic';

export async function PATCH(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireInventoryManagerStaff();
    const limited = assertMutationRateLimit(actor.id, 'receiving-dispositions-resolve', 40);
    if (limited) return limited;

    const { id: rawId } = await context.params;
    const id = receivingDispositionIdSchema.parse(rawId);
    const row = await resolveVendorCredit(id);
    if (!row) {
      return NextResponse.json({ success: false, error: 'Credit line not found.' }, { status: 404 });
    }
    const pendingCredits = await listPendingVendorCredits();
    return NextResponse.json({ success: true, disposition: row, pendingCredits });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Could not update credit line.');
  }
}
