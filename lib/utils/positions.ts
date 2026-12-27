import type { RoleName } from '@/lib/utils/roles';

/** A store job. Choosing it is what grants platform access. */
export interface StaffPosition {
  label: string;
  role: RoleName;
  /** Plain-language access that follows this position. */
  access: string;
}

export const STAFF_POSITIONS: readonly StaffPosition[] = [
  {
    label: 'Owner',
    role: 'ADMIN',
    access: 'Full platform: staff, orders, operations, receive, inventory, production, and voice.',
  },
  {
    label: 'Store manager',
    role: 'STORE_MANAGER',
    access: 'Run the store: staff, orders, operations, receive, inventory, production, and voice.',
  },
  {
    label: 'Inventory',
    role: 'INVENTORY_MANAGER',
    access: 'Post invoices, manage inventory, approve counts, and place orders.',
  },
  {
    label: 'Back door',
    role: 'RECEIVING_CLERK',
    access: 'Scan deliveries into the pending queue and view stock.',
  },
  {
    label: 'Produce floor',
    role: 'FLOOR_STAFF',
    access: 'Floor inventory and the voice log.',
  },
  {
    label: 'Chef Production',
    role: 'DELI_CHEF',
    access: 'Production floor: start batches, confirm, and post to the ledger.',
  },
  {
    label: 'Production Staff',
    role: 'PRODUCTION_STAFF',
    access: 'Production floor: start batches, record quantities, and log waste (no ledger post).',
  },
];

const POSITION_LABEL_ALIASES: Readonly<Record<string, RoleName>> = {
  'deli production': 'DELI_CHEF',
  'deli kitchen': 'DELI_CHEF',
};

export function positionByLabel(label: string): StaffPosition | undefined {
  const normalized = label.trim().toLowerCase();
  const direct = STAFF_POSITIONS.find((position) => position.label.toLowerCase() === normalized);
  if (direct) return direct;
  const aliasRole = POSITION_LABEL_ALIASES[normalized];
  if (aliasRole) return STAFF_POSITIONS.find((position) => position.role === aliasRole);
  return undefined;
}

export function positionForRole(role: RoleName): StaffPosition {
  return (
    STAFF_POSITIONS.find((position) => position.role === role) ??
    STAFF_POSITIONS.find((position) => position.role === 'FLOOR_STAFF') ??
    STAFF_POSITIONS[0]
  );
}

/** Catalog position for a person, including older free-text titles that still have a role. */
export function positionForStaff(position: string, role: RoleName): StaffPosition {
  return positionByLabel(position) ?? positionForRole(role);
}

/** Floor and store leadership are front of house. Receiving and production are back. */
export function houseForRole(role: RoleName): 'Front' | 'Back' {
  if (role === 'RECEIVING_CLERK' || role === 'DELI_CHEF' || role === 'PRODUCTION_STAFF') {
    return 'Back';
  }
  return 'Front';
}

/** Department shown on the staff card. The stored position is the department name. */
export function departmentLabel(position: string, role: RoleName): string {
  const trimmed = position.trim();
  return trimmed || positionForRole(role).label;
}
