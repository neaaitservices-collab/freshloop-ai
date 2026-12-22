import { NextRequest, NextResponse } from 'next/server';
import { authErrorResponse } from '@/lib/auth/http';
import { requireInventoryManagerStaff } from '@/lib/auth/guardRoute';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import { getCountSessionReview } from '@/lib/domains/inventory/countSessions/countSessions';
import { countSessionIdSchema } from '@/lib/security/schemas/countSessions';

export const dynamic = 'force-dynamic';

type RouteParams = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: RouteParams) {
  try {
    await requireInventoryManagerStaff();
    const { id } = await params;
    const sessionId = countSessionIdSchema.parse(id);
    const review = await getCountSessionReview(sessionId);
    return NextResponse.json({ success: true, ...review });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Could not load count review.');
  }
}