import { NextRequest, NextResponse } from 'next/server';
import { authErrorResponse } from '@/lib/auth/http';
import { requireInventoryManagerStaff } from '@/lib/auth/guardRoute';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import { updateCountLineReview } from '@/lib/domains/inventory/countSessions/countSessions';
import { parseJsonBody } from '@/lib/security/parseJsonBody';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';
import { countLineReviewSchema, countSessionIdSchema } from '@/lib/security/schemas/countSessions';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

type RouteParams = { params: Promise<{ id: string; lineId: string }> };

export async function PATCH(req: NextRequest, { params }: RouteParams) {
  try {
    const actor = await requireInventoryManagerStaff();
    const limited = assertMutationRateLimit(actor.id, 'count-line-review', 60);
    if (limited) return limited;
    const { id, lineId } = await params;
    const sessionId = countSessionIdSchema.parse(id);
    const parsedLineId = z.string().trim().min(1).max(128).parse(lineId);
    const body = await parseJsonBody(req, countLineReviewSchema);
    const line = await updateCountLineReview({
      sessionId,
      lineId: parsedLineId,
      reasonCode: body.reasonCode,
      reasonNote: body.reasonNote,
      recountRequested: body.recountRequested,
    });
    return NextResponse.json({ success: true, line });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Could not update count line.');
  }
}