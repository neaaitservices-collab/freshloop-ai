'use client';

import React, { useEffect, useLayoutEffect, useRef, useState, useTransition, type MouseEvent } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  ChefHat,
  ClipboardList,
  Leaf,
  Loader2,
  Package,
  PanelLeft,
  User,
  Users,
  Warehouse,
  Truck,
} from 'lucide-react';
import { useRole } from '@/components/auth/RoleProvider';
import { navItemsForRole, type NavItem } from '@/lib/navigation/navItems';
import { phoneBarItems } from '@/lib/navigation/phoneNav';
import { homePathForRole } from '@/lib/utils/roleRouting';
import { hasAnyRole } from '@/lib/auth/effectiveRoles';
import { isManager, ROLE_LABELS, type RoleName } from '@/lib/utils/roles';
import {
  reconcileNavPendingHref,
  resolveDisplaySelection,
  settlePendingSelection,
} from '@/lib/domains/ui/adminPendingSelection';
import { FOCUS_RING } from '@/lib/ui/focusRing';
import { isNavHrefActive, resolveCommittedNavHref } from '@/lib/navigation/activeNavHref';
import { cn } from '@/lib/utils/cn';

type NavIcon = React.ComponentType<{ className?: string }>;

const ICONS: Record<string, NavIcon> = {
  receive: Package,
  suppliers: Truck,
  inventory: Warehouse,
  production: ChefHat,
  orders: ClipboardList,
  account: Users,
};

interface ShownNavItem extends NavItem {
  icon: NavIcon;
}

function withIcon(
  item: NavItem,
  role: RoleName | null,
  extraRoles: readonly RoleName[] = []
): ShownNavItem {
  const manager =
    role != null &&
    (extraRoles.length === 0
      ? isManager(role)
      : hasAnyRole({ role, extraRoles }, ['ADMIN', 'STORE_MANAGER']));
  const icon = item.id === 'account' && role && !manager ? User : (ICONS[item.id] ?? User);
  return { ...item, icon };
}

function brandHref(role: RoleName | null): string {
  return homePathForRole(role ?? undefined);
}

function navLinkNavigate(
  event: MouseEvent<HTMLAnchorElement>,
  href: string,
  setPendingHref: (href: string | null) => void,
  startTransition: (fn: () => void) => void,
  push: (url: string) => void
) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
    return;
  }
  event.preventDefault();
  setPendingHref(href);
  startTransition(() => {
    push(href);
  });
}

function syncMobileNavHeightCssVar(navEl: HTMLElement | null) {
  if (typeof document === 'undefined') return;
  if (!navEl) {
    document.documentElement.style.removeProperty('--freshloop-mobile-nav-h');
    return;
  }
  const style = window.getComputedStyle(navEl);
  const rect = navEl.getBoundingClientRect();
  if (style.display === 'none' || rect.height < 1) {
    document.documentElement.style.removeProperty('--freshloop-mobile-nav-h');
    return;
  }
  const h = Math.ceil(rect.height);
  document.documentElement.style.setProperty('--freshloop-mobile-nav-h', `${h}px`);
}

