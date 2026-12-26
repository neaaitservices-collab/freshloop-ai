import { NextRequest, NextResponse } from 'next/server';
import { handleApiRouteError } from '@/lib/domains/ai/apiError';
import { authErrorResponse } from '@/lib/auth/http';
import { verifyPassword } from '@/lib/auth/password';
import { requireAdminStaff, requireStaffEditor } from '@/lib/auth/guardRoute';
import { AuthError } from '@/lib/auth/session';
import {
  assertMayEditStaff,
  deactivateStaff,
  reactivateStaff,
  saveStaffProfile,
  StaffAccountError,
  type StaffRecord,
} from '@/lib/auth/staffAccount';
import { getStaffAccountDb } from '@/lib/auth/staffAccountStore';
import { invalidateReferenceDataCaches } from '@/lib/domains/inventory/inventoryCache';
import { getStaffHourlyRate, setStaffHourlyRate } from '@/lib/auth/staffHourlyRate';
import { InvalidJsonBodyError } from '@/lib/security/parseJsonBody';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';
import { staffReactivateBodySchema, staffUpdateBodySchema } from '@/lib/security/schemas/staff';
import { canHoldAllStores, hasAnyRole, sanitizeExtraRoles } from '@/lib/auth/effectiveRoles';
import {
  extraRolesEqual,
  loadStaffExtraRoles,
  rawExtraRolesIssue,
  saveStaffExtraRoles,
} from '@/lib/auth/staffExtraRoles';
import { isManager, isRoleName, type RoleName, type StaffUser } from '@/lib/utils/roles';
import { positionByLabel } from '@/lib/utils/positions';
import { canViewOrManageHiddenAdmin } from '@/lib/auth/hiddenAdmin';
import { listStores } from '@/lib/domains/stores/storeAdmin';
import { isKnownStoreId } from '@/lib/domains/stores/activeStoreCookie';
import {
  attachStaffStores,
  isStaffInOperationalStore,
  loadStaffStoreIds,
  setStaffStore,
} from '@/lib/domains/stores/staffStoreAssignment';
import { getOperationalStoreForRequest } from '@/lib/domains/stores/operationalStoreScope';
import { getDefaultStoreId } from '@/lib/domains/stores/activeStore';
import { prisma } from '@/lib/db/prisma';

export const dynamic = 'force-dynamic';

function staffErrorResponse(error: unknown) {
  if (error instanceof StaffAccountError) {
    return NextResponse.json({ success: false, error: error.message }, { status: error.status });
  }
  return authErrorResponse(error);
}

function toStaffUser(
  user: StaffRecord,
  hourlyRate: number | null,
  extraRoles: readonly RoleName[] = []
): StaffUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    position: user.position,
    role: user.role,
    hourlyRate,
    deactivatedAt: user.deactivatedAt ? user.deactivatedAt.toISOString() : null,
    extraRoles: sanitizeExtraRoles(user.role, extraRoles),
  };
}

async function readJson(req: NextRequest): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    throw new InvalidJsonBodyError();
  }
}

function bodyHasRole(raw: unknown): boolean {
  return Boolean(raw) && typeof raw === 'object' && raw !== null && 'role' in raw;
}

function bodyHasExtraRoles(raw: unknown): boolean {
  return Boolean(raw) && typeof raw === 'object' && raw !== null && 'extraRoles' in raw;
}

function resultingStaffRole(
  body: { role?: RoleName; position?: string },
  currentRole: RoleName
): RoleName {
  if (body.role) return body.role;
  if (typeof body.position === 'string' && body.position.trim()) {
    const assigned = positionByLabel(body.position);
    if (assigned) return assigned.role;
  }
  return currentRole;
}

function roleMayHoldAllStores(
  role: RoleName,
  extraRoles: readonly RoleName[] = []
): boolean {
  return canHoldAllStores({ role, extraRoles });
}

function hiddenAdminGoneResponse() {
  return NextResponse.json(
    { success: false, error: 'That person is already gone.' },
    { status: 404 }
  );
}

