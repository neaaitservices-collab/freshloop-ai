/**
 * Test-only stand-in for root `auth.ts` (NextAuth). Loaded via Node module hooks from
 * `lib/auth/inventoryManagerProduction.http.test.ts` only.
 */

/** @typedef {{ id: string, credentialVersion: number }} StubSessionUser */

/** @type {{ user: StubSessionUser } | null} */
let sessionState = null;

/** @returns {Promise<{ user: StubSessionUser } | null>} */
export async function auth() {
  return sessionState;
}

/** @param {StubSessionUser | null} user */
export function setAuthSession(user) {
  sessionState = user ? { user } : null;
}

export function clearAuthSession() {
  sessionState = null;
}