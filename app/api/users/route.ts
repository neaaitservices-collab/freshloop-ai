import { NextRequest, NextResponse } from 'next/server';
import { Role } from '@prisma/client';
import { prisma } from '@/lib/domains/inventory/ledger';
import { handleApiRouteError } from '@/lib/domains/ai/apiError';
import { getStaffDirectory } from '@/lib/domains/auth/staffDirectory';
import { requireManagerStaff } from '@/lib/auth/guardRoute';
import { canHoldAllStores, hasAnyRole, sanitizeExtraRoles } from '@/lib/auth/effectiveRoles';
import { rawExtraRolesIssue } from '@/lib/auth/staffExtraRoles';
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
import { roleAtOrAbove, type RoleName, type StaffUser } from '@/lib/utils/roles';
import { canViewOrManageHiddenAdmin } from '@/lib/auth/hiddenAdmin';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { NO_STORE_HEADERS } from '@/lib/domains/http/noStoreHeaders';
import { getActiveStoreForRequest, getDefaultStoreId } from '@/lib/domains/stores/activeStore';
import { listStores } from '@/lib/domains/stores/storeAdmin';
import { isKnownStoreId } from '@/lib/domains/stores/activeStoreCookie';
import {
  attachStaffStores,
  isStaffInOperationalStore,
  loadStaffStoreIds,
  resolveStaffStoreForCreate,
} from '@/lib/domains/stores/staffStoreAssignment';
import { getOperationalStoreForRequest } from '@/lib/domains/stores/operationalStoreScope';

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
  extraRoles: true,
} as const;

function toStaffUser(
  user: {
    id: string;
    name: string;
    email: string;
    position: string;
    role: Role;
    hourlyRate?: number | null;
    extraRoles?: readonly RoleName[] | null;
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
    extraRoles: sanitizeExtraRoles(user.role, user.extraRoles ?? []),
  };
}

export async function GET(req: NextRequest) {
  try {
    const sessionUser = await sessionUserForUsersGet();
    if (!hasAnyRole(sessionUser, MANAGER_ROLES)) {
      return NextResponse.json({
        success: true,
        users: [{ ...sessionUser, extraRoles: sessionUser.extraRoles ?? [] }],
      });
    }
    const includeInactive = new URL(req.url).searchParams.get('includeInactive') === '1';
    const users = await getStaffDirectory(includeInactive, { bypassCache: true });
    let visible = users.filter((u) => canViewOrManageHiddenAdmin(sessionUser, u));
    const stores = await listStores();
    const multiStore = stores.length >= 2;
    if (multiStore && sessionUser.role !== 'ADMIN') {
      const scope = await getOperationalStoreForRequest();
      const knownIds = new Set(stores.map((s) => s.id));
      const storeByUser = await loadStaffStoreIds(visible.map((u) => u.id));
      visible = visible.filter((u) =>
        isStaffInOperationalStore(
          { id: u.id, storeId: storeByUser.get(u.id) ?? null, role: u.role },
          scope,
          knownIds
        )
      );
    }
    const storeByUser = await loadStaffStoreIds(visible.map((u) => u.id));
    const enriched = attachStaffStores(visible, storeByUser, stores, multiStore);
    return NextResponse.json(
      {
        success: true,
        users: enriched,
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
    if (body.extraRoles !== undefined && actor.role !== 'ADMIN') {
      return NextResponse.json(
        { success: false, error: 'Only an owner can change extra roles.' },
        { status: 403 }
      );
    }
    let sanitizedExtra: RoleName[] = [];
    if (actor.role === 'ADMIN' && body.extraRoles !== undefined) {
      const issue = rawExtraRolesIssue(body.extraRoles);
      if (issue === 'admin') {
        return NextResponse.json(
          { success: false, error: 'Admin cannot be an extra role.' },
          { status: 400 }
        );
      }
      if (issue === 'unknown') {
        return NextResponse.json(
          { success: false, error: 'Unknown extra role.' },
          { status: 400 }
        );
      }
      sanitizedExtra = sanitizeExtraRoles(assigned.role, body.extraRoles);
    }
    let hourlyRate: number;
    if (body.hourlyRate !== undefined) {
      hourlyRate = Number(body.hourlyRate.toFixed(2));
    } else {
      const storeSetting = await findLatestStoreSetting();
      hourlyRate = Number((storeSetting?.defaultLaborRatePerHour ?? 17.6).toFixed(2));
    }
    const stores = await listStores();
    const defaultStoreId =
      (await getActiveStoreForRequest()).defaultStoreId ?? (await getDefaultStoreId(prisma));
  const actorStaff = await prisma.user.findUnique({
      where: { id: actor.id },
      select: { storeId: true },
    });
    if (
      stores.length >= 2 &&
      actor.role === 'ADMIN' &&
      body.storeId !== undefined &&
      body.storeId !== null &&
      !isKnownStoreId(body.storeId, new Set(stores.map((s) => s.id)))
    ) {
      return NextResponse.json(
        { success: false, error: 'That store was not found.' },
        { status: 400 }
      );
    }
    if (
      stores.length >= 2 &&
      actor.role === 'ADMIN' &&
      body.storeId === null &&
      !canHoldAllStores({ role: assigned.role, extraRoles: sanitizedExtra })
    ) {
      return NextResponse.json(
        {
          success: false,
          error: 'Only an owner or an inventory manager can be assigned to all stores.',
        },
        { status: 400 }
      );
    }
    const resolvedStoreId = resolveStaffStoreForCreate({
      actorRole: actor.role,
      bodyStoreId: body.storeId,
      actorStaffStoreId: actorStaff?.storeId ?? null,
      knownStores: stores,
      defaultStoreId: defaultStoreId ?? stores[0]?.id ?? '',
    });
    let createStoreId: string | null | undefined;
    if (stores.length >= 2) {
      if (actor.role !== 'ADMIN') {
        createStoreId = resolvedStoreId;
      } else if (body.storeId !== undefined) {
        createStoreId = body.storeId;
      } else if (assigned.role === 'ADMIN' || assigned.role === 'INVENTORY_MANAGER') {
        createStoreId = null;
      } else {
        createStoreId = defaultStoreId ?? stores[0]?.id ?? null;
      }
    }
    const passwordHash = await hashPassword(randomBytes(24).toString('base64url'));
    const user = await prisma.user.create({
      data: {
        name,
        email,
        position: assigned.label,
        role: assigned.role,
        extraRoles: sanitizedExtra,
        passwordHash,
        ...(createStoreId !== undefined ? { storeId: createStoreId } : {}),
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
    const multiStore = stores.length >= 2;
    const storeByUser = await loadStaffStoreIds([user.id]);
    const [staffUser] = attachStaffStores(
      [toStaffUser(user, savedRate)],
      storeByUser,
      stores,
      multiStore
    );
    return NextResponse.json({
      success: true,
      user: staffUser,
      ...(setupUrl
        ? actor.role === 'ADMIN'
          ? { setupUrl, setupEmailSent }
          : { setupEmailSent }
        : {}),
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return handleApiRouteError('POST /api/users', error, 'Staff could not be added.');
  }
}
