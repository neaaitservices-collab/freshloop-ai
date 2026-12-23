import { NextRequest, NextResponse } from 'next/server';
import { authErrorResponse } from '@/lib/auth/http';
import { requireInventoryManagerStaff } from '@/lib/auth/guardRoute';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import { loadUnexplainedLossReport, lossReportRange } from '@/lib/domains/inventory/countSessions/lossReport';
import { getOperationalStoreForRequest } from '@/lib/domains/stores/operationalStoreScope';
import { torontoRange } from '@/lib/domains/stats/storeTime';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const querySchema = z.object({
  range: z.enum(['today', '7d', '30d', '90d', 'mtd', 'custom']).default('30d'),
  from: z.string().optional(),
  to: z.string().optional(),
});

export async function GET(req: NextRequest) {
  try {
    await requireInventoryManagerStaff();
    const parsed = querySchema.parse({
      range: req.nextUrl.searchParams.get('range') ?? '30d',
      from: req.nextUrl.searchParams.get('from') ?? undefined,
      to: req.nextUrl.searchParams.get('to') ?? undefined,
    });
    const key = parsed.range;
    const range =
      key === 'custom' && parsed.from && parsed.to
        ? torontoRange(parsed.from, parsed.to)
        : lossReportRange(key);
    const operationalScope = await getOperationalStoreForRequest();
    const report = await loadUnexplainedLossReport(range, operationalScope);
    return NextResponse.json({ success: true, report });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Could not load loss report.');
  }
}