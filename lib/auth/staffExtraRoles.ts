import { prisma } from '@/lib/db/prisma';
import { sanitizeExtraRoles } from '@/lib/auth/effectiveRoles';
import { isRoleName, type RoleName } from '@/lib/utils/roles';

export async function loadStaffExtraRoles(
  userId: string,
  primaryRole: RoleName
): Promise<RoleName[]> {
  try {
    const row = await prisma.user.findUnique({
      where: { id: userId },
      select: { extraRoles: true, role: true },
    });
    const role = row && isRoleName(row.role) ? row.role : primaryRole;
    return sanitizeExtraRoles(role, row?.extraRoles ?? []);
  } catch {
    return [];
  }
}

export async function saveStaffExtraRoles(userId: string, extraRoles: readonly RoleName[]): Promise<void> {
  await prisma.user.update({
    where: { id: userId },
    data: { extraRoles: [...extraRoles] },
  });
}

export function extraRolesEqual(a: readonly RoleName[], b: readonly RoleName[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((role, index) => role === b[index]);
}

export function rawExtraRolesIssue(extraRoles: unknown): 'admin' | 'unknown' | null {
  if (!Array.isArray(extraRoles)) return 'unknown';
  for (const value of extraRoles) {
    if (value === 'ADMIN') return 'admin';
    if (typeof value !== 'string' || !isRoleName(value)) return 'unknown';
  }
  return null;
}
