import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import {
  DepartmentAdminError,
  DEPARTMENT_CODE_TAKEN,
  type DepartmentAdminDb,
} from '@/lib/domains/catalog/departmentAdmin';
import type { DepartmentRefRecord } from '@/lib/domains/catalog/departmentRef';
import {
  departmentRefTableReady,
  invalidateDepartmentRefCaches,
} from '@/lib/domains/catalog/departmentRefStore';

import { parseProductPullOverride } from '@/lib/domains/inventory/pullSensitivity';
import { normalizeRotationMode } from '@/lib/domains/inventory/rotationMode';

function toRecord(row: {
  id: string;
  code: string;
  name: string;
  active: boolean;
  sortOrder: number;
  defaultRotationMode: string | null;
  defaultShelfLifeDays: number | null;
  defaultPullDays: number | null;
}): DepartmentRefRecord {
  const pull = parseProductPullOverride(row.defaultPullDays);
  const shelf =
    row.defaultShelfLifeDays !== null && row.defaultShelfLifeDays !== undefined
      ? Math.round(row.defaultShelfLifeDays)
      : null;
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    active: row.active,
    sortOrder: row.sortOrder,
    defaultRotationMode: row.defaultRotationMode
      ? normalizeRotationMode(row.defaultRotationMode)
      : null,
    defaultShelfLifeDays:
      shelf !== null && shelf >= 1 && shelf <= 365 ? shelf : null,
    defaultPullDays: pull,
  };
}

export const departmentAdminDb: DepartmentAdminDb = {
  ready: () => departmentRefTableReady(),
  async list() {
    const rows = await prisma.departmentRef.findMany({
      orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
    });
    return rows.map(toRecord);
  },
  async insert(row) {
    try {
      const saved = await prisma.departmentRef.create({
        data: {
          code: row.code,
          name: row.name,
          active: row.active,
          sortOrder: row.sortOrder,
        },
      });
      invalidateDepartmentRefCaches();
      return toRecord(saved);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new DepartmentAdminError(DEPARTMENT_CODE_TAKEN, 409);
      }
      throw error;
    }
  },
  async update(id, data) {
    try {
      const saved = await prisma.departmentRef.update({
        where: { id },
        data,
      });
      invalidateDepartmentRefCaches();
      return toRecord(saved);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        return null;
      }
      throw error;
    }
  },
};

export async function loadAdminDepartments(): Promise<{
  ready: boolean;
  departments: DepartmentRefRecord[];
}> {
  if (!(await departmentAdminDb.ready())) return { ready: false, departments: [] };
  return { ready: true, departments: await departmentAdminDb.list() };
}
