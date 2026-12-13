/**
 * Loads getSessionUser against React's server cache (the react-server export
 * condition) and prints a JSON report. The unit test spawns this file.
 */
import { registerHooks } from 'node:module';

const authMockUrl = new URL('./sessionCacheAuthMock.mjs', import.meta.url).href;
const staffMockUrl = new URL('./sessionCacheStaffMock.mjs', import.meta.url).href;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@/auth') {
      return { shortCircuit: true, url: authMockUrl };
    }
    if (specifier === '@/lib/auth/loadStaffAuth') {
      return { shortCircuit: true, url: staffMockUrl };
    }
    return nextResolve(specifier, context);
  },
});

function beginRequest(internals) {
  const caches = new Map();
  internals.A = {
    getCacheForType(create) {
      let hit = caches.get(create);
      if (!hit) {
        hit = create();
        caches.set(create, hit);
      }
      return hit;
    },
    cacheSignal() {
      return null;
    },
  };
}

function staffRow(userId, overrides = {}) {
  return {
    id: userId,
    name: 'Alex Rivera',
    email: 'alex@freshloop.test',
    role: 'ADMIN',
    position: 'Owner',
    hourlyRate: 32,
    passwordHash: 'hashed-password',
    credentialVersion: 0,
    deactivatedAt: null,
    ...overrides,
  };
}

async function main() {
  const authMock = await import(authMockUrl);
  const staffMock = await import(staffMockUrl);
  const { AuthError, getSessionUser } = await import('@/lib/auth/session');
  const ReactServer = await import('react');
  const internals = ReactServer.__SERVER_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

  authMock.reset();
  staffMock.reset();
  beginRequest(internals);

  const first = await getSessionUser();
  const second = await getSessionUser();
  const withinRequest = {
    auth: authMock.calls.n,
    staff: staffMock.calls.n,
    sameUser: first === second && first?.id === 'user-1' && first.role === 'ADMIN',
  };

  authMock.reset();
  staffMock.reset();
  beginRequest(internals);
  await getSessionUser();
  const secondRequest = { auth: authMock.calls.n, staff: staffMock.calls.n };

  authMock.reset();
  staffMock.reset();
  let injectedReads = 0;
  const injected = {
    readSession: async () => {
      injectedReads += 1;
      return { user: { id: 'user-2', credentialVersion: 0 } };
    },
    loadStaff: async (userId) => staffRow(userId, { name: `Read ${injectedReads}` }),
  };
  const injectedFirst = await getSessionUser(injected);
  const injectedSecond = await getSessionUser(injected);
  const withDeps = {
    auth: authMock.calls.n,
    staff: staffMock.calls.n,
    reads: injectedReads,
    names: [injectedFirst?.name ?? null, injectedSecond?.name ?? null],
    distinctFromCached: injectedFirst?.id === 'user-2' && injectedFirst !== first,
  };

  authMock.reset();
  staffMock.reset();
  authMock.setFactory(async () => ({
    user: { id: 'user-1', credentialVersion: 0 },
    staffLookupFailed: true,
  }));
  beginRequest(internals);
  let lookupFailures = 0;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await getSessionUser();
    } catch (error) {
      if (error instanceof AuthError && error.status === 401) lookupFailures += 1;
    }
  }
  const lookupFailed = {
    auth: authMock.calls.n,
    staff: staffMock.calls.n,
    failures: lookupFailures,
  };

  authMock.reset();
  staffMock.reset();
  authMock.setFactory(async () => ({ user: { id: 'user-1', credentialVersion: 0 } }));
  staffMock.setFactory(async (userId) => staffRow(userId, { credentialVersion: 1 }));
  beginRequest(internals);
  const mismatchA = await getSessionUser();
  const mismatchB = await getSessionUser();
  const versionMismatch = {
    auth: authMock.calls.n,
    staff: staffMock.calls.n,
    bothNull: mismatchA === null && mismatchB === null,
  };

  authMock.reset();
  staffMock.reset();
  authMock.setFactory(async () => ({ user: { id: 'user-1', credentialVersion: 0 } }));
  staffMock.setFactory(async (userId) => staffRow(userId));
  internals.A = null;
  const outsideA = await getSessionUser();
  const outsideB = await getSessionUser();
  const outsideRequest = {
    auth: authMock.calls.n,
    staff: staffMock.calls.n,
    distinct: outsideA !== outsideB && outsideA?.id === 'user-1' && outsideB?.id === 'user-1',
  };

  console.log(
    JSON.stringify({
      withinRequest,
      secondRequest,
      withDeps,
      lookupFailed,
      versionMismatch,
      outsideRequest,
    })
  );
}

main().catch((error) => {
  const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
  console.error(message);
  process.exit(1);
});
