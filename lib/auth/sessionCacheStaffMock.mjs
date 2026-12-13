const STATE = Symbol.for('freshloop.sessionCache.staff');

function store() {
  if (!globalThis[STATE]) {
    globalThis[STATE] = {
      n: 0,
      factory: async (userId) => ({
        id: userId,
        name: 'Alex Rivera',
        email: 'alex@freshloop.test',
        role: 'ADMIN',
        position: 'Owner',
        hourlyRate: 32,
        passwordHash: 'hashed-password',
        credentialVersion: 0,
        deactivatedAt: null,
      }),
    };
  }
  return globalThis[STATE];
}

export const calls = {
  get n() {
    return store().n;
  },
};

/** @param {(userId: string) => Promise<unknown>} next */
export function setFactory(next) {
  store().factory = next;
}

export function reset() {
  store().n = 0;
}

/** @param {string} userId */
export async function loadStaffAuthRow(userId) {
  const state = store();
  state.n += 1;
  return state.factory(userId);
}
