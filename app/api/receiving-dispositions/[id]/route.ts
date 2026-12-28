import { NextRequest, NextResponse } from 'next/server';
import { listPendingVendorCredits, resolveVendorCredit } from '@/lib/domains/receiving/receivingDisposition';
import { authErrorResponse } from '@/lib/auth/http';
import { requireInventoryManagerStaff } from '@/lib/auth/guardRoute';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';
import {
  receivingDispositionIdSchema,
  receivingDispositionResolveBodySchema,
} from '@/lib/security/schemas/receivingDisposition';

export const dynamic = 'force-dynamic';

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireInventoryManagerStaff();
    const limited = assertMutationRateLimit(actor.id, 'receiving-dispositions-resolve', 40);
    if (limited) return limited;

    const { id: rawId } = await context.params;
    const id = receivingDispositionIdSchema.parse(rawId);
    let creditReason: string | undefined;
    const raw = await req.text();
    if (raw.trim()) {
      const body = receivingDispositionResolveBodySchema.parse(JSON.parse(raw));
      creditReason = body.creditReason;
    }
    const row = await resolveVendorCredit(id, undefined, creditReason);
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
