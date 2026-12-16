import { prisma } from '@/lib/db/prisma';

/** Stable slug so count integration tests share one store that callerStoreId() resolves first. */
export const COUNT_SESSIONS_FIXTURE_STORE_SLUG = 'freshloop-ci-count-sessions-fixture';

const FIXTURE_CREATED_AT = new Date(0);

export async function ensureCountSessionsFixtureStore() {
  const existing = await prisma.store.findUnique({
    where: { slug: COUNT_SESSIONS_FIXTURE_STORE_SLUG },
  });
  if (existing) {
    if (existing.createdAt.getTime() !== FIXTURE_CREATED_AT.getTime()) {
      return prisma.store.update({
        where: { id: existing.id },
        data: { createdAt: FIXTURE_CREATED_AT },
      });
    }
    return existing;
  }
  return prisma.store.create({
    data: {
      slug: COUNT_SESSIONS_FIXTURE_STORE_SLUG,
      name: 'CI count sessions fixture store',
      createdAt: FIXTURE_CREATED_AT,
    },
  });
}

export async function deleteCountApproveIdempotencyForSessionIds(
  sessionIds: string[]
): Promise<void> {
  if (sessionIds.length === 0) return;
  await prisma.ledgerIdempotencyKey
    .deleteMany({
      where: { key: { in: sessionIds.map((sessionId) => `COUNT-APPROVE-${sessionId}`) } },
    })
    .catch(() => undefined);
}