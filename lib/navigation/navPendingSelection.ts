import {
  resolveDisplaySelection,
  settlePendingSelection,
} from '@/lib/domains/ui/adminPendingSelection';

/** Same active rules the primary nav used before tap feedback. */
export function isPrimaryNavHrefActive(pathname: string, href: string): boolean {
  if (href === '/admin' && pathname.startsWith('/admin/executive')) return false;
  if (href === '/inventory' && pathname.startsWith('/inventory/floor')) return false;
  if (href === '/inventory/floor' && pathname.startsWith('/inventory/floor')) return true;
  return pathname === href || pathname.startsWith(`${href}/`);
}

/**
 * While a tap is in flight, only that href is selected.
 * With no pending tap, each link keeps its own pathname match.
 */
export function navItemAppearsActive(
  pathname: string,
  itemHref: string,
  pendingHref: string | null
): boolean {
  const committed = isPrimaryNavHrefActive(pathname, itemHref) ? itemHref : null;
  if (pendingHref !== null) {
    return resolveDisplaySelection(committed, pendingHref) === itemHref;
  }
  return resolveDisplaySelection(committed, null) === itemHref;
}

/** Spinner only for the tapped href that the pathname has not reached yet. */
export function navItemShowsPendingCue(
  pathname: string,
  itemHref: string,
  pendingHref: string | null
): boolean {
  if (pendingHref !== itemHref) return false;
  const committed = isPrimaryNavHrefActive(pathname, pendingHref) ? pendingHref : null;
  return settlePendingSelection(committed, pendingHref) !== null;
}

/**
 * Drop the in-flight href once the pathname catches it, or when the transition
 * ends (same-route click, abort, or a navigation that landed elsewhere).
 */
export function reconcileNavPendingHref(
  pathname: string,
  pendingHref: string | null,
  isPending: boolean
): string | null {
  if (pendingHref === null) return null;
  const committed = isPrimaryNavHrefActive(pathname, pendingHref) ? pendingHref : null;
  const settled = settlePendingSelection(committed, pendingHref);
  if (settled === null) return null;
  if (!isPending) return null;
  return pendingHref;
}

/** Plain left-clicks navigate in this tab. Modified and middle-clicks open a new tab. */
export function shouldInterceptNavClick(event: {
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}
