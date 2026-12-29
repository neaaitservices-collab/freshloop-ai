import type { RoleName } from '@/lib/utils/roles';
import { canEditDepartments, canViewDepartments } from '@/lib/auth/staffCapabilities';
import { hasAnyRole } from '@/lib/auth/effectiveRoles';
import {
  canEditSharedCatalogSubject,
  canViewAllStoresInventorySubject,
} from '@/lib/auth/sharedCatalogAccess';
import { RECIPE_READER_ROLES } from '@/lib/auth/permissions';
import { AuthError, requireRoles, requireSessionUser } from '@/lib/auth/session';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';

type ReceivingStaffTestAuth = () => Promise<AuthSessionUser>;

function receivingStaffTestAuth(): ReceivingStaffTestAuth | null {
  if (process.env.NODE_ENV === 'production') return null;
  const hook = (globalThis as { __freshloopReceivingStaffTestAuth?: ReceivingStaffTestAuth })
    .__freshloopReceivingStaffTestAuth;
  return typeof hook === 'function' ? hook : null;
}

function operationalStaffTestAuth(): ReceivingStaffTestAuth | null {
  if (process.env.NODE_ENV === 'production') return null;
  const hook = (globalThis as { __freshloopOperationalStaffTestAuth?: ReceivingStaffTestAuth })
    .__freshloopOperationalStaffTestAuth;
  return typeof hook === 'function' ? hook : null;
}

/** Any authenticated staff member (middleware already enforces login on /api). */
export async function requireAuthenticatedStaff() {
  return requireSessionUser();
}

const OWNER_OR_STORE_MANAGER: RoleName[] = ['ADMIN', 'STORE_MANAGER'];
const INVENTORY_MANAGER_LIST: RoleName[] = ['ADMIN', 'STORE_MANAGER', 'INVENTORY_MANAGER'];
const RECEIVING_ROLES: RoleName[] = [
  'ADMIN',
  'STORE_MANAGER',
  'INVENTORY_MANAGER',
  'RECEIVING_CLERK',
];
const ADMIN_ONLY: RoleName[] = ['ADMIN'];

function managerStaffTestAuth(): ReceivingStaffTestAuth | null {
  if (process.env.NODE_ENV === 'production') return null;
  const hook = (globalThis as { __freshloopManagerStaffTestAuth?: ReceivingStaffTestAuth })
    .__freshloopManagerStaffTestAuth;
  return typeof hook === 'function' ? hook : null;
}

function adminStaffTestAuth(): ReceivingStaffTestAuth | null {
  if (process.env.NODE_ENV === 'production') return null;
  const hook = (globalThis as { __freshloopAdminStaffTestAuth?: ReceivingStaffTestAuth })
    .__freshloopAdminStaffTestAuth;
  return typeof hook === 'function' ? hook : null;
}

async function userFromTestHook(
  hook: ReceivingStaffTestAuth | null,
  allowed: RoleName[]
): Promise<AuthSessionUser | null> {
  if (!hook) return null;
  const user = await hook();
  if (!hasAnyRole(user, allowed)) {
    throw new AuthError('Forbidden — your role cannot perform this action.', 403);
  }
  return user;
}

export async function requireManagerStaff() {
  const hooked = await userFromTestHook(managerStaffTestAuth(), OWNER_OR_STORE_MANAGER);
  if (hooked) return hooked;
  return requireRoles(OWNER_OR_STORE_MANAGER);
}

/**
 * Actor for a staff profile edit. Tests may inject any role through the manager
 * hook. Production reads the session.
 */
export async function requireStaffEditor(): Promise<AuthSessionUser> {
  const hooked = managerStaffTestAuth();
  if (hooked) return hooked();
  return requireSessionUser();
}

/** Void and other owner-only mutations. */
export async function requireAdminStaff() {
  const hooked = await userFromTestHook(adminStaffTestAuth(), ADMIN_ONLY);
  if (hooked) return hooked;
  return requireRoles(ADMIN_ONLY);
}

/** Read the department reference list. Admin and store manager only. */
export async function requireDepartmentViewer() {
  const user = await requireSessionUser();
  if (!canViewDepartments(user.role)) {
    throw new AuthError('Forbidden — your role cannot view departments.', 403);
  }
  return user;
}

/** Change the department reference list. Admin only. */
export async function requireDepartmentEditor() {
  const user = await requireSessionUser();
  if (!canEditDepartments(user.role)) {
    throw new AuthError('Only an admin can change departments.', 403);
  }
  return user;
}

/** Set bundles + bundle calculator — owner (ADMIN) and store managers only. */
export async function requireOwnerOrStoreManagerForBundles() {
  const user = await requireSessionUser();
  if (!hasAnyRole(user, OWNER_OR_STORE_MANAGER)) {
    throw new AuthError(
      'Only the owner or a store manager can use set bundles and the bundle calculator.',
      403
    );
  }
  return user;
}

export async function requireReceivingStaff() {
  const hooked = await userFromTestHook(receivingStaffTestAuth(), RECEIVING_ROLES);
  if (hooked) return hooked;
  return requireRoles(RECEIVING_ROLES);
}

