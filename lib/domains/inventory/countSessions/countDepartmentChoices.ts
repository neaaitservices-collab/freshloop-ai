import type { Department } from '@prisma/client';

export const COUNT_DEPARTMENT_OPTIONS: ReadonlyArray<{ value: Department; label: string }> = [
  { value: 'PRODUCE', label: 'Produce' },
  { value: 'DAIRY', label: 'Dairy' },
  { value: 'BAKERY', label: 'Bakery' },
  { value: 'PANTRY', label: 'Pantry' },
  { value: 'DELI_KITCHEN', label: 'Deli / Kitchen' },
  { value: 'GROCERY', label: 'Grocery' },
  { value: 'BEER_ALCOHOL', label: 'Beer & Alcohol' },
] as const;

export const DEFAULT_COUNT_DEPARTMENT: Department = 'PRODUCE';

export function buildDepartmentStartPayload(department: Department) {
  return { scopeDepartment: department, scopeLocation: null as null };
}

export function parseCountDepartmentSelectValue(value: string): Department {
  const match = COUNT_DEPARTMENT_OPTIONS.find((option) => option.value === value);
  return match?.value ?? DEFAULT_COUNT_DEPARTMENT;
}