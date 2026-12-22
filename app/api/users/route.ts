import { NextRequest, NextResponse } from 'next/server';
import { Role } from '@prisma/client';
import { prisma } from '@/lib/domains/inventory/ledger';
import { handleApiRouteError } from '@/lib/domains/ai/apiError';
import { getStaffDirectory } from '@/lib/domains/auth/staffDirectory';
import { requireManagerStaff } from '@/lib/auth/guardRoute';
import { authErrorResponse } from '@/lib/auth/http';
import { requireSessionUser } from '@/lib/auth/session';
import { MANAGER_ROLES } from '@/lib/auth/permissions';
import { randomBytes } from 'node:crypto';
import { hashPassword } from '@/lib/auth/password';
import { createPasswordResetToken, passwordResetUrl } from '@/lib/auth/passwordReset';
import { sendStaffSetupEmail } from '@/lib/auth/staffSetupEmail';
import { setStaffHourlyRate } from '@/lib/auth/staffHourlyRate';
import { invalidateReferenceDataCaches } from '@/lib/domains/inventory/inventoryCache';
import { findLatestStoreSetting } from '@/lib/domains/stats/storeSettingSelect';
import { parseJsonBody } from '@/lib/security/parseJsonBody';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';
import { staffCreateBodySchema } from '@/lib/security/schemas/staff';
import { positionByLabel } from '@/lib/utils/positions';
import { roleAtOrAbove, type StaffUser } from '@/lib/utils/roles';
import { canViewOrManageHiddenAdmin } from '@/lib/auth/hiddenAdmin';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { NO_STORE_HEADERS } from '@/lib/domains/http/noStoreHeaders';

export const dynamic = 'force-dynamic';

async function sessionUserForUsersGet(): Promise<AuthSessionUser> {
  if (process.env.NODE_ENV !== 'production') {
    const hook = (
      globalThis as { __freshloopManagerStaffTestAuth?: () => Promise<AuthSessionUser> }
    ).__freshloopManagerStaffTestAuth;
    if (typeof hook === 'function') return hook();
  }
  return requireSessionUser();
}

const staffCoreSelect = {
  id: true,
  name: true,
  email: true,
  position: true,
  role: true,
  hourlyRate: true,
} as const;

function toStaffUser(
  user: {
    id: string;
    name: string;
    email: string;
    position: string;
    role: Role;
    hourlyRate?: number | null;
  },
  hourlyRate: number | null
): StaffUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    position: user.position,
    role: user.role,
    hourlyRate,
  };
}

export async function GET(req: NextRequest) {
  try {
    const sessionUser = await sessionUserForUsersGet();
    if (!MANAGER_ROLES.includes(sessionUser.role)) {
      return NextResponse.json({ success: true, users: [sessionUser] });
    }
    const includeInactive = new URL(req.url).searchParams.get('includeInactive') === '1';
    const users = await getStaffDirectory(includeInactive, { bypassCache: true });
    const visible = users.filter((u) => canViewOrManageHiddenAdmin(sessionUser, u));
    return NextResponse.json(
      {
        success: true,
        users: visible,
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return handleApiRouteError('GET /api/users', error, 'Staff could not be loaded.');
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await requireManagerStaff();
    const limited = assertMutationRateLimit(actor.id, 'users-create', 30);
    if (limited) return limited;

    const body = await parseJsonBody(req, staffCreateBodySchema);
    const name = body.name;
    const email = body.email.toLowerCase();
    const assigned = positionByLabel(body.position);
    if (!assigned) {
      return NextResponse.json(
        {
          success: false,
          error: 'Name, email, and a position are required. Permissions follow that position.',
        },
        { status: 400 }
      );
    }
    // Owners may add any position. Everyone else stops here, before a row or setup link.
    if (actor.role !== 'ADMIN' && roleAtOrAbove(actor.role, assigned.role)) {
      return NextResponse.json(
        { success: false, error: 'You cannot add someone at or above your role.' },
        { status: 403 }
      );
    }
    let hourlyRate: number;
    if (body.hourlyRate !== undefined) {
      hourlyRate = Number(body.hourlyRate.toFixed(2));
    } else {
      const storeSetting = await findLatestStoreSetting();
      hourlyRate = Number((storeSetting?.defaultLaborRatePerHour ?? 17.6).toFixed(2));
    }
    const passwordHash = await hashPassword(randomBytes(24).toString('base64url'));
    const user = await prisma.user.create({
      data: {
        name,
        email,
        position: assigned.label,
        role: assigned.role,
        passwordHash,
      },
      select: staffCoreSelect,
    });
    const savedRate = await setStaffHourlyRate(user.id, hourlyRate);
    const resetToken = await createPasswordResetToken(email);
    const setupUrl = resetToken ? passwordResetUrl(email, resetToken) : null;
    let setupEmailSent = false;
    if (setupUrl) {
      const emailResult = await sendStaffSetupEmail({ to: email, name, setupUrl });
      setupEmailSent = emailResult.sent;
    }
    invalidateReferenceDataCaches();
    return NextResponse.json({
      success: true,
      user: toStaffUser(user, savedRate),
      ...(setupUrl ? { setupUrl, setupEmailSent } : {}),
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return handleApiRouteError('POST /api/users', error, 'Staff could not be added.');
  }
}
