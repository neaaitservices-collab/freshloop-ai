import {
  canVisitWithEffectiveRoles,
  getEffectiveRoles,
  hasAnyRole,
  type RoleSubject,
} from '@/lib/auth/effectiveRoles';
import { canVisit, isManager, type RoleName } from '@/lib/utils/roles';

export interface NavItem {
  id: string;
  label: string;
  href: string;
  roles: RoleName[];
}

const NAV_ITEMS: NavItem[] = [
  {
    id: 'receive',
    label: 'Receive',
    href: '/receive',
    roles: ['ADMIN', 'STORE_MANAGER', 'INVENTORY_MANAGER', 'RECEIVING_CLERK'],
  },
  {
    id: 'suppliers',
    label: 'Suppliers',
    href: '/admin/suppliers',
    roles: ['ADMIN', 'STORE_MANAGER', 'INVENTORY_MANAGER', 'RECEIVING_CLERK'],
  },
  {
    id: 'inventory',
    label: 'Inventory',
    href: '/inventory',
    roles: ['ADMIN', 'STORE_MANAGER', 'INVENTORY_MANAGER', 'RECEIVING_CLERK', 'FLOOR_STAFF'],
  },
  {
    id: 'production',
    label: 'Production',
    href: '/production',
    roles: ['ADMIN', 'STORE_MANAGER', 'INVENTORY_MANAGER', 'DELI_CHEF', 'PRODUCTION_STAFF'],
  },
  {
    id: 'orders',
    label: 'Orders',
    href: '/orders',
    roles: ['ADMIN', 'STORE_MANAGER', 'INVENTORY_MANAGER'],
  },
  {
    id: 'account',
    label: 'Admin',
    href: '/admin',
    roles: [
      'ADMIN',
      'STORE_MANAGER',
      'INVENTORY_MANAGER',
      'RECEIVING_CLERK',
      'FLOOR_STAFF',
      'DELI_CHEF',
      'PRODUCTION_STAFF',
    ],
  },
];

/** Role-specific label and address. Href changes happen before the canVisit filter. */
export function presentNavItem(item: NavItem, role: RoleName | null): NavItem {
  if (item.id === 'account' && role && !isManager(role)) {
    return { ...item, label: 'Profile', href: '/profile' };
  }
  if (item.id === 'inventory' && role === 'FLOOR_STAFF') {
    return { ...item, label: 'Floor', href: '/inventory/floor' };
  }
  if (item.id === 'inventory' && role === 'RECEIVING_CLERK') {
    return { ...item, label: 'Stock', href: '/inventory' };
  }
  return item;
}

function presentNavItemForEffectiveRoles(item: NavItem, user: RoleSubject): NavItem {
  if (item.id === 'account' && !hasAnyRole(user, ['ADMIN', 'STORE_MANAGER'])) {
    return { ...item, label: 'Profile', href: '/profile' };
  }
  if (item.id === 'inventory') {
    if (hasAnyRole(user, ['ADMIN', 'STORE_MANAGER', 'INVENTORY_MANAGER'])) {
      return item;
    }
    if (hasAnyRole(user, ['RECEIVING_CLERK'])) {
      return { ...item, label: 'Stock', href: '/inventory' };
    }
    if (hasAnyRole(user, ['FLOOR_STAFF'])) {
      return { ...item, label: 'Floor', href: '/inventory/floor' };
    }
  }
  return item;
}

/** Nav entries for a role. Links are kept only when canVisit allows the href the user would open. */
export function navItemsForRole(
  role: RoleName | null,
  extraRoles: readonly RoleName[] = []
): NavItem[] {
  if (!role) {
    const visible = NAV_ITEMS.filter((item) => item.roles.includes('ADMIN'));
    const presented = visible.map((item) => presentNavItem(item, role));
    return [...presented].sort((a, b) => Number(b.id === 'account') - Number(a.id === 'account'));
  }

  if (extraRoles.length === 0) {
    const visible = NAV_ITEMS.filter((item) => item.roles.includes(role));
    const presented = visible.map((item) => presentNavItem(item, role));
    const permitted = presented.filter((item) => canVisit(role, item.href));
    if (isManager(role)) {
      return [...permitted].sort((a, b) => Number(b.id === 'account') - Number(a.id === 'account'));
    }
    return permitted;
  }

  const user: RoleSubject = { role, extraRoles };
  const effective = getEffectiveRoles(user);
  const visible = NAV_ITEMS.filter((item) => item.roles.some((allowed) => effective.includes(allowed)));
  const presented = visible.map((item) => presentNavItemForEffectiveRoles(item, user));
  const permitted = presented.filter((item) => canVisitWithEffectiveRoles(user, item.href));
  if (hasAnyRole(user, ['ADMIN', 'STORE_MANAGER'])) {
    return [...permitted].sort((a, b) => Number(b.id === 'account') - Number(a.id === 'account'));
  }
  return permitted;
}