export async function requireInventoryManagerStaff() {
  const hooked = await userFromTestHook(managerStaffTestAuth(), INVENTORY_MANAGER_LIST);
  if (hooked) return hooked;
  return requireRoles(INVENTORY_MANAGER_LIST);
}

export async function requireReceivingPostStaff() {
  const hooked = await userFromTestHook(receivingStaffTestAuth(), INVENTORY_MANAGER_LIST);
  if (hooked) return hooked;
  return requireRoles(INVENTORY_MANAGER_LIST);
}

const KITCHEN_STAFF_ROLES: RoleName[] = [
  'ADMIN',
  'STORE_MANAGER',
  'DELI_CHEF',
  'PRODUCTION_STAFF',
];

function kitchenStaffTestAuth(): ReceivingStaffTestAuth | null {
  if (process.env.NODE_ENV === 'production') return null;
  const hook = (globalThis as { __freshloopKitchenStaffTestAuth?: ReceivingStaffTestAuth | null })
    .__freshloopKitchenStaffTestAuth;
  return typeof hook === 'function' ? hook : null;
}

export async function requireKitchenStaff() {
  const hooked = kitchenStaffTestAuth();
  if (hooked) {
    const user = await hooked();
    if (!hasAnyRole(user, KITCHEN_STAFF_ROLES)) {
      throw new AuthError('Kitchen staff only.', 403);
    }
    return user;
  }
  return requireRoles(KITCHEN_STAFF_ROLES);
}

async function recipeReaderFromTestHooks(): Promise<AuthSessionUser | null> {
  const kitchen = kitchenStaffTestAuth();
  if (kitchen) {
    const user = await kitchen();
    if (!hasAnyRole(user, RECIPE_READER_ROLES)) {
      throw new AuthError('Forbidden — your role cannot view recipes.', 403);
    }
    return user;
  }
  const mgr = managerStaffTestAuth();
  if (mgr) {
    const user = await mgr();
    if (!hasAnyRole(user, RECIPE_READER_ROLES)) {
      throw new AuthError('Forbidden — your role cannot view recipes.', 403);
    }
    return user;
  }
  return null;
}

export async function requireRecipeReader() {
  const hooked = await recipeReaderFromTestHooks();
  if (hooked) return hooked;
  const user = await requireSessionUser();
  if (!hasAnyRole(user, RECIPE_READER_ROLES)) {
    throw new AuthError('Forbidden — your role cannot view recipes.', 403);
  }
  return user;
}

const RECIPE_EDITOR_ROLES: RoleName[] = ['ADMIN', 'STORE_MANAGER', 'DELI_CHEF'];

export async function requireRecipeEditor() {
  const hooked = await userFromTestHook(managerStaffTestAuth(), RECIPE_EDITOR_ROLES);
  if (hooked) return hooked;
  const user = await requireSessionUser();
  if (!hasAnyRole(user, RECIPE_EDITOR_ROLES)) {
    throw new AuthError('Forbidden — your role cannot edit recipes.', 403);
  }
  return user;
}

const INVOICE_HISTORY_VIEWER_ROLES: RoleName[] = [
  'ADMIN',
  'STORE_MANAGER',
  'INVENTORY_MANAGER',
];

export async function requireInvoiceHistoryViewer() {
  const hooked = await userFromTestHook(managerStaffTestAuth(), INVOICE_HISTORY_VIEWER_ROLES);
  if (hooked) return hooked;
  const user = await requireSessionUser();
  if (!hasAnyRole(user, INVOICE_HISTORY_VIEWER_ROLES)) {
    throw new AuthError('Forbidden — your role cannot view saved invoices.', 403);
  }
  return user;
}

/** Admin or central inventory manager — shared catalog and supplier master data writes. */
export async function requireSharedCatalogEditor() {
  const mgr = managerStaffTestAuth();
  if (mgr) {
    const user = await mgr();
    if (!canEditSharedCatalogSubject(user)) {
      throw new AuthError('Forbidden — your role cannot edit shared catalog data.', 403);
    }
    return user;
  }
  const user = await requireSessionUser();
  if (!canEditSharedCatalogSubject(user)) {
    throw new AuthError('Forbidden — your role cannot edit shared catalog data.', 403);
  }
  return user;
}

export async function requireAllStoresInventoryViewer() {
  const user = await requireSessionUser();
  if (!canViewAllStoresInventorySubject(user)) {
    throw new AuthError('Forbidden — your role cannot view all-stores inventory.', 403);
  }
  return user;
}

export async function requireOperationalStaff() {
  const testAuth = operationalStaffTestAuth();
  if (testAuth) return testAuth();
  return requireRoles([
    'ADMIN',
    'STORE_MANAGER',
    'INVENTORY_MANAGER',
    'RECEIVING_CLERK',
    'FLOOR_STAFF',
    'DELI_CHEF',
    'PRODUCTION_STAFF',
  ] satisfies RoleName[]);
}