'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRole } from '@/components/auth/RoleProvider';
import { locationLabel } from '@/lib/domains/inventory/locationLabel';
import type { AssignedDraftSession } from '@/lib/domains/inventory/countSessions/countSessionAssignment';
import { canManageInventory, type RoleName } from '@/lib/utils/roles';
import { useDepartmentNames } from '@/hooks/use-department-options';

const REFRESH_MS = 60_000;

type BannerState = {
  sessions: AssignedDraftSession[];
  cycleDueLabel: string | null;
};

const EMPTY_STATE: BannerState = { sessions: [], cycleDueLabel: null };

function sessionScopeLabel(session: AssignedDraftSession, names: ReadonlyMap<string, string>): string {
  if (session.scopeDepartment) {
    return names.get(session.scopeDepartment) ?? session.scopeDepartment;
  }
  if (session.scopeLocation) {
    return locationLabel(session.scopeLocation);
  }
  return 'Full count';
}

function roleSeesBanner(role: RoleName | undefined): boolean {
  if (!role) return false;
  if (role === 'DELI_CHEF') return false;
  return canManageInventory(role) || role === 'RECEIVING_CLERK' || role === 'FLOOR_STAFF';
}

function bannerForState(
  role: RoleName,
  state: BannerState,
  names: ReadonlyMap<string, string>
): { href: string; text: string; tone: 'emerald' | 'amber' } | null {
  const manager = canManageInventory(role);

  if (!manager) {
    const assigned = state.sessions;
    if (assigned.length === 0) return null;
    if (assigned.length === 1) {
      const row = assigned[0]!;
      return {
        href: `/inventory/counts/${row.id}`,
        text: `Blind count assigned — ${sessionScopeLabel(row, names)}`,
        tone: 'emerald',
      };
    }
    return {
      href: '/inventory/counts',
      text: `${assigned.length} blind counts assigned — tap to open`,
      tone: 'emerald',
    };
  }

  const inProgress = state.sessions.length;
  const dueLabel = state.cycleDueLabel;
  if (!dueLabel && inProgress === 0) return null;

  let text: string;
  if (dueLabel && inProgress > 0) {
    const progress =
      inProgress === 1 ? '1 in progress' : `${inProgress} in progress`;
    text = `Count due — ${dueLabel} · ${progress}`;
  } else if (dueLabel) {
    text = `Count due — ${dueLabel}`;
  } else {
    text =
      inProgress === 1
        ? '1 count in progress'
        : `${inProgress} counts in progress`;
  }

  return { href: '/inventory/counts', text, tone: 'amber' };
}

export function CountBanner() {
  const pathname = usePathname();
  const { activeUser } = useRole();
  const departmentNames = useDepartmentNames();
  const role = activeUser?.role;
  const [state, setState] = useState<BannerState>(EMPTY_STATE);
  const stateRef = useRef(state);
  stateRef.current = state;
  const inFlight = useRef(false);

  const normalizedPath = pathname.split('?')[0] ?? '';
  const hiddenOnCounts =
    normalizedPath === '/inventory/counts' ||
    normalizedPath.startsWith('/inventory/counts/');

  const refresh = useCallback(async () => {
    if (typeof document !== 'undefined' && document.hidden) return;
    if (!roleSeesBanner(role)) return;
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      let nextSessions = stateRef.current.sessions;
      const sessionsRes = await fetch('/api/count-sessions/my-assignments', {
        cache: 'no-store',
      });
      if (sessionsRes.ok) {
        const sessionsJson = (await sessionsRes.json()) as {
          sessions?: AssignedDraftSession[];
        };
        nextSessions = sessionsJson.sessions ?? [];
      }

      let cycleDueLabel = stateRef.current.cycleDueLabel;
      if (role && canManageInventory(role)) {
        const dueRes = await fetch('/api/count-sessions/cycle-due', { cache: 'no-store' });
        if (dueRes.ok) {
          const dueJson = (await dueRes.json()) as {
            due?: { due?: boolean; label?: string };
          };
          cycleDueLabel =
            dueJson.due?.due && dueJson.due.label ? dueJson.due.label : null;
        }
      } else {
        cycleDueLabel = null;
      }

      setState({ sessions: nextSessions, cycleDueLabel });
    } catch {
      // keep last banner
    } finally {
      inFlight.current = false;
    }
  }, [role]);

  useEffect(() => {
    void refresh();
  }, [refresh, normalizedPath]);

  useEffect(() => {
    const onFocus = () => void refresh();
    const onVis = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVis);
    const interval = window.setInterval(() => void refresh(), REFRESH_MS);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVis);
      window.clearInterval(interval);
    };
  }, [refresh]);

  if (hiddenOnCounts || !roleSeesBanner(role)) return null;

  const view = role ? bannerForState(role, state, departmentNames) : null;
  if (!view) return null;

  const classes =
    view.tone === 'emerald'
      ? 'border-emerald-700 bg-emerald-950 text-emerald-100'
      : 'border-amber-700 bg-amber-950 text-amber-100';

  return (
    <Link
      href={view.href}
      role="status"
      className={`sticky top-[3.5625rem] z-30 flex min-h-11 w-full items-center justify-center border-b px-4 text-center text-xs font-bold md:static ${classes}`}
    >
      {view.text}
    </Link>
  );
}