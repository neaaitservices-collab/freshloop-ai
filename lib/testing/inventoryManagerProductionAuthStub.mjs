/**
 * Test-only stand-in for root `auth.ts` (NextAuth). Loaded via Node module hooks from
 * `lib/auth/inventoryManagerProduction.http.test.ts` only.
 *
 * State is stored on `globalThis` via `Symbol.for(...)` because `node --import tsx`
 * can evaluate this file under two module instances (direct `import(stubUrl)` vs
 * `@/auth` resolution from `lib/auth/session.ts`).
 */

/** @typedef {{ id: string, credentialVersion: number }} StubSessionUser */

const STATE_KEY = Symbol.for('freshloop.test.inventoryManagerProductionAuthStub.state');

/** @returns {{ session: { user: StubSessionUser } | null }} */
function getStore() {
  if (!globalThis[STATE_KEY]) {
    globalThis[STATE_KEY] = { session: null };
  }
  return globalThis[STATE_KEY];
}

/** @returns {Promise<{ user: StubSessionUser } | null>} */
export async function auth() {
  return getStore().session;
}

/** @param {StubSessionUser | null} user */
export function setAuthSession(user) {
  getStore().session = user ? { user } : null;
}

export function clearAuthSession() {
  getStore().session = null;
}