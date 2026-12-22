export const COUNT_WHOLE_STORE_VALUE = '__WHOLE_STORE__';

export type CountDepartmentChoice = { code: string; label: string };

export function countPickerDepartments(
  options: readonly { code: string; name: string }[]
): CountDepartmentChoice[] {
  return options
    .filter((row) => row.code !== 'UNCATEGORIZED')
    .map((row) => ({ code: row.code, label: row.name }));
}

export function defaultCountDepartment(choices: readonly CountDepartmentChoice[]): string | null {
  return choices[0]?.code ?? null;
}

export function buildDepartmentStartPayload(code: string) {
  return { scopeDepartment: code, scopeLocation: null as null };
}

export function parseCountDepartmentSelectValue(value: string): string {
  return value.trim() ? value : 'PRODUCE';
}