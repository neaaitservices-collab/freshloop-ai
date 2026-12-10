/**
 * Dry-run backfill: OPEN CREDIT rows for NOT_RECEIVED dispositions without a matching activity.
 * Usage: npx tsx scripts/backfill-pending-credits-to-activity.ts [--apply]
 */
import { prisma } from '@/lib/db/prisma';

const apply = process.argv.includes('--apply');

async function main() {
  const dispositions = await prisma.receivingDisposition.findMany({
    where: { reason: 'NOT_RECEIVED', status: 'PENDING_CREDIT' },
  });
  let wouldCreate = 0;
  for (const row of dispositions) {
    if (!row.supplierId) continue;
    const existing = await prisma.supplierActivity.findFirst({
      where: {
        supplierId: row.supplierId,
        type: 'CREDIT',
        note: { contains: row.id },
      },
    });
    if (existing) continue;
    wouldCreate += 1;
    const amount = Number((row.casesReceived * row.caseCost).toFixed(2));
    if (apply) {
      await prisma.supplierActivity.create({
        data: {
          supplierId: row.supplierId,
          type: 'CREDIT',
          source: 'MANUAL',
          amount,
          invoiceRef: row.externalLogId,
          reason: 'SHORT',
          creditStatus: 'OPEN',
          note: `Backfill credit for disposition ${row.id}`,
          actorId: 'backfill',
        },
      });
    }
  }
  console.log(apply ? 'Created' : 'Would create', wouldCreate, 'OPEN CREDIT rows');
}

void main().finally(() => prisma.$disconnect());