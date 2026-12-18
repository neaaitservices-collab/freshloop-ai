import { DEPARTMENT_REF_IDS } from '@/lib/domains/catalog/departmentRef';

export const BUILT_IN_DEPARTMENT_CODES = Object.keys(DEPARTMENT_REF_IDS);

export const DEPARTMENT_BUILT_IN_NOT_DELETED =
  'Built-in departments cannot be deleted. Deactivate it instead.';

export const DEPARTMENT_IN_USE_NOT_DELETED =
  'This department is used by products, invoice lines or inventory. Deactivate it instead.';

export function isBuiltInDepartmentCode(code: string): boolean {
  return (BUILT_IN_DEPARTMENT_CODES as readonly string[]).includes(code);
}