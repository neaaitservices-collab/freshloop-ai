export function resolveDisplaySelection<T>(committed: T, pending: T | null): T {
  return pending ?? committed;
}

export function settlePendingSelection<T>(committed: T, pending: T | null): T | null {
  if (pending === null) return null;
  return committed === pending ? null : pending;
}