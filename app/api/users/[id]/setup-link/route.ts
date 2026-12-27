import { NextRequest, NextResponse } from 'next/server';
import { requireManagerStaff } from '@/lib/auth/guardRoute';
import { authErrorResponse } from '@/lib/auth/http';
import { createPasswordResetToken, passwordResetUrl } from '@/lib/auth/passwordReset';
import { sendStaffSetupEmail } from '@/lib/auth/staffSetupEmail';
import { handleApiRouteError } from '@/lib/domains/ai/apiError';
import { prisma } from '@/lib/domains/inventory/ledger';
import {
  isStaffInOperationalStore,
  loadStaffStoreIds,
} from '@/lib/domains/stores/staffStoreAssignment';
import { getOperationalStoreForRequest } from '@/lib/domains/stores/operationalStoreScope';
import { listStores } from '@/lib/domains/stores/storeAdmin';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';
import { roleAtOrAbove } from '@/lib/utils/roles';
import { canViewOrManageHiddenAdmin } from '@/lib/auth/hiddenAdmin';

export const dynamic = 'force-dynamic';

export async function POST(_req: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireManagerStaff();
    const limited = assertMutationRateLimit(actor.id, 'users-setup-link', 20);
    if (limited) return limited;

    const { id } = await context.params;
    const target = await prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        deactivatedAt: true,
        storeId: true,
      },
    });

    if (!target) {
      return NextResponse.json({ success: false, error: 'Employee not found.' }, { status: 404 });
    }
    if (!canViewOrManageHiddenAdmin(actor, target)) {
      return NextResponse.json({ success: false, error: 'Employee not found.' }, { status: 404 });
    }

    if (target.deactivatedAt) {
      return NextResponse.json(
        { success: false, error: 'Reactivate this employee before issuing a setup link.' },
        { status: 409 }
      );
    }

    if (actor.role !== 'ADMIN' && roleAtOrAbove(actor.role, target.role)) {
      return NextResponse.json(
        { success: false, error: 'You cannot manage someone at or above your role.' },
        { status: 403 }
      );
    }

    const stores = await listStores();
    if (stores.length >= 2 && actor.role !== 'ADMIN') {
      const scope = await getOperationalStoreForRequest();
      const knownIds = new Set(stores.map((s) => s.id));
      let targetStoreId = target.storeId;
      if (targetStoreId === undefined || targetStoreId === null) {
        const map = await loadStaffStoreIds([target.id]);
        targetStoreId = map.get(target.id) ?? null;
      }
      if (
        !isStaffInOperationalStore(
          { id: target.id, storeId: targetStoreId, role: target.role },
          scope,
          knownIds
        )
      ) {
        return NextResponse.json({ success: false, error: 'Employee not found.' }, { status: 404 });
      }
    }

    const resetToken = await createPasswordResetToken(target.email);
    const setupUrl = resetToken ? passwordResetUrl(target.email, resetToken) : null;
    if (!setupUrl) {
      return NextResponse.json(
        { success: false, error: 'Could not create a setup link for that employee.' },
        { status: 409 }
      );
    }

    const emailResult = await sendStaffSetupEmail({
      to: target.email,
      name: target.name,
      setupUrl,
    });

    return NextResponse.json({
      success: true,
      setupUrl,
      setupEmailSent: emailResult.sent,
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return handleApiRouteError('POST /api/users/[id]/setup-link', error, 'Could not create setup link.');
  }
}