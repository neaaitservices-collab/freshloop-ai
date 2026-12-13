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
import {
  navItemAppearsActive,
  navItemShowsPendingCue,
  reconcileNavPendingHref,
  shouldInterceptNavClick,
} from '@/lib/navigation/navPendingSelection';
import { phoneBarItems } from '@/lib/navigation/phoneNav';
import { homePathForRole } from '@/lib/utils/roleRouting';
import { isManager, ROLE_LABELS, type RoleName } from '@/lib/utils/roles';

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

function withIcon(item: NavItem, role: RoleName | null): ShownNavItem {
  const icon = item.id === 'account' && role && !isManager(role) ? User : (ICONS[item.id] ?? User);
  return { ...item, icon };
}

function brandHref(role: RoleName | null): string {
  return homePathForRole(role ?? undefined);
}

function navNavigate(
  event: MouseEvent<HTMLAnchorElement>,
  href: string,
  setPendingHref: (href: string | null) => void,
  startTransition: (callback: () => void) => void,
  push: (url: string) => void
) {
  if (!shouldInterceptNavClick(event)) return;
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
  const [pendingHref, setPendingHref] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const mobileNavRef = useRef<HTMLElement | null>(null);
  const role = activeUser?.role ?? null;
  const items = navItemsForRole(role).map((item) => withIcon(item, role));
  const phoneNav = phoneBarItems(items);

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

  useEffect(() => {
    setPendingHref((current) => reconcileNavPendingHref(pathname, current, true));
  }, [pathname]);

  useEffect(() => {
    setPendingHref((current) => reconcileNavPendingHref(pathname, current, isPending));
  }, [pathname, isPending]);

  const navBusy =
    pendingHref !== null && navItemShowsPendingCue(pathname, pendingHref, pendingHref);

  function onNavigate(event: MouseEvent<HTMLAnchorElement>, href: string) {
    navNavigate(event, href, setPendingHref, startTransition, (url) => router.push(url));
  }

  return (
    <>
      <aside
        className={`sticky top-0 hidden h-screen shrink-0 flex-col border-r border-slate-800 bg-slate-950 md:flex ${
          collapsed ? 'w-[72px]' : 'w-56'
        }`}
      >
        <div className={`flex items-center gap-2 px-3 py-4 ${collapsed ? 'justify-center' : ''}`}>
          <Link href={brandHref(role)} className="flex items-center gap-2">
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
                active={navItemAppearsActive(pathname, item.href, pendingHref)}
                pending={navItemShowsPendingCue(pathname, item.href, pendingHref)}
                collapsed={collapsed}
                onNavigate={onNavigate}
              />
            ))}
        </nav>
        <div className="space-y-2 border-t border-slate-800 p-2">
          {collapsed ? null : activeUser ? (
            <div className="px-1">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Signed in
              </p>
              <p className="mt-1 truncate text-xs font-bold text-slate-100">{activeUser.name}</p>
              <p className="truncate text-xs text-slate-500">
                {ROLE_LABELS[activeUser.role]}
              </p>
              <button
                type="button"
                onClick={() => void signOutUser()}
                className="mt-2 w-full rounded-lg border border-slate-700 bg-slate-900/60 px-2 py-2 text-xs font-bold text-slate-300 hover:bg-slate-800"
              >
                Sign out
              </button>
            </div>
          ) : null}
          <button
            type="button"
            onClick={() => setCollapsed((current) => !current)}
            className="flex w-full items-center justify-center gap-2 rounded-xl px-2 py-2 text-xs font-bold text-slate-400 hover:bg-slate-800/50"
            aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'}
          >
            <PanelLeft className="h-4 w-4" />
            {collapsed ? null : 'Collapse'}
          </button>
        </div>
      </aside>

      <header className="sticky top-0 z-40 flex items-center justify-between gap-3 border-b border-slate-800 bg-slate-950/95 px-3 py-3 backdrop-blur-xl md:hidden">
        <Link href={brandHref(role)} className="flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-900/50 text-blue-200 ring-1 ring-blue-800/60">
            <Leaf className="h-4 w-4" />
          </span>
          <span className="text-sm font-black text-slate-100">FreshLoop</span>
        </Link>
        {activeUser ? (
          <button
            type="button"
            onClick={() => void signOutUser()}
            className="max-w-[11rem] truncate rounded-lg border border-slate-700 bg-slate-900/60 px-2 py-2 text-xs font-bold text-slate-100"
            title={`${activeUser.name} · ${ROLE_LABELS[activeUser.role]}`}
          >
            {activeUser.name}
          </button>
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
                active={navItemAppearsActive(pathname, shown.href, pendingHref)}
                pending={navItemShowsPendingCue(pathname, shown.href, pendingHref)}
                onNavigate={onNavigate}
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
  active,
  pending,
  onNavigate,
}: {
  item: ShownNavItem;
  active: boolean;
  pending: boolean;
  onNavigate: (event: MouseEvent<HTMLAnchorElement>, href: string) => void;
}) {
  const Icon = item.icon;
  const className = `flex min-h-11 w-full flex-col items-center justify-center gap-0.5 px-1 py-1 text-xs font-bold ${
    active ? 'text-emerald-400' : 'text-slate-500'
  }`;
  return (
    <Link
      href={item.href}
      className={className}
      title={item.label}
      aria-current={active ? 'page' : undefined}
      aria-busy={pending || undefined}
      onClick={(event) => onNavigate(event, item.href)}
    >
      <span className="relative inline-flex">
        <Icon className="h-5 w-5 shrink-0" />
        {pending ? (
          <Loader2 className="absolute -right-1.5 -top-1 size-3 animate-spin" aria-hidden />
        ) : null}
      </span>
      <span className="max-w-full truncate">{item.label}</span>
    </Link>
  );
}

function NavRow({
  item,
  active,
  pending,
  collapsed,
  onNavigate,
}: {
  item: ShownNavItem;
  active: boolean;
  pending: boolean;
  collapsed: boolean;
  onNavigate: (event: MouseEvent<HTMLAnchorElement>, href: string) => void;
}) {
  const Icon = item.icon;
  const className = `flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-bold transition ${
    collapsed ? 'justify-center' : ''
  } ${
    active
      ? 'bg-blue-900/40 text-slate-100 ring-1 ring-blue-800/70'
      : 'text-slate-300 hover:bg-slate-800/50 hover:text-slate-100'
  }`;
  return (
    <Link
      href={item.href}
      className={className}
      title={item.label}
      aria-current={active ? 'page' : undefined}
      aria-busy={pending || undefined}
      onClick={(event) => onNavigate(event, item.href)}
    >
      <Icon className="h-4 w-4 shrink-0" />
      {collapsed ? null : item.label}
      {pending ? <Loader2 className="size-3.5 shrink-0 animate-spin opacity-80" aria-hidden /> : null}
    </Link>
  );
}
