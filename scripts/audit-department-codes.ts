/**
 * Relink department_id to the department_refs row for each enum code.
 * Dry-run unless both --apply and --confirm are set.
 * Does not change on-hand or ledger rows.
 *
 * Refuses a non-test DATABASE_URL unless FRESHLOOP_ALLOW_PROD_AUDIT=1.
 *
 * node --import tsx scripts/audit-department-codes.ts
 * node --import tsx scripts/audit-department-codes.ts --apply --confirm
 */
import { PrismaClient } from '@prisma/client';
import { assertAuditDatabaseAllowed, runDepartmentCodeAudit } from '@/lib/domains/catalog/auditDepartmentCodes';

function wantsWrite(argv: readonly string[]): boolean {
  const apply = argv.includes('--apply');
  const confirm = argv.includes('--confirm');
  if (apply && !confirm) {
    throw new Error('Refusing --apply without --confirm. Nothing was changed.');
  }
  return apply && confirm;
}

async function main(): Promise<void> {
  assertAuditDatabaseAllowed();
  const apply = wantsWrite(process.argv.slice(2));
  const prisma = new PrismaClient();
  try {
    const result = await runDepartmentCodeAudit(prisma, { apply, confirm: apply });
    if (!result.applied) {
      console.log(`Dry run: ${result.relinks.length} department link(s) would change. No rows were written.`);
      for (const row of result.relinks) {
        console.log(`  ${row.table} ${row.id} ${row.code} ${row.fromDepartmentId ?? 'null'} -> ${row.toDepartmentId}`);
      }
      return;
    }
    console.log(`Applied ${result.relinks.length} department link(s). On-hand and ledger rows were not changed.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : 'Department audit failed.';
  console.error(message);
  process.exitCode = 1;
});
