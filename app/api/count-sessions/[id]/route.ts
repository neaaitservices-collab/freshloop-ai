import { NextRequest, NextResponse } from 'next/server';
import { authErrorResponse } from '@/lib/auth/http';
import { requireInventoryManagerStaff, requireOperationalStaff } from '@/lib/auth/guardRoute';
import { AuthError } from '@/lib/auth/session';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { hasAnyRole } from '@/lib/auth/effectiveRoles';
import { canManageInventory, type RoleName } from '@/lib/utils/roles';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import {
  approveCountSession,
  deleteCountSession,
  getCountSessionDetail,
  submitCountSession,
} from '@/lib/domains/inventory/countSessions/countSessions';
import { reopenCountSession } from '@/lib/domains/inventory/countSessions/countSessionReopen';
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
  z.object({ action: z.literal('reopen') }).strict(),
  countAssignStaffSchema,
]);

type RouteParams = { params: Promise<{ id: string }> };

function actorCanManageInventory(actor: AuthSessionUser): boolean {
  return (
    canManageInventory(actor.role) ||
    hasAnyRole(actor, ['ADMIN', 'STORE_MANAGER', 'INVENTORY_MANAGER'])
  );
}

const OPERATIONAL_COUNT_PATCH_ROLES: RoleName[] = [
  'ADMIN',
  'STORE_MANAGER',
  'INVENTORY_MANAGER',
  'RECEIVING_CLERK',
  'FLOOR_STAFF',
  'DELI_CHEF',
];

/** Honors `setOperationalStaffTestAuth`; else accepts `setManagerStaffTestAuth` for integration tests. */
async function requireOperationalStaffForCountPatch(): Promise<AuthSessionUser> {
  if (process.env.NODE_ENV !== 'production') {
    const opHook = (
      globalThis as { __freshloopOperationalStaffTestAuth?: () => Promise<AuthSessionUser> }
    ).__freshloopOperationalStaffTestAuth;
    if (typeof opHook === 'function') return opHook();
    const mgrHook = (
      globalThis as { __freshloopManagerStaffTestAuth?: () => Promise<AuthSessionUser> }
    ).__freshloopManagerStaffTestAuth;
    if (typeof mgrHook === 'function') {
      const user = await mgrHook();
      if (!(OPERATIONAL_COUNT_PATCH_ROLES as readonly string[]).includes(user.role)) {
        throw new AuthError('Forbidden — your role cannot perform this action.', 403);
      }
      return user;
    }
  }
  return requireOperationalStaff();
}

export async function GET(_req: NextRequest, { params }: RouteParams) {
  try {
    const actor = await requireOperationalStaff();
    const { id } = await params;
    const sessionId = countSessionIdSchema.parse(id);
    if (!actorCanManageInventory(actor)) {
      await assertCountSessionAccessById({
        sessionId,
        actorId: actor.id,
        role: actor.role,
        extraRoles: actor.extraRoles ?? [],
      });
    }
    const hideExpected = !actorCanManageInventory(actor);
    const detail = await getCountSessionDetail({ sessionId, hideExpected });
    return NextResponse.json({
      success: true,
      session: summaryForViewer(detail.session, {
        actorId: actor.id,
        role: actor.role,
        extraRoles: actor.extraRoles ?? [],
      }),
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
    const actor = await requireOperationalStaffForCountPatch();
    const { id } = await params;
    const sessionId = countSessionIdSchema.parse(id);
    const body = await parseJsonBody(req, actionSchema);
    if (body.action === 'assign') {
      const managerActor = await requireInventoryManagerStaff();
      const limited = assertMutationRateLimit(managerActor.id, 'count-session-assign', 30);
      if (limited) return limited;
      const session = await assignCountSessionStaff({
        sessionId,
        assignedStaffIds: body.assignedStaffIds,
      });
      return NextResponse.json({ success: true, session });
    }
    if (body.action === 'submit') {
      if (!actorCanManageInventory(actor)) {
        await assertCountSessionAccessById({
          sessionId,
          actorId: actor.id,
          role: actor.role,
          extraRoles: actor.extraRoles ?? [],
        });
      }
      const limited = assertMutationRateLimit(actor.id, 'count-session-submit', 30);
      if (limited) return limited;
      const session = await submitCountSession({ sessionId, actorId: actor.id });
      return NextResponse.json({
        success: true,
        session: summaryForViewer(session, {
          actorId: actor.id,
          role: actor.role,
          extraRoles: actor.extraRoles ?? [],
        }),
      });
    }
    if (body.action === 'reopen') {
      const managerActor = await requireInventoryManagerStaff();
      const limited = assertMutationRateLimit(managerActor.id, 'count-session-reopen', 30);
      if (limited) return limited;
      const session = await reopenCountSession({ sessionId, actorId: managerActor.id });
      return NextResponse.json({ success: true, session });
    }
    const managerActor = await requireInventoryManagerStaff();
    const limited = assertMutationRateLimit(managerActor.id, 'count-session-submit', 30);
    if (limited) return limited;
    const result = await approveCountSession({
      sessionId,
      actorId: managerActor.id,
      actorRole: managerActor.role,
    });
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Could not update count session.');
  }
}

export async function DELETE(_req: NextRequest, { params }: RouteParams) {
  try {
    const actor = await requireInventoryManagerStaff();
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