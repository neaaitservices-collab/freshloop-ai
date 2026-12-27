import { homePathForRole } from '@/lib/utils/roleRouting';

export const ROLES = [
  'ADMIN',
  'STORE_MANAGER',
  'INVENTORY_MANAGER',
  'RECEIVING_CLERK',
  'FLOOR_STAFF',
  'DELI_CHEF',
  'PRODUCTION_STAFF',
] as const;

export type RoleName = (typeof ROLES)[number];

/**
 * Narrowest existing role: floor inventory only.
 * Public signup assigns this and never a client-supplied role.
 */
export const LEAST_PRIVILEGED_ROLE: RoleName = 'FLOOR_STAFF';

export const ROLE_LABELS: Record<RoleName, string> = {
  ADMIN: 'Admin',
  STORE_MANAGER: 'Store manager',
  INVENTORY_MANAGER: 'Inventory manager',
  RECEIVING_CLERK: 'Receiving',
  FLOOR_STAFF: 'Floor',
  DELI_CHEF: 'Chef Production',
  PRODUCTION_STAFF: 'Production Staff',
};

export interface StaffUser {
  id: string;
  name: string;
  email: string;
  position: string;
  role: RoleName;
  hourlyRate?: number | null;
  /** ISO time set while the employee is deactivated. Null or absent means active. */
  deactivatedAt?: string | null;
  storeId?: string | null;
  storeName?: string | null;
  extraRoles?: RoleName[];
}

export function isRoleName(value: string): value is RoleName {
  return (ROLES as readonly string[]).includes(value);
}

const MANAGER_ROLES: RoleName[] = ['ADMIN', 'STORE_MANAGER'];

export const INVENTORY_MANAGER_ROLES: readonly RoleName[] = [
  'ADMIN',
  'STORE_MANAGER',
  'INVENTORY_MANAGER',
];

export function canManageInventory(role: RoleName): boolean {
  return INVENTORY_MANAGER_ROLES.includes(role);
}

export function canPostReceiving(role: RoleName): boolean {
  return INVENTORY_MANAGER_ROLES.includes(role);
}

export function isManager(role: RoleName): boolean {
  return MANAGER_ROLES.includes(role);
}

export function isAdmin(role: RoleName): boolean {
  return role === 'ADMIN';
}

/** Higher means more authority. Floor roles share one rank. */
const ROLE_RANK: Record<RoleName, number> = {
  ADMIN: 4,
  INVENTORY_MANAGER: 3,
  STORE_MANAGER: 2,
  RECEIVING_CLERK: 0,
  FLOOR_STAFF: 0,
  DELI_CHEF: 0,
  PRODUCTION_STAFF: 0,
};

/** True when `target` has the same authority as `actor` or more. */
export function roleAtOrAbove(actor: RoleName, target: RoleName): boolean {
  return ROLE_RANK[target] >= ROLE_RANK[actor];
}

export function homeForRole(role: RoleName): string {
  return homePathForRole(role);
}

function productionKitchenPaths(path: string): boolean {
  return (
    path === '/production' ||
    path.startsWith('/production/') ||
    path === '/kitchen' ||
    path.startsWith('/kitchen/')
  );
}

function productionRoleBlocksInventory(role: RoleName, path: string): boolean {
  return (
    (role === 'DELI_CHEF' || role === 'PRODUCTION_STAFF') &&
    (path === '/inventory' || path.startsWith('/inventory/'))
  );
}

export function canVisit(role: RoleName, pathname: string): boolean {
  const path = pathname.split('?')[0];

  if (
    path === '/login' ||
    path === '/signup' ||
    path === '/forgot-password' ||
    path === '/reset-password' ||
    path.startsWith('/api/auth')
  ) {
    return true;
  }

  // Every signed-in role may open their own profile. Session checks stay in the page and API.
  if (path === '/profile') return true;

  if (path === '/admin/suppliers' || path.startsWith('/admin/suppliers/')) {
    return (
      isManager(role) ||
      role === 'INVENTORY_MANAGER' ||
      role === 'RECEIVING_CLERK'
    );
  }

  if (path === '/admin' || path.startsWith('/admin/')) {
    return isManager(role);
  }

  if (isManager(role)) return true;
  if (path === '/orders' || path.startsWith('/orders/')) return canManageInventory(role);
  if (path === '/operations' || path.startsWith('/operations/')) return false;

  if (productionRoleBlocksInventory(role, path)) {
    return false;
  }

  if (path === '/inventory/floor' || path.startsWith('/inventory/floor/')) {
    return true;
  }

  if (role === 'INVENTORY_MANAGER') {
    return (
      path === '/receive' ||
      path.startsWith('/receive/') ||
      path === '/inventory' ||
      path.startsWith('/inventory/') ||
      path === '/orders' ||
      path.startsWith('/orders/') ||
      path === '/production' ||
      path.startsWith('/production/') ||
      path === '/kitchen' ||
      path.startsWith('/kitchen/') ||
      path === '/recipes' ||
      path.startsWith('/recipes/')
    );
  }
  if (role === 'RECEIVING_CLERK') {
    return (
      path === '/receive' ||
      path.startsWith('/receive/') ||
      path === '/inventory' ||
      path.startsWith('/inventory/')
    );
  }
  if (role === 'FLOOR_STAFF') {
    return (
      path === '/inventory/floor' ||
      path.startsWith('/inventory/floor/') ||
      path === '/inventory/counts' ||
      path.startsWith('/inventory/counts/')
    );
  }
  if (role === 'DELI_CHEF' || role === 'PRODUCTION_STAFF') {
    return productionKitchenPaths(path);
  }
  return false;
}