import { Prisma, type PrismaClient } from '@prisma/client';
import { isSafeTestDatabaseUrl } from '@/lib/testing/databaseTestGuard';

const AUDIT_TABLES = ['products', 'invoice_line_items', 'inventory_items'] as const;

export type AuditDepartmentTable = (typeof AUDIT_TABLES)[number];

export interface DepartmentRelink {
  table: AuditDepartmentTable;
  id: string;
  code: string;
  fromDepartmentId: string | null;
  toDepartmentId: string;
}

export class DepartmentAuditGuardError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DepartmentAuditGuardError';
  }
}

export function assertAuditDatabaseAllowed(
  env: { DATABASE_URL?: string; FRESHLOOP_ALLOW_PROD_AUDIT?: string } = {
    DATABASE_URL: process.env.DATABASE_URL,
    FRESHLOOP_ALLOW_PROD_AUDIT: process.env.FRESHLOOP_ALLOW_PROD_AUDIT,
  }
): void {
  if (env.FRESHLOOP_ALLOW_PROD_AUDIT === '1') return;
  const databaseUrl = env.DATABASE_URL?.trim() ?? '';
  if (!databaseUrl || !isSafeTestDatabaseUrl(databaseUrl)) {
    throw new DepartmentAuditGuardError(
      'Refusing department-code audit on a non-test database. Set FRESHLOOP_ALLOW_PROD_AUDIT=1 to override.'
    );
  }
}

type QueryClient = PrismaClient | Prisma.TransactionClient;

function selectSql(table: AuditDepartmentTable, ids: readonly string[] | undefined): Prisma.Sql {
  const idFilter =
    ids && ids.length > 0 ? Prisma.sql`AND item.id IN (${Prisma.join(ids)})` : Prisma.empty;
  return Prisma.sql`
    SELECT item.id,
           item.department::text AS code,
           item.department_id AS "fromDepartmentId",
           ref.id AS "toDepartmentId"
    FROM ${Prisma.raw(`"${table}"`)} AS item
    JOIN "department_refs" AS ref ON ref.code = item.department::text
    WHERE item.department_id IS DISTINCT FROM ref.id
    ${idFilter}
  `;
}

/** Rows whose departmentId does not point at the ref for their enum code. */
export async function planDepartmentRelinks(
  db: QueryClient,
  ids?: readonly string[]
): Promise<DepartmentRelink[]> {
  const planned: DepartmentRelink[] = [];
  for (const table of AUDIT_TABLES) {
    const rows = await db.$queryRaw<
      Array<{ id: string; code: string; fromDepartmentId: string | null; toDepartmentId: string }>
    >(selectSql(table, ids));
    for (const row of rows) {
      planned.push({
        table,
        id: row.id,
        code: row.code,
        fromDepartmentId: row.fromDepartmentId,
        toDepartmentId: row.toDepartmentId,
      });
    }
  }
  return planned;
}

function updateSql(table: AuditDepartmentTable, ids: readonly string[] | undefined): Prisma.Sql {
  const idFilter =
    ids && ids.length > 0 ? Prisma.sql`AND item.id IN (${Prisma.join(ids)})` : Prisma.empty;
  return Prisma.sql`
    UPDATE ${Prisma.raw(`"${table}"`)} AS item
    SET department_id = ref.id
    FROM "department_refs" AS ref
    WHERE ref.code = item.department::text
      AND item.department_id IS DISTINCT FROM ref.id
      ${idFilter}
  `;
}

/**
 * Dry-run unless apply and confirm are both set.
 * Writes department_id only. On-hand and ledger rows are not touched.
 * `ids` limits the write to those primary keys. The CLI omits it and relinks every mismatch.
 */
export async function runDepartmentCodeAudit(
  db: PrismaClient,
  options: { apply?: boolean; confirm?: boolean; ids?: readonly string[] } = {}
): Promise<{ applied: boolean; relinks: DepartmentRelink[] }> {
  assertAuditDatabaseAllowed();
  const write = options.apply === true && options.confirm === true;
  if (!write) {
    return { applied: false, relinks: await planDepartmentRelinks(db, options.ids) };
  }
  const relinks = await db.$transaction(async (tx) => {
    const planned = await planDepartmentRelinks(tx, options.ids);
    for (const table of AUDIT_TABLES) {
      if (!planned.some((row) => row.table === table)) continue;
      await tx.$executeRaw(updateSql(table, options.ids));
    }
    return planned;
  });
  return { applied: true, relinks };
}
