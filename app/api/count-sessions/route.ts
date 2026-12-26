import { NextRequest, NextResponse } from 'next/server';
import { authErrorResponse } from '@/lib/auth/http';
import { requireInventoryManagerStaff, requireOperationalStaff } from '@/lib/auth/guardRoute';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import {
  createCountSession,
  listCountSessions,
} from '@/lib/domains/inventory/countSessions/countSessions';
import { parseJsonBody } from '@/lib/security/parseJsonBody';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';
import { summaryForViewer } from '@/lib/domains/inventory/countSessions/countSessionAssignment';
import { countSessionCreateSchema } from '@/lib/security/schemas/countSessions';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const actor = await requireOperationalStaff();
    const sessions = await listCountSessions(40, {
      actorId: actor.id,
      role: actor.role,
      extraRoles: actor.extraRoles ?? [],
    }).then((rows) =>
      rows.map((row) =>
        summaryForViewer(row, {
          actorId: actor.id,
          role: actor.role,
          extraRoles: actor.extraRoles ?? [],
        })
      )
    );
    return NextResponse.json({ success: true, sessions });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Could not load count sessions.');
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await requireInventoryManagerStaff();
    const limited = assertMutationRateLimit(actor.id, 'count-session-create', 20);
    if (limited) return limited;
    const body = await parseJsonBody(req, countSessionCreateSchema);
    const session = await createCountSession({
      actorId: actor.id,
      scopeLocation: body.scopeLocation ?? null,
      scopeDepartment: body.scopeDepartment ?? null,
      assignedStaffIds: body.assignedStaffIds,
    });
    return NextResponse.json({ success: true, session });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Could not start count session.');
  }
}