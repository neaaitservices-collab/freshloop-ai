import {
  CountRequestScope,
  CountRequestStatus,
  CountSessionStatus,
  Department,
  InventoryLocation,
  type Prisma,
} from '@prisma/client';
import { resolveItemDepartment } from '@/lib/domains/catalog/departmentRef';
import {
  effectiveRequestDepartments,
  effectiveScopeDepartment,
  planCountRequestDepartmentsWrite,
  planCountScopeWrite,
} from '@/lib/domains/inventory/countSessions/countDepartmentScope';
import {
  assertCountableDepartmentCode,
  assertCountableDepartmentCodes,
  loadCountDepartmentRefs,
} from '@/lib/domains/inventory/countSessions/countDepartmentScopeDb';
import { prisma } from '@/lib/db/prisma';
import { countStoreIdForRequest } from '@/lib/domains/stores/countStoreScope';
import { InventoryLedgerError } from '@/lib/domains/inventory/ledger';
import { torontoToday, isValidYmd } from '@/lib/domains/stats/storeTime';
import type { LotTx } from '@/lib/domains/inventory/lots';
import type { CountSessionSummary } from '@/lib/domains/inventory/countSessions/countSessionTypes';
import { validateAssignedStaffIds } from '@/lib/domains/inventory/countSessions/countSessionAssignment';

/** Calendar day for `@db.Date` values (UTC midnight), not Toronto zoned conversion. */
export function dueDateYmdFromDb(value: Date): string {
  return value.toISOString().slice(0, 10);
}

export type CountRequestSummary = {
  id: string;
  storeId: string;
  dueDate: string;
  scope: CountRequestScope;
  departments: string[];
  note: string | null;
  status: CountRequestStatus;
  createdBy: string;
  countSessionId: string | null;
  assignedStaffIds: string[];
  linkedDraftSessionId: string | null;
  createdAt: string;
};

const ACTIVE_DRAFT_STATUSES: CountSessionStatus[] = ['DRAFT', 'SUBMITTED'];

function sessionScopeDepartmentCode(session: {
  scopeDepartment: Department | null;
  scopeDepartmentCode?: string | null;
}): string | null {
  return effectiveScopeDepartment(session);
}

function pickLinkedDraftSessionId(input: {
  request: { id: string; scope: CountRequestScope; departments: string[] };
  drafts: Array<{
    id: string;
    countRequestId: string | null;
    scopeDepartment: Department | null;
    scopeDepartmentCode: string | null;
    startedAt: Date;
  }>;
}): string | null {
  const linked = input.drafts.filter((row) => row.countRequestId === input.request.id);
  if (linked.length === 0) return null;
  if (input.request.scope === 'DEPARTMENTS') {
    const target = input.request.departments.length === 1 ? input.request.departments[0] : null;
    if (target) {
      const match = linked.find((row) => sessionScopeDepartmentCode(row) === target);
      if (match) return match.id;
    }
  }
  linked.sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());
  return linked[0]?.id ?? null;
}

function countSessionToSummary(row: {
  id: string;
  storeId: string;
  scopeLocation: InventoryLocation | null;
  scopeDepartment: Department | null;
  scopeDepartmentCode?: string | null;
  status: CountSessionStatus;
  startedBy: string;
  submittedBy: string | null;
  approvedBy: string | null;
  startedAt: Date;
  submittedAt: Date | null;
  approvedAt: Date | null;
  assignedStaffIds?: string[];
  _count: { lines: number };
}): CountSessionSummary {
  return {
    id: row.id,
    storeId: row.storeId,
    scopeLocation: row.scopeLocation,
    scopeDepartment: effectiveScopeDepartment(row),
    status: row.status,
    startedBy: row.startedBy,
    submittedBy: row.submittedBy,
    approvedBy: row.approvedBy,
    startedAt: row.startedAt.toISOString(),
    submittedAt: row.submittedAt?.toISOString() ?? null,
    approvedAt: row.approvedAt?.toISOString() ?? null,
    lineCount: row._count.lines,
    assignedStaffIds: row.assignedStaffIds ?? [],
  };
}

