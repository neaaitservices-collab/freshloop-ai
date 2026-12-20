import { DEPARTMENT_REF_SEED } from '@/lib/domains/catalog/departmentRef';

const SEED_NAMES = new Map<string, string>(
  DEPARTMENT_REF_SEED.map((row) => [row.code, row.name])
);

function humaniseCode(code: string): string {
  return code
    .split('_')
    .map((part) => (part ? part.charAt(0) + part.slice(1).toLowerCase() : part))
    .join(' ');
}

export function resolveDepartmentName(
  code: string,
  names?: ReadonlyMap<string, string>
): string {
  const live = names?.get(code);
  if (live) return live;
  const seed = SEED_NAMES.get(code);
  if (seed) return seed;
  return humaniseCode(code);
}

export function namesMapFromRefs(
  refs: readonly { code: string; name: string }[]
): Map<string, string> {
  return new Map(refs.map((row) => [row.code, row.name]));
}

export function formatDepartmentList(
  codes: readonly string[],
  names?: ReadonlyMap<string, string>
): string {
  return codes.map((code) => resolveDepartmentName(code, names)).join(', ');
}