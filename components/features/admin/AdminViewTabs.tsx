'use client';

import { Suspense, useEffect, useState, useTransition, type MouseEvent } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Loader2, Settings } from 'lucide-react';
import {
  resolveDisplaySelection,
  settlePendingSelection,
} from '@/lib/domains/ui/adminPendingSelection';
import { cn } from '@/lib/utils/cn';
import { useRole } from '@/components/auth/RoleProvider';
import { canVisitWithEffectiveRoles } from '@/lib/auth/effectiveRoles';

const TABS = [
  { href: '/admin', label: 'Overview' },
  { href: '/admin/suppliers', label: 'Suppliers' },
  { href: '/admin/departments', label: 'Departments' },
] as const;

export const ADMIN_SETTINGS_TAB_HREF = '/admin/settings' as const;

export type AdminViewHref = (typeof TABS)[number]['href'];

export function isAdminViewTabActive(pathname: string, href: AdminViewHref): boolean {
  if (href === '/admin/suppliers') return pathname.startsWith('/admin/suppliers');
  if (href === '/admin/departments') return pathname.startsWith('/admin/departments');
  return pathname === '/admin';
}

export function selectedAdminViewHref(pathname: string): AdminViewHref | '' {
  return TABS.find((tab) => isAdminViewTabActive(pathname, tab.href))?.href ?? '';
}

/** Client route change for an admin tab. Unknown values are ignored. */
export function pushAdminView(push: (href: string) => void, href: string): void {
  const match = TABS.find((tab) => tab.href === href);
  if (match) push(match.href);
}

const DATE_KEYS = ['preset', 'from', 'to'] as const;

/** Overview keeps the shared date query. Other admin tabs do not. */
export function adminViewHref(href: string, params: { get(name: string): string | null }): string {
  if (href !== '/admin') return href;
  const next = new URLSearchParams();
  for (const key of DATE_KEYS) {
    const value = params.get(key);
    if (value) next.set(key, value);
  }
  const query = next.toString();
  return query ? `${href}?${query}` : href;
}

const focusRing =
  'focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400';

function navSelectionFromPath(pathname: string): AdminViewHref | null {
  const href = selectedAdminViewHref(pathname);
  return href === '' ? null : href;
}

/** Pure sync for admin tab pending state (committed change + transition end). */
export function reconcileAdminTabPendingHref(
  committedHref: AdminViewHref | null,
  pendingHref: AdminViewHref | null,
  isPending: boolean
): AdminViewHref | null {
  if (pendingHref === null) return null;
  const settled = settlePendingSelection(committedHref, pendingHref);
  if (settled === null) return null;
  if (!isPending) return null;
  return pendingHref;
}

function tabNavigate(
  event: MouseEvent<HTMLAnchorElement>,
  href: AdminViewHref,
  destination: string,
  setPendingHref: (href: AdminViewHref | null) => void,
  startTransition: (fn: () => void) => void,
  push: (url: string) => void
) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
    return;
  }
  event.preventDefault();
  setPendingHref(href);
  startTransition(() => {
    push(destination);
  });
}

function AdminViewTabLinks({ hrefFor }: { hrefFor: (href: AdminViewHref) => string }) {
  const router = useRouter();
  const pathname = usePathname();
  const { activeUser, loading: roleLoading } = useRole();
  const roleSubject = activeUser
    ? { role: activeUser.role, extraRoles: activeUser.extraRoles ?? [] }
    : null;
  const visibleTabs =
    roleLoading || !roleSubject
      ? TABS
      : TABS.filter((tab) => canVisitWithEffectiveRoles(roleSubject, tab.href));
  const showSettingsTab =
    roleLoading || !roleSubject
      ? true
      : canVisitWithEffectiveRoles(roleSubject, ADMIN_SETTINGS_TAB_HREF);
  const committedHref = navSelectionFromPath(pathname);
  const [pendingHref, setPendingHref] = useState<AdminViewHref | null>(null);
  const [isPending, startTransition] = useTransition();
  const navBusy = pendingHref !== null && pendingHref !== committedHref;

  useEffect(() => {
    setPendingHref((current) => settlePendingSelection(committedHref, current));
  }, [committedHref]);

  useEffect(() => {
    setPendingHref((current) => reconcileAdminTabPendingHref(committedHref, current, isPending));
  }, [isPending, committedHref]);

  return (
    <nav
      className="overflow-x-auto border-b border-slate-800 [scrollbar-width:none] sm:mx-0 [&::-webkit-scrollbar]:hidden"
      aria-label="Admin views"
      aria-busy={navBusy}
    >
      <ul className="flex gap-1.5 max-sm:w-full max-sm:justify-between max-sm:gap-0.5">
        {visibleTabs.map((tab) => {
          const displayedHref = resolveDisplaySelection(committedHref, pendingHref);
          const active =
            displayedHref !== null
              ? displayedHref === tab.href
              : isAdminViewTabActive(pathname, tab.href);
          const showSpinner = pendingHref === tab.href && pendingHref !== committedHref;
          return (
            <li key={tab.href} className="shrink-0">
              <Link
                href={hrefFor(tab.href)}
                aria-current={active ? 'page' : undefined}
                onClick={(event) =>
                  tabNavigate(event, tab.href, hrefFor(tab.href), setPendingHref, startTransition, (url) =>
                    router.push(url)
                  )
                }
                className={cn(
                  'inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap border-b-2 px-1 py-2 text-[13px] font-bold mr-2.5 max-sm:mr-1',
                  focusRing,
                  active
                    ? 'border-emerald-400 text-slate-50'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                )}
              >
                {tab.label}
                {showSpinner ? (
                  <Loader2 className="size-3.5 shrink-0 animate-spin opacity-80" aria-hidden />
                ) : null}
              </Link>
            </li>
          );
        })}
        {showSettingsTab ? (
          <li className="shrink-0">
            <Link
              href={ADMIN_SETTINGS_TAB_HREF}
              aria-current={pathname.startsWith(ADMIN_SETTINGS_TAB_HREF) ? 'page' : undefined}
              className={cn(
                'inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap border-b-2 px-1 py-2 text-[13px] font-bold mr-2.5 max-sm:mr-0',
                focusRing,
                pathname.startsWith(ADMIN_SETTINGS_TAB_HREF)
                  ? 'border-emerald-400 text-slate-50'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              )}
            >
              <Settings className="size-3.5 shrink-0" aria-hidden />
              Settings
            </Link>
          </li>
        ) : null}
      </ul>
    </nav>
  );
}

function AdminViewTabsLive() {
  const params = useSearchParams();
  return <AdminViewTabLinks hrefFor={(href) => adminViewHref(href, params)} />;
}

export function AdminViewTabs() {
  return (
    <Suspense fallback={<AdminViewTabLinks hrefFor={(href) => href} />}>
      <AdminViewTabsLive />
    </Suspense>
  );
}