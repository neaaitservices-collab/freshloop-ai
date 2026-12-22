import { NextRequest, NextResponse } from 'next/server';
import { authErrorResponse } from '@/lib/auth/http';
import { requireInventoryManagerStaff } from '@/lib/auth/guardRoute';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import { startCountFromRequest } from '@/lib/domains/inventory/countSessions/countRequests';
import { parseJsonBody } from '@/lib/security/parseJsonBody';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';
import {
  countRequestIdParamSchema,
  countRequestStartSchema,
} from '@/lib/security/schemas/countRequests';

export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, context: RouteContext) {
  try {
    const actor = await requireInventoryManagerStaff();
    const limited = assertMutationRateLimit(actor.id, 'count-request-start', 40);
    if (limited) return limited;
    const { id } = await context.params;
    const requestId = countRequestIdParamSchema.parse(id);
    const body = await parseJsonBody(req, countRequestStartSchema);
    const session = await startCountFromRequest({
      actorId: actor.id,
      requestId,
      scopeDepartment: body.scopeDepartment ?? null,
    });
    return NextResponse.json({ success: true, session });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Could not start count from request.');
  }
}