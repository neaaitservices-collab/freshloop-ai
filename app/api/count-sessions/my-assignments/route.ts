import { NextResponse } from 'next/server';
import { authErrorResponse } from '@/lib/auth/http';
import { requireOperationalStaff } from '@/lib/auth/guardRoute';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import { listAssignedDraftSessions } from '@/lib/domains/inventory/countSessions/countSessionAssignment';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const actor = await requireOperationalStaff();
    const sessions = await listAssignedDraftSessions({
      actorId: actor.id,
      role: actor.role,
      extraRoles: actor.extraRoles ?? [],
    });
    return NextResponse.json({ success: true, sessions });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Could not load assigned counts.');
  }
}