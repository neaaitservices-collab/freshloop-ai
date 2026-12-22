import { resolveDepartmentName } from '@/lib/domains/catalog/departmentLabels';

export function departmentFilterLabel(option: { code: string; name: string }): string {
  const name = option.name.trim();
  if (name && name !== option.code) return name;
  return resolveDepartmentName(option.code);
}