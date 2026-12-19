import { NextRequest, NextResponse } from 'next/server';
import { authErrorResponse } from '@/lib/auth/http';
import { requireOperationalStaff } from '@/lib/auth/guardRoute';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import { listCountSessionProducts } from '@/lib/domains/inventory/countSessions/countSessionProducts';
import { countSessionIdSchema } from '@/lib/security/schemas/countSessions';

export const dynamic = 'force-dynamic';

type RouteParams = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: RouteParams) {
  try {
    await requireOperationalStaff();
    const { id } = await params;
    const sessionId = countSessionIdSchema.parse(id);
    const products = await listCountSessionProducts(sessionId);
    return NextResponse.json({ success: true, products });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Could not load count products.');
  }
}