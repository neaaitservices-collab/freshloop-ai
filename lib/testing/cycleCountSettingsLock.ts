import { prisma } from '@/lib/db/prisma';
import { isFreshloopCiTestDatabase } from '@/lib/testing/databaseTestGuard';

const CYCLE_COUNT_SETTINGS_LOCK_KEY = 7_288_401;

/**
 * Serializes integration tests that read or write shared `store_settings` cycle-count fields on freshloop_ci.
 */
export async function acquireCycleCountSettingsLock(): Promise<() => Promise<void>> {
  if (!isFreshloopCiTestDatabase(process.env.DATABASE_URL)) {
    return async () => {};
  }

  let resolveHeld!: () => void;
  let resolveRelease!: () => void;
  const lockHeld = new Promise<void>((resolve) => {
    resolveHeld = resolve;
  });
  const releaseGate = new Promise<void>((resolve) => {
    resolveRelease = resolve;
  });

  const txPromise = prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${CYCLE_COUNT_SETTINGS_LOCK_KEY})`;
      resolveHeld();
      await releaseGate;
    },
    { maxWait: 120_000, timeout: 180_000 },
  );

  await lockHeld;

  return async () => {
    resolveRelease();
    await txPromise;
  };
}