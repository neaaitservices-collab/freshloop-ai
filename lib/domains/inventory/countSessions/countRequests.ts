import {
  CountRequestScope,
  CountRequestStatus,
  Department,
  InventoryLocation,
  type Prisma,
} from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { callerStoreId } from '@/lib/domains/inventory/saleStoreScope';
import { InventoryLedgerError } from '@/lib/domains/inventory/ledger';
import { torontoToday, isValidYmd } from '@/lib/domains/stats/storeTime';
import type { LotTx } from '@/lib/domains/inventory/lots';

/** Calendar day for `@db.Date` values (UTC midnight), not Toronto zoned conversion. */
export function dueDateYmdFromDb(value: Date): string {
  return value.toISOString().slice(0, 10);
}

export type CountRequestSummary = {
  id: string;
  storeId: string;
  dueDate: string;
  scope: CountRequestScope;
  departments: Department[];
  note: string | null;
  status: CountRequestStatus;
  createdBy: string;
  countSessionId: string | null;
  createdAt: string;
};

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
  departments: Department[];
  note: string | null;
  status: CountRequestStatus;
  createdBy: string;
  countSessionId: string | null;
  createdAt: Date;
}): CountRequestSummary {
  return {
    id: row.id,
    storeId: row.storeId,
    dueDate: dueDateYmdFromDb(row.dueDate),
    scope: row.scope,
    departments: row.departments,
    note: row.note,
    status: row.status,
    createdBy: row.createdBy,
    countSessionId: row.countSessionId,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function createCountRequest(input: {
  actorId: string;
  dueDate: string;
  scope: CountRequestScope;
  departments?: Department[];
  note?: string | null;
}): Promise<CountRequestSummary> {
  const departments =
    input.scope === 'DEPARTMENTS' ? [...(input.departments ?? [])] : ([] as Department[]);
  if (input.scope === 'DEPARTMENTS') {
    if (departments.length < 1) {
      throw new InventoryLedgerError(
        'departments must include at least one department.',
        'COUNT_REQUEST_SCOPE',
        400
      );
    }
    const unique = new Set(departments);
    if (unique.size !== departments.length) {
      throw new InventoryLedgerError('departments must not contain duplicates.', 'COUNT_REQUEST_SCOPE', 400);
    }
  }
  const storeId = await callerStoreId(prisma);
  const row = await prisma.countRequest.create({
    data: {
      storeId,
      dueDate: parseDueDateYmd(input.dueDate),
      scope: input.scope,
      departments,
      note: input.note?.trim() ? input.note.trim() : null,
      status: 'OPEN',
      createdBy: input.actorId,
    },
  });
  return toSummary(row);
}

export async function listCountRequests(limit = 40): Promise<CountRequestSummary[]> {
  const storeId = await callerStoreId(prisma);
  const rows = await prisma.countRequest.findMany({
    where: {
      storeId,
      status: { in: ['OPEN', 'STARTED'] },
    },
    orderBy: [{ dueDate: 'asc' }, { createdAt: 'desc' }],
    take: limit,
  });
  return rows.map(toSummary);
}

export async function listDueFiscalCountRequests(
  storeId: string,
  todayYmd: string
): Promise<
  Array<{
    id: string;
    scope: CountRequestScope;
    departments: Department[];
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
      dueDate: true,
      status: true,
    },
  });
  return rows.map((row) => ({
    id: row.id,
    scope: row.scope,
    departments: row.departments,
    dueDateYmd: dueDateYmdFromDb(row.dueDate),
    status: row.status,
  }));
}

export async function cancelCountRequest(input: {
  requestId: string;
  actorId: string;
}): Promise<CountRequestSummary> {
  void input.actorId;
  const storeId = await callerStoreId(prisma);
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
  scopeDepartment: Department | null;
  scopeLocation: InventoryLocation | null;
};

/** Department-wide = `scope_department` set and `scope_location` null (single-location sessions do not count). */
export function departmentWideCoverageDepartment(session: CountSessionScopeSnapshot): Department | null {
  if (session.scopeDepartment && session.scopeLocation == null) {
    return session.scopeDepartment;
  }
  return null;
}

export function storeDepartmentsCoverageMet(
  requiredDepartments: Department[],
  approvedSessions: CountSessionScopeSnapshot[]
): boolean {
  if (requiredDepartments.length === 0) return false;
  const covered = new Set<Department>();
  for (const session of approvedSessions) {
    const department = departmentWideCoverageDepartment(session);
    if (department) covered.add(department);
  }
  return requiredDepartments.every((department) => covered.has(department));
}

/** Department-wide = `scope_department` set and `scope_location` null (single-location sessions do not count). */
async function departmentHasApprovedSession(
  tx: Prisma.TransactionClient,
  requestId: string,
  department: Department
): Promise<boolean> {
  const hit = await tx.countSession.findFirst({
    where: {
      countRequestId: requestId,
      scopeDepartment: department,
      scopeLocation: null,
      status: 'APPROVED',
    },
    select: { id: true },
  });
  return Boolean(hit);
}

async function departmentsWithActiveItems(
  tx: Prisma.TransactionClient,
  _storeId: string
): Promise<Department[]> {
  void _storeId;
  const rows = await tx.product.findMany({
    where: { catalogActive: true, mergedIntoId: null },
    distinct: ['department'],
    select: { department: true },
    orderBy: { department: 'asc' },
  });
  return rows.map((row) => row.department);
}

async function storeScopeDepartmentsFullyCovered(
  tx: Prisma.TransactionClient,
  requestId: string,
  storeId: string
): Promise<boolean> {
  const required = await departmentsWithActiveItems(tx, storeId);
  const approvedSessions = await tx.countSession.findMany({
    where: { countRequestId: requestId, status: 'APPROVED' },
    select: { scopeDepartment: true, scopeLocation: true },
  });
  return storeDepartmentsCoverageMet(required, approvedSessions);
}

export async function findLinkableCountRequest(input: {
  storeId: string;
  scopeDepartment: Department | null;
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
    },
  });
  for (const candidate of candidates) {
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
    if (!candidate.departments.includes(input.scopeDepartment)) continue;
    const approved = await departmentHasApprovedSession(prisma, candidate.id, input.scopeDepartment);
    if (!approved) return { id: candidate.id };
  }
  return null;
}

export async function linkCountSessionToRequest(
  tx: LotTx,
  input: { sessionId: string; requestId: string; scope: CountRequestScope }
): Promise<void> {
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
    select: { id: true, scope: true, departments: true, status: true, storeId: true },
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
  for (const department of request.departments) {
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