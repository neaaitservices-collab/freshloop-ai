/** Shape of a Prisma.sql value. The class identity is not stable across client copies. */
export interface SqlFragment {
  strings: readonly string[];
  values: readonly unknown[];
  sql: string;
}

export function isSqlFragment(value: unknown): value is SqlFragment {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as { strings?: unknown; values?: unknown; sql?: unknown };
  return (
    Array.isArray(candidate.strings) &&
    candidate.strings.every((part) => typeof part === 'string') &&
    Array.isArray(candidate.values) &&
    typeof candidate.sql === 'string'
  );
}

/**
 * Rebuild nested SQL fragments with the live client's constructor.
 * A fragment from another copy of @prisma/client fails `instanceof` and is
 * sent as a bound parameter, so those columns never appear in the result.
 */
export function rebuildSqlValue(
  value: unknown,
  build: (strings: readonly string[], values: readonly unknown[]) => unknown
): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => rebuildSqlValue(item, build));
  }
  if (!isSqlFragment(value)) return value;
  return build(
    value.strings,
    value.values.map((item) => rebuildSqlValue(item, build))
  );
}

export function isTemplateStrings(value: unknown): value is TemplateStringsArray {
  if (!Array.isArray(value)) return false;
  const raw = (value as { raw?: unknown }).raw;
  return Array.isArray(raw);
}
