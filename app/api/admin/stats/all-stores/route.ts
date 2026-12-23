import { NextRequest, NextResponse } from 'next/server';
import { authErrorResponse } from '@/lib/auth/http';
import { requireAdminStaff } from '@/lib/auth/guardRoute';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import { loadAllStoresRollup } from '@/lib/domains/stats/allStoresRollup';
import { NO_STORE_HEADERS } from '@/lib/domains/http/noStoreHeaders';
import { statsRangeQuerySchema } from '@/lib/security/schemas/statsRange';
import { presetRange, torontoRange } from '@/lib/domains/stats/storeTime';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    await requireAdminStaff();
    const parsed = statsRangeQuerySchema.safeParse({
      preset: req.nextUrl.searchParams.get('preset') ?? undefined,
      from: req.nextUrl.searchParams.get('from') ?? undefined,
      to: req.nextUrl.searchParams.get('to') ?? undefined,
    });
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.issues[0]?.message ?? 'Invalid date range.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }
    const bounds = parsed.data.preset
      ? presetRange(parsed.data.preset)
      : parsed.data.from && parsed.data.to
        ? { from: parsed.data.from, to: parsed.data.to }
        : null;
    if (!bounds) {
      return NextResponse.json(
        { success: false, error: 'Choose a date range.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }
    const range = torontoRange(bounds.from, bounds.to);
    const rollup = await loadAllStoresRollup(range);
    return NextResponse.json(
      { success: true, stores: rollup.stores, total: rollup.total },
      { headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'All-stores stats could not be read.');
  }
}