import { NextRequest, NextResponse } from 'next/server';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import { authErrorResponse } from '@/lib/auth/http';
import { requireAdminStaff } from '@/lib/auth/guardRoute';
import { parseFreshLoopMonthlyCost } from '@/lib/domains/executive/freshLoopMoney';
import { saveFreshLoopMonthlyCost } from '@/lib/domains/stats/freshLoopCostStore';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';

export const dynamic = 'force-dynamic';

export async function PATCH(req: NextRequest) {
  try {
    const actor = await requireAdminStaff();
    const limited = assertMutationRateLimit(actor.id, 'roi-monthly-cost', 20);
    if (limited) return limited;

    const body: unknown = await req.json();
    const monthlyCost =
      body && typeof body === 'object' ? (body as Record<string, unknown>).monthlyCost : undefined;
    const parsed = parseFreshLoopMonthlyCost(monthlyCost);
    if (!parsed.ok) {
      return NextResponse.json({ success: false, error: parsed.error }, { status: 400 });
    }
    const saved = await saveFreshLoopMonthlyCost(parsed.cost);
    return NextResponse.json({ success: true, monthlyCost: saved });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Monthly cost could not be saved.');
  }
}
