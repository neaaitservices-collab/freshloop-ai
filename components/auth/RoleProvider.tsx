'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { Session } from 'next-auth';
import { SessionProvider, signOut, useSession } from 'next-auth/react';
import { STAFF_ROSTER_LOAD_ERROR } from '@/lib/domains/http/clientLoadFailure';
import { hasAnyRole } from '@/lib/auth/effectiveRoles';
import type { RoleName, StaffUser } from '@/lib/utils/roles';
import { isRoleName } from '@/lib/utils/roles';

interface RoleContextValue {
  users: StaffUser[];
  activeUser: StaffUser | null;
  loading: boolean;
  /** @deprecated Demo impersonation removed — triggers sign-out. */
  setActiveUserId: (id: string) => void;
  /** Latest staff row from the server segment that just rendered. */
  applyServerUser: (user: StaffUser | null) => void;
  /** Replace or insert one staff row in the roster without refetching. */
  applyStaffUser: (user: StaffUser) => void;
  refresh: () => Promise<void>;
  signOutUser: () => Promise<void>;
  rosterError: string | null;
}

const RoleContext = createContext<RoleContextValue | null>(null);

function extraRolesEqual(
  left: readonly RoleName[] | undefined,
  right: readonly RoleName[] | undefined
): boolean {
  const a = left ?? [];
  const b = right ?? [];
  if (a.length !== b.length) return false;
  return a.every((role, index) => role === b[index]);
}

let inflightUsersPromise: Promise<StaffUser[] | null> | null = null;

async function fetchUsersCoalesced(): Promise<StaffUser[] | null> {
  if (inflightUsersPromise) return inflightUsersPromise;
  inflightUsersPromise = fetch('/api/users', { cache: 'no-store' })
    .then(async (response) => {
      if (!response.ok) return null;
      const json = await response.json();
      if (json?.success && Array.isArray(json.users)) {
        return json.users as StaffUser[];
      }
      return null;
    })
    .catch(() => null)
    .finally(() => {
      inflightUsersPromise = null;
    });
  return inflightUsersPromise;
}

