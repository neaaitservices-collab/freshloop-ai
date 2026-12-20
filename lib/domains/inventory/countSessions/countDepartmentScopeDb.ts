import { normalizeDepartmentCodeInput } from '@/lib/domains/catalog/departmentCode';
import { InventoryLedgerError } from '@/lib/domains/inventory/ledger';
import {
  loadDepartmentWriteRefs,
  type DepartmentWriteRef,
} from '@/lib/domains/inventory/departmentWrite';
import type { Prisma } from '@prisma/client';

export { loadDepartmentWriteRefs as loadCountDepartmentRefs };

function invalidDepartment(): never {
  throw new InventoryLedgerError('Invalid department.', 'DEPARTMENT_INVALID', 400);
}

export async function assertCountableDepartmentCodes(
  client: Pick<Prisma.TransactionClient, 'departmentRef'>,
  codes: readonly string[]
): Promise<Map<string, DepartmentWriteRef>> {
  const refs = await loadDepartmentWriteRefs(client);
  for (const raw of codes) {
    const code = normalizeDepartmentCodeInput(raw);
    if (!code) invalidDepartment();
    const ref = refs.get(code);
    if (!ref || !ref.active) invalidDepartment();
  }
  return refs;
}

export async function assertCountableDepartmentCode(
  client: Pick<Prisma.TransactionClient, 'departmentRef'>,
  code: string | null | undefined
): Promise<Map<string, DepartmentWriteRef>> {
  if (!code) {
    return loadDepartmentWriteRefs(client);
  }
  return assertCountableDepartmentCodes(client, [code]);
}