function parseDueDateYmd(value: string): Date {
  if (!isValidYmd(value)) {
    throw new InventoryLedgerError('dueDate is not a valid calendar day.', 'COUNT_REQUEST_DATE', 400);
  }
  const today = torontoToday();
  if (value < today) {
    throw new InventoryLedgerError('dueDate cannot be before today in Toronto.', 'COUNT_REQUEST_DATE', 400);
  }
  return new Date(`${value}T12:00:00.000Z`);
}

function toSummary(row: {
  id: string;
  storeId: string;
  dueDate: Date;
  scope: CountRequestScope;
  departments: string[];
  departmentCodes?: string[];
  note: string | null;
  status: CountRequestStatus;
  createdBy: string;
  countSessionId: string | null;
  assignedStaffIds?: string[];
  linkedDraftSessionId?: string | null;
  createdAt: Date;
}): CountRequestSummary {
  return {
    id: row.id,
    storeId: row.storeId,
    dueDate: dueDateYmdFromDb(row.dueDate),
    scope: row.scope,
    departments: effectiveRequestDepartments(row),
    note: row.note,
    status: row.status,
    createdBy: row.createdBy,
    countSessionId: row.countSessionId,
    assignedStaffIds: row.assignedStaffIds ?? [],
    linkedDraftSessionId: row.linkedDraftSessionId ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function createCountRequest(input: {
  actorId: string;
  dueDate: string;
  scope: CountRequestScope;
  departments?: string[];
  assignedStaffIds?: readonly string[];
  note?: string | null;
}): Promise<CountRequestSummary> {
  const departmentInput =
    input.scope === 'DEPARTMENTS' ? [...(input.departments ?? [])] : ([] as string[]);
  if (input.scope === 'DEPARTMENTS') {
    if (departmentInput.length < 1) {
      throw new InventoryLedgerError(
        'departments must include at least one department.',
        'COUNT_REQUEST_SCOPE',
        400
      );
    }
    const unique = new Set(departmentInput);
    if (unique.size !== departmentInput.length) {
      throw new InventoryLedgerError('departments must not contain duplicates.', 'COUNT_REQUEST_SCOPE', 400);
    }
  }
  const assignedStaffIds = await validateAssignedStaffIds(input.assignedStaffIds);
  const storeId = await countStoreIdForRequest();
  const row = await prisma.$transaction(async (tx) => {
    const refs =
      input.scope === 'DEPARTMENTS'
        ? await assertCountableDepartmentCodes(tx, departmentInput)
        : await loadCountDepartmentRefs(tx);
    const write =
      input.scope === 'DEPARTMENTS'
        ? planCountRequestDepartmentsWrite(departmentInput, refs)
        : { departments: [] as const, departmentCodes: [] as string[] };
    return tx.countRequest.create({
      data: {
        storeId,
        dueDate: parseDueDateYmd(input.dueDate),
        scope: input.scope,
        departments: [...write.departments],
        departmentCodes: write.departmentCodes,
        note: input.note?.trim() ? input.note.trim() : null,
        status: 'OPEN',
        assignedStaffIds,
        createdBy: input.actorId,
      },
    });
  });
  return toSummary(row);
}

export async function listCountRequests(limit = 40): Promise<CountRequestSummary[]> {
  const storeId = await countStoreIdForRequest();
  const rows = await prisma.countRequest.findMany({
    where: {
      storeId,
      status: { in: ['OPEN', 'STARTED'] },
    },
    orderBy: [{ dueDate: 'asc' }, { createdAt: 'desc' }],
    take: limit,
  });
  if (rows.length === 0) return [];
  const requestIds = rows.map((row) => row.id);
  const drafts = await prisma.countSession.findMany({
    where: {
      countRequestId: { in: requestIds },
      status: { in: ACTIVE_DRAFT_STATUSES },
    },
    select: {
      id: true,
      countRequestId: true,
      scopeDepartment: true,
      scopeDepartmentCode: true,
      startedAt: true,
    },
  });
  return rows.map((row) =>
    toSummary({
      ...row,
      linkedDraftSessionId: pickLinkedDraftSessionId({
        request: {
          id: row.id,
          scope: row.scope,
          departments: effectiveRequestDepartments(row),
        },
        drafts,
      }),
    })
  );
}

function linkedDraftSessionWhere(input: {
  requestId: string;
  scopeDepartment: string | null;
}): Prisma.CountSessionWhereInput {
  const where: Prisma.CountSessionWhereInput = {
    countRequestId: input.requestId,
    status: { in: ACTIVE_DRAFT_STATUSES },
    scopeLocation: null,
  };
  if (input.scopeDepartment) {
    const isBuiltIn = (Object.values(Department) as string[]).includes(input.scopeDepartment);
    where.OR = [
      { scopeDepartmentCode: input.scopeDepartment },
      ...(isBuiltIn
        ? [{ scopeDepartmentCode: null, scopeDepartment: input.scopeDepartment as Department }]
        : []),
    ];
  }
  return where;
}

type CountSessionLookupClient = Pick<Prisma.TransactionClient, 'countSession'>;

async function findLinkedDraftSessionForRequestOnClient(
  client: CountSessionLookupClient,
  input: { requestId: string; scopeDepartment: string | null }
): Promise<CountSessionSummary | null> {
  const row = await client.countSession.findFirst({
    where: linkedDraftSessionWhere(input),
    orderBy: { startedAt: 'desc' },
    include: { _count: { select: { lines: true } } },
  });
  return row ? countSessionToSummary(row) : null;
}

export async function findLinkedDraftSessionForRequest(input: {
  requestId: string;
  scopeDepartment: string | null;
}): Promise<CountSessionSummary | null> {
  return findLinkedDraftSessionForRequestOnClient(prisma, input);
}

function resolveStartScopeDepartment(
  request: { scope: CountRequestScope; departments: string[] },
  scopeDepartmentInput?: string | null
): string {
  const requestDepartments = effectiveRequestDepartments(request);
  if (request.scope === 'STORE') {
    const picked = scopeDepartmentInput?.trim() ? scopeDepartmentInput.trim() : null;
    if (!picked) {
      throw new InventoryLedgerError(
        'Choose a department to count for this whole-store request.',
        'COUNT_REQUEST_SCOPE',
        400
      );
    }
    return picked;
  }
  if (requestDepartments.length !== 1) {
    throw new InventoryLedgerError(
      'Department count requests must target exactly one department.',
      'COUNT_REQUEST_SCOPE',
      409
    );
  }
  const code = requestDepartments[0];
  if (!code) {
    throw new InventoryLedgerError(
      'Department count requests must target exactly one department.',
      'COUNT_REQUEST_SCOPE',
      409
    );
  }
  return code;
}

function assertCountRequestStartable(
  request: { dueDate: Date; status: CountRequestStatus },
  todayYmd: string
): void {
  if (request.status !== 'OPEN' && request.status !== 'STARTED') {
    throw new InventoryLedgerError('Count request is not open.', 'COUNT_REQUEST_STATUS', 409);
  }
  const dueYmd = dueDateYmdFromDb(request.dueDate);
  if (dueYmd > todayYmd) {
    throw new InventoryLedgerError(
      `Count cannot start before the due date (${dueYmd}).`,
      'COUNT_REQUEST_DATE',
      409
    );
  }
}

export async function startCountFromRequest(input: {
  actorId: string;
  requestId: string;
  scopeDepartment?: string | null;
}): Promise<CountSessionSummary> {
  const storeId = await countStoreIdForRequest();
  const todayYmd = torontoToday();
  const peek = await prisma.countRequest.findFirst({
    where: { id: input.requestId, storeId },
  });
  if (!peek) {
    throw new InventoryLedgerError('Count request not found.', 'COUNT_REQUEST_NOT_FOUND', 404);
  }
  resolveStartScopeDepartment(peek, input.scopeDepartment);

  return prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM count_requests WHERE id = ${input.requestId} AND store_id = ${storeId} FOR UPDATE
    `;
    if (locked.length === 0) {
      throw new InventoryLedgerError('Count request not found.', 'COUNT_REQUEST_NOT_FOUND', 404);
    }
    const request = await tx.countRequest.findFirstOrThrow({
      where: { id: input.requestId, storeId },
    });
    assertCountRequestStartable(request, todayYmd);
    const scopeDepartment = resolveStartScopeDepartment(request, input.scopeDepartment);

    const existing = await findLinkedDraftSessionForRequestOnClient(tx, {
      requestId: request.id,
      scopeDepartment,
    });
    if (existing) return existing;

    const assignedStaffIds =
      request.assignedStaffIds.length > 0
        ? await validateAssignedStaffIds(request.assignedStaffIds)
        : [];

    const refs = await assertCountableDepartmentCode(tx, scopeDepartment);
    const scopeWrite = planCountScopeWrite(scopeDepartment, refs);
    const created = await tx.countSession.create({
      data: {
        storeId,
        scopeLocation: null,
        scopeDepartment: scopeWrite.scopeDepartment,
        scopeDepartmentCode: scopeWrite.scopeDepartmentCode,
        status: 'DRAFT',
        startedBy: input.actorId,
        assignedStaffIds,
      },
      include: { _count: { select: { lines: true } } },
    });
    await linkCountSessionToRequest(tx, {
      sessionId: created.id,
      requestId: request.id,
      scope: request.scope,
    });
    return countSessionToSummary(created);
  });
}

export async function listDueFiscalCountRequests(
  storeId: string,
  todayYmd: string
): Promise<
  Array<{
    id: string;
    scope: CountRequestScope;
    departments: string[];
    dueDateYmd: string;
    status: CountRequestStatus;
  }>
> {
  const rows = await prisma.countRequest.findMany({
    where: {
      storeId,
      status: { in: ['OPEN', 'STARTED'] },
      dueDate: { lte: new Date(`${todayYmd}T23:59:59.999Z`) },
    },
    orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
    select: {
      id: true,
      scope: true,
      departments: true,
      departmentCodes: true,
      dueDate: true,
      status: true,
    },
  });
  return rows.map((row) => ({
    id: row.id,
    scope: row.scope,
    departments: effectiveRequestDepartments(row),
    dueDateYmd: dueDateYmdFromDb(row.dueDate),
    status: row.status,
  }));
}

export async function cancelCountRequest(input: {
  requestId: string;
  actorId: string;
}): Promise<CountRequestSummary> {
  void input.actorId;
  const storeId = await countStoreIdForRequest();
  const existing = await prisma.countRequest.findFirst({
    where: { id: input.requestId, storeId },
  });
  if (!existing) {
    throw new InventoryLedgerError('Count request not found.', 'COUNT_REQUEST_NOT_FOUND', 404);
  }
  if (existing.status === 'CANCELLED') {
    return toSummary(existing);
  }
  if (existing.status === 'COMPLETED') {
    throw new InventoryLedgerError('Completed count requests cannot be cancelled.', 'COUNT_REQUEST_STATUS', 409);
  }
  const updated = await prisma.countRequest.updateMany({
    where: { id: input.requestId, storeId, status: 'OPEN' },
    data: { status: 'CANCELLED' },
  });
  if (updated.count === 0) {
    throw new InventoryLedgerError('Count request has already started.', 'COUNT_REQUEST_STATUS', 409);
  }
  const row = await prisma.countRequest.findFirstOrThrow({
    where: { id: input.requestId, storeId },
  });
  return toSummary(row);
}

export type CountSessionScopeSnapshot = {
  scopeDepartment: string | null;
  scopeDepartmentCode?: string | null;
  scopeLocation: InventoryLocation | null;
};

/** Department-wide = `scope_department` set and `scope_location` null (single-location sessions do not count). */
export function departmentWideCoverageDepartment(session: CountSessionScopeSnapshot): Department | null {
  const code = effectiveScopeDepartment(session);
  if (!code || session.scopeLocation != null) return null;
  return (Object.values(Department) as string[]).includes(code) ? (code as Department) : null;
}

export function storeDepartmentsCoverageMet(
  requiredDepartments: string[],
  approvedSessions: CountSessionScopeSnapshot[]
): boolean {
  if (requiredDepartments.length === 0) return false;
  const covered = new Set<string>();
  for (const session of approvedSessions) {
    const builtIn = departmentWideCoverageDepartment(session);
    if (builtIn) covered.add(builtIn);
    else {
      const code = effectiveScopeDepartment(session);
      if (code && session.scopeLocation == null) covered.add(code);
    }
  }
  return requiredDepartments.every((department) => covered.has(department));
}

/** Department-wide = `scope_department` set and `scope_location` null (single-location sessions do not count). */
async function departmentHasApprovedSession(
  tx: Prisma.TransactionClient,
  requestId: string,
  department: string
): Promise<boolean> {
  const isBuiltInDepartment = (Object.values(Department) as string[]).includes(department);
  const scopeMatch: Prisma.CountSessionWhereInput[] = [{ scopeDepartmentCode: department }];
  if (isBuiltInDepartment) {
    scopeMatch.push({
      scopeDepartmentCode: null,
      scopeDepartment: department as Department,
    });
  }
  const hit = await tx.countSession.findFirst({
    where: {
      countRequestId: requestId,
      scopeLocation: null,
      status: 'APPROVED',
      OR: scopeMatch,
    },
    select: { id: true },
  });
  return Boolean(hit);
}

async function departmentsWithActiveItems(
  tx: Prisma.TransactionClient,
  _storeId: string
): Promise<string[]> {
  void _storeId;
  const refs = await loadCountDepartmentRefs(tx);
  const refsById = new Map([...refs.entries()].map(([, ref]) => [ref.id, ref]));
  const rows = await tx.product.findMany({
    where: { catalogActive: true, mergedIntoId: null },
    select: { department: true, departmentId: true },
  });
  const codes = new Set<string>();
  for (const row of rows) {
    const resolved = resolveItemDepartment({
      departmentId: row.departmentId,
      enumCode: row.department,
      refsById,
      unavailable: false,
    });
    codes.add(resolved.code);
  }
  return [...codes].sort();
}

async function storeScopeDepartmentsFullyCovered(
  tx: Prisma.TransactionClient,
  requestId: string,
  storeId: string
): Promise<boolean> {
  const required = await departmentsWithActiveItems(tx, storeId);
  const approvedSessions = await tx.countSession.findMany({
    where: { countRequestId: requestId, status: 'APPROVED' },
    select: { scopeDepartment: true, scopeDepartmentCode: true, scopeLocation: true },
  });
  return storeDepartmentsCoverageMet(required, approvedSessions);
}

export async function findLinkableCountRequest(input: {
  storeId: string;
  scopeDepartment: string | null;
  todayYmd?: string;
}): Promise<{ id: string } | null> {
  const todayYmd = input.todayYmd ?? torontoToday();
  const candidates = await prisma.countRequest.findMany({
    where: {
      storeId: input.storeId,
      status: { in: ['OPEN', 'STARTED'] },
      dueDate: { lte: new Date(`${todayYmd}T23:59:59.999Z`) },
    },
    orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
    select: {
      id: true,
      scope: true,
      departments: true,
      departmentCodes: true,
    },
  });
  for (const candidate of candidates) {
    const requestDepartments = effectiveRequestDepartments(candidate);
    if (candidate.scope === 'STORE') {
      const storeId = input.storeId;
      const fullyCovered = await storeScopeDepartmentsFullyCovered(prisma, candidate.id, storeId);
      if (fullyCovered) continue;
      if (input.scopeDepartment) {
        const deptCovered = await departmentHasApprovedSession(
          prisma,
          candidate.id,
          input.scopeDepartment
        );
        if (deptCovered) continue;
      }
      return { id: candidate.id };
    }
    if (!input.scopeDepartment) continue;
    if (!requestDepartments.includes(input.scopeDepartment)) continue;
    const approved = await departmentHasApprovedSession(prisma, candidate.id, input.scopeDepartment);
    if (!approved) return { id: candidate.id };
  }
  return null;
}

export async function linkCountSessionToRequest(
  tx: LotTx,
  input: { sessionId: string; requestId: string; scope: CountRequestScope }
): Promise<void> {
  await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM count_requests WHERE id = ${input.requestId} FOR UPDATE
  `;
  const request = await tx.countRequest.findUnique({
    where: { id: input.requestId },
    select: { status: true, countSessionId: true, scope: true, storeId: true },
  });
  if (!request) return;
  if (request.status !== 'OPEN' && request.status !== 'STARTED') return;
  await tx.countSession.update({
    where: { id: input.sessionId },
    data: { countRequestId: input.requestId },
  });
  const data: Prisma.CountRequestUpdateInput = {};
  if (request.status === 'OPEN') {
    data.status = 'STARTED';
  }
  if (request.scope === 'STORE' && !request.countSessionId) {
    data.countSessionId = input.sessionId;
  }
  if (Object.keys(data).length > 0) {
    await tx.countRequest.update({ where: { id: input.requestId }, data });
  }
}

export async function unlinkCountSessionFromRequest(
  tx: LotTx,
  input: { sessionId: string; countRequestId: string }
): Promise<void> {
  const request = await tx.countRequest.findUnique({
    where: { id: input.countRequestId },
    select: { status: true, countSessionId: true },
  });
  if (!request) return;

  const otherLinkedCount = await tx.countSession.count({
    where: { countRequestId: input.countRequestId, id: { not: input.sessionId } },
  });

  const data: Prisma.CountRequestUpdateInput = {};
  if (request.countSessionId === input.sessionId) {
    data.countSessionId = null;
  }
  if (request.status === 'STARTED' && otherLinkedCount === 0) {
    data.status = 'OPEN';
  }
  if (Object.keys(data).length > 0) {
    await tx.countRequest.update({ where: { id: input.countRequestId }, data });
  }
}

export async function touchCountRequestOnApprove(
  tx: LotTx,
  input: { sessionId: string; countRequestId: string | null }
): Promise<void> {
  if (!input.countRequestId) return;
  const request = await tx.countRequest.findUnique({
    where: { id: input.countRequestId },
    select: {
      id: true,
      scope: true,
      departments: true,
      departmentCodes: true,
      status: true,
      storeId: true,
    },
  });
  if (!request || request.status === 'COMPLETED' || request.status === 'CANCELLED') return;
  if (request.status !== 'OPEN' && request.status !== 'STARTED') return;

  if (request.scope === 'STORE') {
    const fullyCovered = await storeScopeDepartmentsFullyCovered(tx, request.id, request.storeId);
    if (fullyCovered) {
      await tx.countRequest.update({
        where: { id: request.id },
        data: { status: 'COMPLETED' },
      });
    }
    return;
  }

  let allApproved = true;
  for (const department of effectiveRequestDepartments(request)) {
    const ok = await departmentHasApprovedSession(tx, request.id, department);
    if (!ok) {
      allApproved = false;
      break;
    }
  }
  if (allApproved) {
    await tx.countRequest.update({
      where: { id: request.id },
      data: { status: 'COMPLETED' },
    });
  }
}