export function Navigation() {
  const pathname = usePathname();
  const router = useRouter();
  const { activeUser, signOutUser } = useRole();
  const [collapsed, setCollapsed] = useState(false);
  const mobileNavRef = useRef<HTMLElement | null>(null);
  const role = activeUser?.role ?? null;
  const extraRoles = activeUser?.extraRoles ?? [];
  const items = navItemsForRole(role, extraRoles).map((item) => withIcon(item, role, extraRoles));
  const phoneNav = phoneBarItems(items);
  const desktopCommittedHref = resolveCommittedNavHref(pathname, items);
  const phoneCommittedHref = resolveCommittedNavHref(pathname, phoneNav);
  const desktopHasFloorItem = items.some((item) => item.href === '/inventory/floor');
  const phoneHasFloorItem = phoneNav.some((item) => item.href === '/inventory/floor');
  const [pendingHref, setPendingHref] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const navBusy =
    pendingHref !== null &&
    pendingHref !== desktopCommittedHref &&
    pendingHref !== phoneCommittedHref;

  useEffect(() => {
    setPendingHref((current) => settlePendingSelection(desktopCommittedHref, current));
  }, [desktopCommittedHref]);

  useEffect(() => {
    setPendingHref((current) => reconcileNavPendingHref(desktopCommittedHref, current, isPending));
  }, [isPending, desktopCommittedHref]);

  useLayoutEffect(() => {
    const el = mobileNavRef.current;
    if (!el) return;

    const run = () => syncMobileNavHeightCssVar(el);
    run();

    const ro = new ResizeObserver(run);
    ro.observe(el);

    window.addEventListener('orientationchange', run);
    const mq = window.matchMedia('(max-width: 767px)');
    const onMq = () => run();
    mq.addEventListener('change', onMq);

    return () => {
      ro.disconnect();
      window.removeEventListener('orientationchange', run);
      mq.removeEventListener('change', onMq);
      document.documentElement.style.removeProperty('--freshloop-mobile-nav-h');
    };
  }, [phoneNav.length, pathname]);

  const desktopDisplayedHref = resolveDisplaySelection(desktopCommittedHref, pendingHref);
  const phoneDisplayedHref = resolveDisplaySelection(phoneCommittedHref, pendingHref);

  return (
    <>
      <aside
        className={cn(
          'sticky top-0 hidden h-screen shrink-0 flex-col border-r border-slate-800 bg-slate-950 md:flex',
          collapsed ? 'w-[72px]' : 'w-56'
        )}
      >
        <div className={cn('flex items-center gap-2 px-3 py-4', collapsed ? 'justify-center' : '')}>
          <Link href={brandHref(role)} className={cn('flex items-center gap-2', FOCUS_RING)}>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-900/50 text-blue-200 ring-1 ring-blue-800/60">
              <Leaf className="h-5 w-5" />
            </span>
            {collapsed ? null : <span className="text-base font-black text-slate-100">FreshLoop</span>}
          </Link>
        </div>
        <nav className="flex-1 space-y-1 px-2" aria-busy={navBusy}>
          {items.map((item) => (
            <NavRow
              key={item.id}
              item={item}
              pathname={pathname}
              displayedHref={desktopDisplayedHref}
              pendingHref={pendingHref}
              committedHref={desktopCommittedHref}
              hasFloorItem={desktopHasFloorItem}
              collapsed={collapsed}
              onNavigate={(event, href) =>
                navLinkNavigate(event, href, setPendingHref, startTransition, (url) => router.push(url))
              }
            />
          ))}
        </nav>
        <div className="space-y-2 border-t border-slate-800 p-2">
          {collapsed ? null : activeUser ? (
            <div className="px-1">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-500">Signed in</p>
              <p className="mt-1 truncate text-xs font-bold text-slate-100">{activeUser.name}</p>
              <p className="truncate text-xs text-slate-500">{ROLE_LABELS[activeUser.role]}</p>
              <button
                type="button"
                onClick={() => void signOutUser()}
                className={cn(
                  'mt-2 w-full rounded-lg border border-slate-700 bg-slate-900/60 px-2 py-2 text-xs font-bold text-slate-300 hover:bg-slate-800',
                  FOCUS_RING
                )}
              >
                Sign out
              </button>
            </div>
          ) : null}
          <button
            type="button"
            onClick={() => setCollapsed((current) => !current)}
            className={cn(
              'flex w-full items-center justify-center gap-2 rounded-xl px-2 py-2 text-xs font-bold text-slate-400 hover:bg-slate-800/50',
              FOCUS_RING
            )}
            aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'}
          >
            <PanelLeft className="h-4 w-4" />
            {collapsed ? null : 'Collapse'}
          </button>
        </div>
      </aside>

      <header className="sticky top-0 z-40 flex items-center justify-between gap-3 border-b border-slate-800 bg-slate-950/95 px-3 py-3 backdrop-blur-xl md:hidden">
        <Link href={brandHref(role)} className={cn('flex items-center gap-2', FOCUS_RING)}>
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-900/50 text-blue-200 ring-1 ring-blue-800/60">
            <Leaf className="h-4 w-4" />
          </span>
          <span className="text-sm font-black text-slate-100">FreshLoop</span>
        </Link>
        {activeUser ? (
          <div className="flex min-w-0 items-center gap-1.5">
            <Link
              href="/profile"
              className={cn(
                'max-w-[9rem] truncate rounded-lg border border-slate-700 bg-slate-900/60 px-2 py-2 text-xs font-bold text-slate-100',
                FOCUS_RING
              )}
              aria-label="Open profile"
              title={`${activeUser.name} · ${ROLE_LABELS[activeUser.role]}`}
            >
              {activeUser.name}
            </Link>
            <button
              type="button"
              onClick={() => void signOutUser()}
              className={cn(
                'shrink-0 rounded-lg border border-slate-700 bg-slate-900/60 px-2 py-2 text-xs font-bold text-slate-300 hover:bg-slate-800',
                FOCUS_RING
              )}
            >
              Sign out
            </button>
          </div>
        ) : null}
      </header>

      <nav
        ref={mobileNavRef}
        className="fixed inset-x-0 bottom-0 z-40 border-t border-slate-800 bg-slate-950/95 px-1 pb-[max(0.35rem,env(safe-area-inset-bottom))] pt-1 backdrop-blur-xl md:hidden"
        aria-label="Primary"
        aria-busy={navBusy}
      >
        <ul
          className="grid"
          style={{
            gridTemplateColumns: `repeat(${Math.max(phoneNav.length, 1)}, minmax(0, 1fr))`,
          }}
        >
          {phoneNav.map((shown) => (
            <li key={shown.id} className="min-w-0">
              <PhoneNavLink
                item={shown}
                pathname={pathname}
                displayedHref={phoneDisplayedHref}
                pendingHref={pendingHref}
                committedHref={phoneCommittedHref}
                hasFloorItem={phoneHasFloorItem}
                onNavigate={(event, href) =>
                  navLinkNavigate(event, href, setPendingHref, startTransition, (url) => router.push(url))
                }
              />
            </li>
          ))}
        </ul>
      </nav>
    </>
  );
}

