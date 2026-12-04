import { assertE2eEnvironment } from '@/lib/domains/testing/e2eGuard';
import { readE2eState, clearE2eState } from './e2e-state';
import { cleanupE2eRun } from './db';

async function globalTeardown(): Promise<void> {
  if (process.env.FRESHLOOP_E2E !== '1') return;
  try {
    assertE2eEnvironment();
    const state = readE2eState();
    await cleanupE2eRun(state);
  } catch (error) {
    console.error('[e2e global-teardown]', error);
  } finally {
    clearE2eState();
  }
}

export default globalTeardown;