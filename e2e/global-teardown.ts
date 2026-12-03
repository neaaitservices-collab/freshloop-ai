import { readE2eState, clearE2eState } from './e2e-state';
import { cleanupE2eRun } from './db';

async function globalTeardown(): Promise<void> {
  if (process.env.FRESHLOOP_E2E !== '1') return;
  try {
    const state = readE2eState();
    await cleanupE2eRun(state);
  } catch {
    /* setup may have failed before state was written */
  } finally {
    clearE2eState();
  }
}

export default globalTeardown;