function PhoneNavLink({
  item,
  pathname,
  displayedHref,
  pendingHref,
  committedHref,
  hasFloorItem,
  onNavigate,
}: {
  item: ShownNavItem;
  pathname: string;
  displayedHref: string | null;
  pendingHref: string | null;
  committedHref: string | null;
  hasFloorItem: boolean;
  onNavigate: (event: MouseEvent<HTMLAnchorElement>, href: string) => void;
}) {
  const Icon = item.icon;
  const href = item.href ?? '/';
  const active =
    displayedHref !== null
      ? displayedHref === href
      : item.href
        ? isNavHrefActive(pathname, href, hasFloorItem)
        : false;
  const showSpinner = pendingHref === href && pendingHref !== committedHref;
  const className = cn(
    'flex min-h-11 w-full flex-col items-center justify-center gap-0.5 px-1 py-1 text-xs font-bold',
    active ? 'text-emerald-400' : 'text-slate-500',
    FOCUS_RING
  );
  return (
    <Link
      href={href}
      className={className}
      title={item.label}
      aria-current={active ? 'page' : undefined}
      onClick={(event) => onNavigate(event, href)}
    >
      <span className="relative flex items-center justify-center">
        <Icon className={cn('h-5 w-5 shrink-0', showSpinner ? 'animate-pulse' : '')} />
        {showSpinner ? (
          <Loader2
            className="absolute -right-2 -top-1 size-3 shrink-0 animate-spin opacity-80"
            aria-hidden
          />
        ) : null}
      </span>
      <span className="max-w-full truncate">{item.label}</span>
    </Link>
  );
}

function NavRow({
  item,
  pathname,
  displayedHref,
  pendingHref,
  committedHref,
  hasFloorItem,
  collapsed,
  onNavigate,
}: {
  item: ShownNavItem;
  pathname: string;
  displayedHref: string | null;
  pendingHref: string | null;
  committedHref: string | null;
  hasFloorItem: boolean;
  collapsed: boolean;
  onNavigate: (event: MouseEvent<HTMLAnchorElement>, href: string) => void;
}) {
  const Icon = item.icon;
  const href = item.href ?? '/';
  const active =
    displayedHref !== null
      ? displayedHref === href
      : item.href
        ? isNavHrefActive(pathname, href, hasFloorItem)
        : false;
  const showSpinner = pendingHref === href && pendingHref !== committedHref;
  const className = cn(
    'flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-bold transition',
    collapsed ? 'justify-center' : '',
    active
      ? 'bg-blue-900/40 text-slate-100 ring-1 ring-blue-800/70'
      : 'text-slate-300 hover:bg-slate-800/50 hover:text-slate-100',
    FOCUS_RING
  );
  return (
    <Link
      href={href}
      className={className}
      title={item.label}
      aria-current={active ? 'page' : undefined}
      onClick={(event) => onNavigate(event, href)}
    >
      <Icon className={cn('h-4 w-4 shrink-0', showSpinner ? 'animate-pulse' : '')} />
      {collapsed ? null : item.label}
      {showSpinner && !collapsed ? (
        <Loader2 className="ml-auto size-3.5 shrink-0 animate-spin opacity-80" aria-hidden />
      ) : null}
    </Link>
  );
}