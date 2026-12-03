import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import { laborHoursEditAllowed, laborWeekStartError, parseLaborHours } from '@/lib/domains/executive/laborHours';
import {
  defaultLaborRateCents,
  loadLaborWeekEntries,
  recentLaborWeekStarts,
  resolveStoreIdForLabor,
  upsertStoreLaborWeek,
} from '@/lib/domains/executive/storeLaborWeeks';
import { authErrorResponse } from '@/lib/auth/http';
import { requireManagerStaff } from '@/lib/auth/guardRoute';
import { parseJsonBody } from '@/lib/security/parseJsonBody';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';

const saveBody = z.object({
  weekStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  hoursSaved: z.union([z.number(), z.string()]),
});

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const actor = await requireManagerStaff();
    if (!laborHoursEditAllowed(actor.role)) {
      return NextResponse.json({ success: false, error: 'Forbidden.' }, { status: 403 });
    }
    const storeId = await resolveStoreIdForLabor();
    const weeks = recentLaborWeekStarts();
    const entries = await loadLaborWeekEntries(storeId, weeks);
    return NextResponse.json({
      success: true,
      weeks: weeks.map((weekStart) => ({
        weekStart,
        hoursSaved: entries.get(weekStart)?.hoursSaved ?? null,
        hourlyRateCents: entries.get(weekStart)?.hourlyRateCents ?? null,
      })),
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Labor weeks could not be loaded.');
  }
}

export async function PUT(req: NextRequest) {
  try {
    const actor = await requireManagerStaff();
    if (!laborHoursEditAllowed(actor.role)) {
      return NextResponse.json({ success: false, error: 'Forbidden.' }, { status: 403 });
    }
    const limited = assertMutationRateLimit(actor.id, 'labor-weeks', 40);
    if (limited) return limited;

    const body = await parseJsonBody(req, saveBody);
    const weekError = laborWeekStartError(body.weekStart);
    if (weekError) {
      return NextResponse.json({ success: false, error: weekError }, { status: 400 });
    }
    const hours = parseLaborHours(body.hoursSaved);
    if (!hours.ok) {
      return NextResponse.json({ success: false, error: hours.error }, { status: 400 });
    }
    const storeId = await resolveStoreIdForLabor();
    const hourlyRateCents = await defaultLaborRateCents();
    const saved = await upsertStoreLaborWeek({
      storeId,
      weekStart: body.weekStart,
      hoursSaved: hours.hours,
      hourlyRateCents,
      createdById: actor.id,
    });
    return NextResponse.json({ success: true, week: saved });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Labor week could not be saved.');
  }
}