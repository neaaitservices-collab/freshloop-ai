import { NextRequest, NextResponse } from 'next/server';
import { authErrorResponse } from '@/lib/auth/http';
import { requireInventoryManagerStaff } from '@/lib/auth/guardRoute';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import { cancelCountRequest } from '@/lib/domains/inventory/countSessions/countRequests';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';
import { countRequestIdParamSchema } from '@/lib/security/schemas/countRequests';

export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(_req: NextRequest, context: RouteContext) {
  try {
    const actor = await requireInventoryManagerStaff();
    const limited = assertMutationRateLimit(actor.id, 'count-request-cancel', 40);
    if (limited) return limited;
    const { id } = await context.params;
    const requestId = countRequestIdParamSchema.parse(id);
    const requestRow = await cancelCountRequest({ requestId, actorId: actor.id });
    return NextResponse.json({ success: true, request: requestRow });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Could not cancel count request.');
  }
}