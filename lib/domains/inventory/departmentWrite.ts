import { Department } from '@prisma/client';
import { normalizeDepartmentCodeInput } from '@/lib/domains/catalog/departmentCode';
import { InventoryLedgerError } from '@/lib/domains/inventory/ledger';
import type { Prisma } from '@prisma/client';

const BUILT_IN_CODES = new Set<string>(Object.values(Department));

export type DepartmentWriteRef = {
  id: string;
  code: string;
  name: string;
  active: boolean;
};

export type DepartmentWritePlan = {
  department: Department;
  departmentId: string | null;
  code: string;
};

function invalidDepartment(): never {
  throw new InventoryLedgerError('Invalid department.', 'DEPARTMENT_INVALID', 400);
}

export function planDepartmentWrite(
  input: string | null | undefined,
  refs: ReadonlyMap<string, DepartmentWriteRef>,
  options?: { allowInactiveCode?: string | null }
): DepartmentWritePlan {
  if (input == null || (typeof input === 'string' && !input.trim())) {
    const code = 'UNCATEGORIZED';
    const ref = refs.get(code);
    return {
      department: 'UNCATEGORIZED',
      departmentId: ref?.id ?? null,
      code,
    };
  }
  const code = normalizeDepartmentCodeInput(input);
  if (!code) invalidDepartment();
  const ref = refs.get(code);
  if (!ref) invalidDepartment();
  if (!ref.active && code !== options?.allowInactiveCode) invalidDepartment();
  if (BUILT_IN_CODES.has(code)) {
    return { department: code as Department, departmentId: ref.id, code };
  }
  return { department: 'UNCATEGORIZED', departmentId: ref.id, code };
}

export async function loadDepartmentWriteRefs(
  client: Pick<Prisma.TransactionClient, 'departmentRef'>
): Promise<Map<string, DepartmentWriteRef>> {
  const rows = await client.departmentRef.findMany({
    select: { id: true, code: true, name: true, active: true },
  });
  return new Map(rows.map((row) => [row.code, row]));
}