async function assertActorMayTouchStaff(
  actor: { id: string; role: import('@/lib/utils/roles').RoleName },
  target: { id: string; role: import('@/lib/utils/roles').RoleName; storeId?: string | null }
) {
  const stores = await listStores();
  if (stores.length < 2 || actor.role === 'ADMIN') return;
  const scope = await getOperationalStoreForRequest();
  const knownIds = new Set(stores.map((s) => s.id));
  let targetStoreId = target.storeId;
  if (targetStoreId === undefined) {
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
    throw Object.assign(new Error('gone'), { status: 404 as const });
  }
}

export async function PATCH(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const raw = await readJson(req);
    if (staffReactivateBodySchema.safeParse(raw).success) {
      const actor = await requireAdminStaff();
      const limited = assertMutationRateLimit(actor.id, 'users-update', 30);
      if (limited) return limited;
      const reactivateTarget = await getStaffAccountDb().findById(id);
      if (reactivateTarget && !canViewOrManageHiddenAdmin(actor, reactivateTarget)) {
        return hiddenAdminGoneResponse();
      }
      if (reactivateTarget) {
        try {
          await assertActorMayTouchStaff(actor, {
            id: reactivateTarget.id,
            role: reactivateTarget.role,
          });
        } catch {
          return hiddenAdminGoneResponse();
        }
      }
      const user = await reactivateStaff(getStaffAccountDb(), actor, id);
      const hourlyRate = await getStaffHourlyRate(id);
      const extraRoles = await loadStaffExtraRoles(id, user.role);
      invalidateReferenceDataCaches();
      return NextResponse.json({ success: true, user: toStaffUser(user, hourlyRate, extraRoles) });
    }

    const actor = bodyHasRole(raw) ? await requireAdminStaff() : await requireStaffEditor();
    const limited = assertMutationRateLimit(actor.id, 'users-update', 30);
    if (limited) return limited;
    if (bodyHasExtraRoles(raw) && actor.role !== 'ADMIN') {
      return NextResponse.json(
        { success: false, error: 'Only an owner can change extra roles.' },
        { status: 403 }
      );
    }
    const body = staffUpdateBodySchema.parse(raw);
    const isSelf = actor.id === id;
    if (!isSelf && !isManager(actor.role)) {
      if (!hasAnyRole(actor, ['ADMIN', 'STORE_MANAGER'])) {
        throw new AuthError('Forbidden — managers only.', 403);
      }
    }

    const current = await getStaffAccountDb().findById(id);
    if (!current || !isRoleName(current.role)) {
      return hiddenAdminGoneResponse();
    }
    if (!canViewOrManageHiddenAdmin(actor, current)) {
      return hiddenAdminGoneResponse();
    }
    try {
      await assertActorMayTouchStaff(actor, {
        id: current.id,
        role: current.role,
      });
    } catch {
      return hiddenAdminGoneResponse();
    }

    const resultingRole = resultingStaffRole(body, current.role);
    const currentExtra = await loadStaffExtraRoles(id, current.role);
    let adminProvidedExtra: RoleName[] | undefined;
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
      adminProvidedExtra = body.extraRoles;
    }
    const nextExtra = sanitizeExtraRoles(resultingRole, adminProvidedExtra ?? currentExtra);

    if (body.storeId !== undefined) {
      if (actor.role !== 'ADMIN') {
        return NextResponse.json(
          { success: false, error: "Only an owner can change a staff member's store." },
          { status: 403 }
        );
      }
      const stores = await listStores();
      if (
        body.storeId !== null &&
        stores.length >= 2 &&
        !isKnownStoreId(body.storeId, new Set(stores.map((s) => s.id)))
      ) {
        return NextResponse.json(
          { success: false, error: 'That store was not found.' },
          { status: 400 }
        );
      }
      if (
        body.storeId === null &&
        stores.length >= 2 &&
        !roleMayHoldAllStores(resultingRole, nextExtra)
      ) {
        return NextResponse.json(
          {
            success: false,
            error: 'Only an owner or an inventory manager can be assigned to all stores.',
          },
          { status: 400 }
        );
      }
    }

    if (
      typeof body.position === 'string' &&
      body.position.trim() &&
      !isManager(actor.role) &&
      !hasAnyRole(actor, ['ADMIN', 'STORE_MANAGER'])
    ) {
      return NextResponse.json(
        { success: false, error: 'Only a manager can change a position.' },
        { status: 403 }
      );
    }

    assertMayEditStaff(actor, current);

    const emailChanged = body.email !== current.email;
    if (emailChanged && isSelf) {
      const supplied = body.currentPassword ?? '';
      const secret = await getStaffAccountDb().passwordHashFor(id);
      const matches = Boolean(secret) && (await verifyPassword(supplied, secret ?? ''));
      if (!matches) {
        return NextResponse.json(
          { success: false, error: 'Current password is required to change your email.' },
          { status: 403 }
        );
      }
    }

    let hourlyRateUpdate: number | null | undefined;
    if (body.hourlyRate !== undefined) {
      if (!isManager(actor.role) && !hasAnyRole(actor, ['ADMIN', 'STORE_MANAGER'])) {
        return NextResponse.json(
          { success: false, error: 'Only a manager can change hourly wage.' },
          { status: 403 }
        );
      }
      hourlyRateUpdate = body.hourlyRate;
    }

    const saved = await saveStaffProfile(getStaffAccountDb(), actor, id, {
      name: body.name,
      email: body.email,
      position: body.position,
      role: body.role,
    });

    {
      const stores = await listStores();
      if (stores.length >= 2) {
        if (body.storeId !== undefined && actor.role === 'ADMIN') {
          if (body.storeId === null && !roleMayHoldAllStores(saved.role, nextExtra)) {
            return NextResponse.json(
              {
                success: false,
                error: 'Only an owner or an inventory manager can be assigned to all stores.',
              },
              { status: 400 }
            );
          }
          await setStaffStore(id, body.storeId);
        } else if (!roleMayHoldAllStores(saved.role, nextExtra)) {
          const stored = await loadStaffStoreIds([id]);
          if ((stored.get(id) ?? null) === null) {
            const defaultStoreId = stores[0]?.id ?? (await getDefaultStoreId(prisma));
            if (defaultStoreId) {
              await setStaffStore(id, defaultStoreId);
            }
          }
        }
      }
    }

    const finalHourlyRate =
      hourlyRateUpdate !== undefined
        ? await setStaffHourlyRate(id, hourlyRateUpdate)
        : await getStaffHourlyRate(id);

    const persistedExtra = sanitizeExtraRoles(saved.role, nextExtra);
    if (!extraRolesEqual(persistedExtra, currentExtra)) {
      await saveStaffExtraRoles(id, persistedExtra);
    }

    invalidateReferenceDataCaches();
    const stores = await listStores();
    const multiStore = stores.length >= 2;
    const storeByUser = await loadStaffStoreIds([saved.id]);
    const [staffUser] = attachStaffStores(
      [toStaffUser(saved, finalHourlyRate, persistedExtra)],
      storeByUser,
      stores,
      multiStore
    );
    return NextResponse.json({
      success: true,
      user: staffUser,
    });
  } catch (error) {
    const staffRes = staffErrorResponse(error);
    if (staffRes) return staffRes;
    return handleApiRouteError('PATCH /api/users/[id]', error, 'Staff could not be updated.');
  }
}

export async function DELETE(_req: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireAdminStaff();
    const limited = assertMutationRateLimit(actor.id, 'users-deactivate', 20);
    if (limited) return limited;
    const { id } = await context.params;
    const deactivateTarget = await getStaffAccountDb().findById(id);
    if (deactivateTarget && !canViewOrManageHiddenAdmin(actor, deactivateTarget)) {
      return hiddenAdminGoneResponse();
    }
    if (deactivateTarget) {
      try {
        await assertActorMayTouchStaff(actor, {
          id: deactivateTarget.id,
          role: deactivateTarget.role,
        });
      } catch {
        return hiddenAdminGoneResponse();
      }
    }
    await deactivateStaff(getStaffAccountDb(), actor, id);
    invalidateReferenceDataCaches();
    return NextResponse.json({ success: true });
  } catch (error) {
    const staffRes = staffErrorResponse(error);
    if (staffRes) return staffRes;
    return handleApiRouteError('DELETE /api/users/[id]', error, 'Staff could not be deactivated.');
  }
}
