import { cache } from 'react';
import { auth } from '@/auth';
import { loadStaffAuthRow } from '@/lib/auth/loadStaffAuth';
import {
  credentialVersionMatches,
  resolveStaffLookup,
  type AuthSessionUser,
  type StaffAuthRow,
} from '@/lib/auth/staffSnapshot';
import { hasAnyRole } from '@/lib/auth/effectiveRoles';
import type { RoleName } from '@/lib/utils/roles';

export type { AuthSessionUser };

type SessionLike = {
  user?: { id?: string | null; credentialVersion?: number | null } | null;
  staffLookupFailed?: boolean;
} | null;

export type SessionDeps = {
  readSession?: () => Promise<SessionLike>;
  loadStaff?: (userId: string) => Promise<StaffAuthRow | null>;
};

export class AuthError extends Error {
  constructor(
    message: string,
    readonly status: 401 | 403
  ) {
    super(message);
    this.name = 'AuthError';
  }
}

async function readAuthSession(): Promise<SessionLike> {
  return auth();
}

/**
 * Authorization identity for server handlers and the page gate.
 * The signed JWT supplies the user id only. Role and account status come from `staff_users`.
 * A deleted user, a user with no password, an unknown role, or a failed lookup does not authorize.
 */
type SessionUserTestAuth = () => Promise<AuthSessionUser | null>;

function sessionUserTestAuth(): SessionUserTestAuth | null {
  if (process.env.NODE_ENV === 'production') return null;
  const hook = (globalThis as { __freshloopSessionUserTestAuth?: SessionUserTestAuth })
    .__freshloopSessionUserTestAuth;
  return typeof hook === 'function' ? hook : null;
}

async function getSessionUserImpl(deps: SessionDeps): Promise<AuthSessionUser | null> {
  if (deps.readSession === undefined && deps.loadStaff === undefined) {
    const hooked = sessionUserTestAuth();
    if (hooked) {
      return hooked();
    }
  }
  const readSession = deps.readSession ?? readAuthSession;
  const loadStaff = deps.loadStaff ?? loadStaffAuthRow;
  const session = await readSession();
  if (session?.staffLookupFailed) {
    throw new AuthError('Unauthorized — session could not be verified.', 401);
  }
  const userId = session?.user?.id;
  if (!userId) return null;

  let row: StaffAuthRow | null;
  try {
    row = await loadStaff(userId);
  } catch {
    throw new AuthError('Unauthorized — session could not be verified.', 401);
  }

  if (row && !credentialVersionMatches(session.user?.credentialVersion, row.credentialVersion)) {
    return null;
  }

  const resolved = resolveStaffLookup({ ok: true, row });
  if (resolved.status !== 'active') return null;
  return resolved.user;
}

const getCachedSessionUser = cache(async (): Promise<AuthSessionUser | null> => {
  return getSessionUserImpl({});
});

export async function getSessionUser(deps?: SessionDeps): Promise<AuthSessionUser | null> {
  if (deps !== undefined) {
    return getSessionUserImpl(deps);
  }
  return getCachedSessionUser();
}

export async function requireSessionUser(deps?: SessionDeps): Promise<AuthSessionUser> {
  const user = await getSessionUser(deps);
  if (!user) {
    throw new AuthError('Unauthorized — sign in required.', 401);
  }
  return user;
}

export async function requireRoles(
  allowed: RoleName[],
  deps?: SessionDeps
): Promise<AuthSessionUser> {
  const user = await requireSessionUser(deps);
  if (!hasAnyRole(user, allowed)) {
    throw new AuthError('Forbidden — your role cannot perform this action.', 403);
  }
  return user;
}
