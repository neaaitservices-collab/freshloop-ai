export const DEPARTMENT_CODE_PATTERN = /^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$/;
export const DEPARTMENT_CODE_MAX = 32;

export function normalizeDepartmentCodeInput(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > DEPARTMENT_CODE_MAX) return null;
  const upper = trimmed.toUpperCase();
  return DEPARTMENT_CODE_PATTERN.test(upper) ? upper : null;
}