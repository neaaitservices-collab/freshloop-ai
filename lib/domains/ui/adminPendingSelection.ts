export function resolveDisplaySelection<T>(committed: T, pending: T | null): T {
  return pending ?? committed;
}

export function settlePendingSelection<T>(committed: T, pending: T | null): T | null {
  if (pending === null) return null;
  return committed === pending ? null : pending;
}

/** Clears optimistic nav/tab pending once the route settles or the transition ends. */
export function reconcileNavPendingHref(
  committedHref: string | null,
  pendingHref: string | null,
  isPending: boolean
): string | null {
  if (pendingHref === null) return null;
  const settled = settlePendingSelection(committedHref, pendingHref);
  if (settled === null) return null;
  if (!isPending) return null;
  return pendingHref;
}