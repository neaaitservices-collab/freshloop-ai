const STATE = Symbol.for('freshloop.sessionCache.auth');

function store() {
  if (!globalThis[STATE]) {
    globalThis[STATE] = {
      n: 0,
      factory: async () => ({ user: { id: 'user-1', credentialVersion: 0 } }),
    };
  }
  return globalThis[STATE];
}

export const calls = {
  get n() {
    return store().n;
  },
};

/** @param {() => Promise<unknown>} next */
export function setFactory(next) {
  store().factory = next;
}

export function reset() {
  store().n = 0;
}

export async function auth() {
  const state = store();
  state.n += 1;
  return state.factory();
}