function RoleContextInner({ children }: { children: React.ReactNode }) {
  const { data: session, status, update } = useSession();
  const loading = status === 'loading';

  const userId = session?.user?.id ?? '';
  const userEmail = session?.user?.email ?? '';
  const userName = session?.user?.name ?? '';
  const userPosition = session?.user?.position ?? '';
  const userRoleRaw = session?.user?.role ?? '';
  const userHourlyRate = session?.user?.hourlyRate;
  const userExtraRoles = session?.user?.extraRoles;

  const sessionUser = useMemo<StaffUser | null>(() => {
    if (!userId || !userEmail) return null;
    const role = userRoleRaw && isRoleName(userRoleRaw) ? userRoleRaw : null;
    if (!role) return null;
    const extraRoles = Array.isArray(userExtraRoles)
      ? userExtraRoles.filter((value): value is RoleName => typeof value === 'string' && isRoleName(value))
      : [];
    return {
      id: userId,
      name: userName,
      email: userEmail,
      position: userPosition,
      role,
      hourlyRate:
        typeof userHourlyRate === 'number' &&
        Number.isFinite(userHourlyRate) &&
        userHourlyRate > 0
          ? userHourlyRate
          : null,
      extraRoles,
    };
  }, [userId, userEmail, userName, userPosition, userRoleRaw, userHourlyRate, userExtraRoles]);

  const [serverUser, setServerUser] = useState<StaffUser | null | undefined>(undefined);
  const applyServerUser = useCallback((user: StaffUser | null) => {
    setServerUser((current) => {
      if (
        current &&
        user &&
        current.id === user.id &&
        current.role === user.role &&
        current.email === user.email &&
        current.name === user.name &&
        current.position === user.position &&
        extraRolesEqual(current.extraRoles, user.extraRoles)
      ) {
        return current;
      }
      if (current === null && user === null) return current;
      return user;
    });
  }, []);
  const activeUser = serverUser !== undefined ? serverUser : sessionUser;

  const [users, setUsers] = useState<StaffUser[]>([]);
  const [rosterError, setRosterError] = useState<string | null>(null);
  const loadedForUserIdRef = useRef<string | null>(null);

  const loadStaffDirectory = useCallback(async () => {
    if (!activeUser || !hasAnyRole(activeUser, ['ADMIN', 'STORE_MANAGER'])) {
      setRosterError(null);
      setUsers(activeUser ? [activeUser] : []);
      return;
    }
    const list = await fetchUsersCoalesced();
    if (list) {
      setRosterError(null);
      setUsers(list);
    } else {
      setRosterError(STAFF_ROSTER_LOAD_ERROR);
    }
  }, [activeUser]);

  const applyStaffUser = useCallback((user: StaffUser) => {
    setUsers((current) => {
      const index = current.findIndex((row) => row.id === user.id);
      if (index >= 0) {
        const existing = current[index];
        const merged: StaffUser = {
          ...existing,
          ...user,
          deactivatedAt:
            user.deactivatedAt !== undefined ? user.deactivatedAt : existing.deactivatedAt,
        };
        const next = current.slice();
        next[index] = merged;
        return next;
      }
      return [...current, user];
    });
  }, []);

  const rosterRefreshLastAtRef = useRef(0);
  useEffect(() => {
    if (!activeUser || !hasAnyRole(activeUser, ['ADMIN', 'STORE_MANAGER'])) return;

    const maybeReload = () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - rosterRefreshLastAtRef.current < 5000) return;
      rosterRefreshLastAtRef.current = now;
      void loadStaffDirectory();
    };

    window.addEventListener('focus', maybeReload);
    document.addEventListener('visibilitychange', maybeReload);
    return () => {
      window.removeEventListener('focus', maybeReload);
      document.removeEventListener('visibilitychange', maybeReload);
    };
  }, [activeUser, loadStaffDirectory]);

  useEffect(() => {
    if (!activeUser) {
      loadedForUserIdRef.current = null;
      setRosterError(null);
      setUsers([]);
      return;
    }
    if (!hasAnyRole(activeUser, ['ADMIN', 'STORE_MANAGER'])) {
      loadedForUserIdRef.current = activeUser.id;
      setRosterError(null);
      setUsers([activeUser]);
      return;
    }
    if (loadedForUserIdRef.current === activeUser.id) return;
    loadedForUserIdRef.current = activeUser.id;
    void loadStaffDirectory();
  }, [activeUser, loadStaffDirectory]);

  const refresh = useCallback(async () => {
    await update();
    await loadStaffDirectory();
  }, [update, loadStaffDirectory]);

  const signOutUser = useCallback(async () => {
    await signOut({ callbackUrl: '/login' });
  }, []);

  const setActiveUserId = useCallback(
    (id: string) => {
      if (activeUser?.id === id) return;
      void signOutUser();
    },
    [activeUser?.id, signOutUser]
  );

  const value = useMemo(
    () => ({
      users,
      activeUser,
      loading,
      setActiveUserId,
      applyServerUser,
      applyStaffUser,
      refresh,
      signOutUser,
      rosterError,
    }),
    [
      users,
      activeUser,
      loading,
      setActiveUserId,
      applyServerUser,
      applyStaffUser,
      refresh,
      signOutUser,
      rosterError,
    ]
  );

  return <RoleContext.Provider value={value}>{children}</RoleContext.Provider>;
}

export function RoleProvider({
  children,
  session,
}: {
  children: React.ReactNode;
  session?: Session | null;
}) {
  return (
    <SessionProvider session={session} refetchOnWindowFocus={false}>
      <RoleContextInner>{children}</RoleContextInner>
    </SessionProvider>
  );
}

export function useRole(): RoleContextValue {
  const value = useContext(RoleContext);
  if (!value) {
    throw new Error('useRole must be used inside RoleProvider');
  }
  return value;
}

/** Same as useRole, but returns null outside RoleProvider (unit tests). */
export function useOptionalRole(): RoleContextValue | null {
  return useContext(RoleContext);
}
