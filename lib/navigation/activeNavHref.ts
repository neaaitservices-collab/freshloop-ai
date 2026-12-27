export function isNavHrefActive(
  pathname: string,
  href: string,
  hasFloorItem: boolean
): boolean {
  if (href === '/admin' && pathname.startsWith('/admin/executive')) return false;
  if (href === '/inventory' && pathname.startsWith('/inventory/floor')) return !hasFloorItem;
  if (href === '/inventory/floor') {
    return pathname === '/inventory/floor' || pathname.startsWith('/inventory/floor/');
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function resolveCommittedNavHref(
  pathname: string,
  items: readonly { href?: string }[]
): string | null {
  const hasFloorItem = items.some((item) => item.href === '/inventory/floor');
  let best: string | null = null;
  let bestLen = -1;
  for (const item of items) {
    const href = item.href;
    if (!href) continue;
    if (!isNavHrefActive(pathname, href, hasFloorItem)) continue;
    if (href.length > bestLen) {
      bestLen = href.length;
      best = href;
    }
  }
  return best;
}