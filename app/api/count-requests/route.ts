import { NextRequest, NextResponse } from 'next/server';
import { authErrorResponse } from '@/lib/auth/http';
import { requireInventoryManagerStaff } from '@/lib/auth/guardRoute';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import {
  createCountRequest,
  listCountRequests,
} from '@/lib/domains/inventory/countSessions/countRequests';
import { parseJsonBody } from '@/lib/security/parseJsonBody';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';
import { countRequestCreateSchema } from '@/lib/security/schemas/countRequests';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await requireInventoryManagerStaff();
    const requests = await listCountRequests();
    return NextResponse.json({ success: true, requests });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Could not load count requests.');
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await requireInventoryManagerStaff();
    const limited = assertMutationRateLimit(actor.id, 'count-request-create', 20);
    if (limited) return limited;
    const body = await parseJsonBody(req, countRequestCreateSchema);
    const requestRow = await createCountRequest({
      actorId: actor.id,
      dueDate: body.dueDate,
      scope: body.scope,
      departments: body.scope === 'DEPARTMENTS' ? body.departments : undefined,
      assignedStaffIds: body.assignedStaffIds,
      note: body.note ?? null,
    });
    return NextResponse.json({ success: true, request: requestRow });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Could not create count request.');
  }
}