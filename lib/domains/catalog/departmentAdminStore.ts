import { Department } from '@prisma/client';
import { isBuiltInDepartmentCode } from '@/lib/domains/catalog/departmentDeleteRules';
import { prisma, prismaErrorCode } from '@/lib/db/prisma';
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

function referenceWhere(row: { id: string; code: string }) {
  const or: Array<{ departmentId: string } | { department: Department }> = [{ departmentId: row.id }];
  if (isBuiltInDepartmentCode(row.code)) {
    or.push({ department: row.code as Department });
  }
  return { OR: or };
}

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
      if (prismaErrorCode(error) === 'P2002') {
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
      if (prismaErrorCode(error) === 'P2025') {
        return null;
      }
      throw error;
    }
  },
  async countReferences(row) {
    const where = referenceWhere(row);
    const sessionWhere =
      isBuiltInDepartmentCode(row.code)
        ? {
            OR: [
              { scopeDepartmentCode: row.code },
              { scopeDepartment: row.code as Department, scopeDepartmentCode: null },
            ],
          }
        : { scopeDepartmentCode: row.code };
    const requestWhere = {
      OR: [
        { departmentCodes: { has: row.code } },
        ...(isBuiltInDepartmentCode(row.code)
          ? [{ departments: { has: row.code as Department } }]
          : []),
      ],
    };
    const [products, invoiceLines, inventoryItems, countSessions, countRequests] = await Promise.all([
      prisma.product.count({ where }),
      prisma.invoiceLineItem.count({ where }),
      prisma.inventoryItem.count({ where }),
      prisma.countSession.count({ where: sessionWhere }),
      prisma.countRequest.count({ where: requestWhere }),
    ]);
    return products + invoiceLines + inventoryItems + countSessions + countRequests;
  },
  async deleteIfUnused(row) {
    try {
      const outcome = await prisma.$transaction(async (tx) => {
        const where = referenceWhere(row);
        const sessionWhere =
          isBuiltInDepartmentCode(row.code)
            ? {
                OR: [
                  { scopeDepartmentCode: row.code },
                  { scopeDepartment: row.code as Department, scopeDepartmentCode: null },
                ],
              }
            : { scopeDepartmentCode: row.code };
        const requestWhere = {
          OR: [
            { departmentCodes: { has: row.code } },
            ...(isBuiltInDepartmentCode(row.code)
              ? [{ departments: { has: row.code as Department } }]
              : []),
          ],
        };
        const [products, invoiceLines, inventoryItems, countSessions, countRequests] = await Promise.all([
          tx.product.count({ where }),
          tx.invoiceLineItem.count({ where }),
          tx.inventoryItem.count({ where }),
          tx.countSession.count({ where: sessionWhere }),
          tx.countRequest.count({ where: requestWhere }),
        ]);
        if (products + invoiceLines + inventoryItems + countSessions + countRequests > 0) {
          return 'in_use' as const;
        }
        const deleted = await tx.departmentRef.deleteMany({ where: { id: row.id } });
        if (deleted.count === 0) return 'not_found' as const;
        return 'deleted' as const;
      });
      if (outcome === 'deleted') invalidateDepartmentRefCaches();
      return outcome;
    } catch (error) {
      if (prismaErrorCode(error) === 'P2003') {
        return 'in_use';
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
