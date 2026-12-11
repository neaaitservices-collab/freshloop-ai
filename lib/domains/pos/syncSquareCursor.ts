import type { PrismaClient } from '@prisma/client';
import { touchConnectionSync } from '@/lib/domains/pos/connections';

export async function advancePosSyncCursorIfClean(input: {
  db: PrismaClient;
  connectionId: string;
  until: Date;
  failedCount: number;
}): Promise<void> {
  if (input.failedCount > 0) return;
  await touchConnectionSync(input.db, input.connectionId, input.until);
}