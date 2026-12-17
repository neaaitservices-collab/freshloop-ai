import { isAdmin, isManager, type RoleName } from '@/lib/utils/roles';

/**
 * UI visibility for POST /api/count-sessions.
 * That route calls requireManagerStaff, which allows the same roles as isManager.
 */
export function canStartCountSession(role: RoleName): boolean {
  return isManager(role);
}

/**
 * UI visibility for GET /api/admin/pos/status.
 * That route calls requireAdminStaff.
 */
export function canViewPosConnection(role: RoleName): boolean {
  return isAdmin(role);
}

/**
 * UI visibility for PATCH /api/admin/settings/labels.
 * That route calls requireAdminStaff.
 */
export function canSaveLabelFormat(role: RoleName): boolean {
  return isAdmin(role);
}
