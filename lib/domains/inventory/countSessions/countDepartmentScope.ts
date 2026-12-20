import { Department, Prisma } from '@prisma/client';
import type { DepartmentWriteRef } from '@/lib/domains/inventory/departmentWrite';

const BUILT_IN_CODES = new Set<string>(Object.values(Department));

export function effectiveScopeDepartment(row: {
  scopeDepartment: string | null;
  scopeDepartmentCode?: string | null;
}): string | null {
  return row.scopeDepartmentCode ?? row.scopeDepartment;
}

export function effectiveRequestDepartments(row: {
  departments: readonly string[];
  departmentCodes?: readonly string[];
}): string[] {
  const codes = row.departmentCodes ?? [];
  if (codes.length > 0) {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const code of codes) {
      if (!code || seen.has(code)) continue;
      seen.add(code);
      out.push(code);
    }
    return out;
  }
  return [...row.departments];
}

export function planCountScopeWrite(
  code: string | null,
  refs: ReadonlyMap<string, DepartmentWriteRef>
): { scopeDepartment: Department | null; scopeDepartmentCode: string | null } {
  if (!code) {
    return { scopeDepartment: null, scopeDepartmentCode: null };
  }
  const ref = refs.get(code);
  if (!ref) {
    return { scopeDepartment: null, scopeDepartmentCode: null };
  }
  if (BUILT_IN_CODES.has(code)) {
    return {
      scopeDepartment: code as Department,
      scopeDepartmentCode: code,
    };
  }
  return {
    scopeDepartment: 'UNCATEGORIZED',
    scopeDepartmentCode: code,
  };
}

export function planCountRequestDepartmentsWrite(
  codes: readonly string[],
  refs: ReadonlyMap<string, DepartmentWriteRef>
): { departments: Department[]; departmentCodes: string[] } {
  const departmentCodes: string[] = [];
  const seenCodes = new Set<string>();
  const departments: Department[] = [];
  let uncategorizedAdded = false;
  for (const raw of codes) {
    if (seenCodes.has(raw)) continue;
    seenCodes.add(raw);
    departmentCodes.push(raw);
    if (!refs.has(raw)) continue;
    if (BUILT_IN_CODES.has(raw)) {
      departments.push(raw as Department);
    } else if (!uncategorizedAdded) {
      departments.push('UNCATEGORIZED');
      uncategorizedAdded = true;
    }
  }
  return { departments, departmentCodes };
}

export function productDepartmentWhere(
  code: string,
  refs: ReadonlyMap<string, DepartmentWriteRef>
): Prisma.ProductWhereInput {
  const ref = refs.get(code);
  if (!ref) {
    return { id: { in: [] } };
  }
  if (BUILT_IN_CODES.has(code)) {
    return {
      OR: [{ departmentId: ref.id }, { departmentId: null, department: code as Department }],
    };
  }
  return { departmentId: ref.id };
}

export function productMatchesDepartment(
  product: { department: string; departmentId: string | null },
  code: string,
  refs: ReadonlyMap<string, DepartmentWriteRef>
): boolean {
  const ref = refs.get(code);
  if (!ref) return false;
  if (product.departmentId) {
    return product.departmentId === ref.id;
  }
  if (BUILT_IN_CODES.has(code)) {
    return product.department === code;
  }
  return false;
}