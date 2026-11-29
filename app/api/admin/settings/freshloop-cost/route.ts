import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import { readFreshloopMonthlyCostUsd, saveFreshloopMonthlyCostUsd } from '@/lib/domains/stats/freshloopCostSetting';
import { authErrorResponse } from '@/lib/auth/http';
import { requireAdminStaff } from '@/lib/auth/guardRoute';
import { numericInput } from '@/lib/security/numericInput';
import { parseJsonBody } from '@/lib/security/parseJsonBody';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';

const bodySchema = z.object({
  monthlyCostUsd: numericInput(z.number().finite().min(0).max(1_000_000)),
});

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await requireAdminStaff();
    const monthlyCostUsd = await readFreshloopMonthlyCostUsd();
    return NextResponse.json({ success: true, monthlyCostUsd });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'FreshLoop cost could not be loaded.');
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const actor = await requireAdminStaff();
    const limited = assertMutationRateLimit(actor.id, 'freshloop-cost', 20);
    if (limited) return limited;

    const body = await parseJsonBody(req, bodySchema);
    const saved = await saveFreshloopMonthlyCostUsd(body.monthlyCostUsd);
    return NextResponse.json({ success: true, ...saved });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    const message = error instanceof Error ? error.message : 'FreshLoop cost could not be saved.';
    return NextResponse.json({ success: false, error: message }, { status: 400 });
  }
}