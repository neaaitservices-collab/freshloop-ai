import { NextRequest, NextResponse } from 'next/server';
import { authErrorResponse } from '@/lib/auth/http';
import { requireManagerStaff, requireOperationalStaff } from '@/lib/auth/guardRoute';
import { isManager } from '@/lib/utils/roles';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import {
  approveCountSession,
  deleteCountSession,
  getCountSessionDetail,
  submitCountSession,
} from '@/lib/domains/inventory/countSessions/countSessions';
import {
  assertCountSessionAccessById,
  assignCountSessionStaff,
  summaryForViewer,
} from '@/lib/domains/inventory/countSessions/countSessionAssignment';
import { parseJsonBody } from '@/lib/security/parseJsonBody';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';
import { countAssignStaffSchema, countSessionIdSchema } from '@/lib/security/schemas/countSessions';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const actionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('submit') }).strict(),
  z.object({ action: z.literal('approve') }).strict(),
  countAssignStaffSchema,
]);

type RouteParams = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: RouteParams) {
  try {
    const actor = await requireOperationalStaff();
    const { id } = await params;
    const sessionId = countSessionIdSchema.parse(id);
    if (!isManager(actor.role)) {
      await assertCountSessionAccessById({
        sessionId,
        actorId: actor.id,
        role: actor.role,
      });
    }
    const hideExpected = !isManager(actor.role);
    const detail = await getCountSessionDetail({ sessionId, hideExpected });
    return NextResponse.json({
      success: true,
      session: summaryForViewer(detail.session, { actorId: actor.id, role: actor.role }),
      lines: detail.lines,
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Could not load count session.');
  }
}

export async function PATCH(req: NextRequest, { params }: RouteParams) {
  try {
    const actor = await requireOperationalStaff();
    const { id } = await params;
    const sessionId = countSessionIdSchema.parse(id);
    const body = await parseJsonBody(req, actionSchema);
    if (body.action === 'assign') {
      const managerActor = await requireManagerStaff();
      const limited = assertMutationRateLimit(managerActor.id, 'count-session-assign', 30);
      if (limited) return limited;
      const session = await assignCountSessionStaff({
        sessionId,
        assignedStaffIds: body.assignedStaffIds,
      });
      return NextResponse.json({ success: true, session });
    }
    if (body.action === 'submit') {
      if (!isManager(actor.role)) {
        await assertCountSessionAccessById({
          sessionId,
          actorId: actor.id,
          role: actor.role,
        });
      }
      const limited = assertMutationRateLimit(actor.id, 'count-session-submit', 30);
      if (limited) return limited;
      const session = await submitCountSession({ sessionId, actorId: actor.id });
      return NextResponse.json({
        success: true,
        session: summaryForViewer(session, { actorId: actor.id, role: actor.role }),
      });
    }
    const managerActor = await requireManagerStaff();
    const limited = assertMutationRateLimit(managerActor.id, 'count-session-submit', 30);
    if (limited) return limited;
    const result = await approveCountSession({ sessionId, actorId: managerActor.id });
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Could not update count session.');
  }
}

export async function DELETE(_req: NextRequest, { params }: RouteParams) {
  try {
    const actor = await requireManagerStaff();
    const limited = assertMutationRateLimit(actor.id, 'count-session-delete', 20);
    if (limited) return limited;
    const { id } = await params;
    const sessionId = countSessionIdSchema.parse(id);
    await deleteCountSession({ sessionId, actorId: actor.id });
    return NextResponse.json({ success: true });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Could not delete count session.');
  }
}