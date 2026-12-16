import {
  CountRequestScope,
  CountRequestStatus,
  Department,
  type Prisma,
} from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { callerStoreId } from '@/lib/domains/inventory/saleStoreScope';
import { InventoryLedgerError } from '@/lib/domains/inventory/ledger';
import { torontoToday, torontoYmd, isValidYmd } from '@/lib/domains/stats/storeTime';
import type { LotTx } from '@/lib/domains/inventory/lots';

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
    dueDate: torontoYmd(row.dueDate),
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
    dueDateYmd: torontoYmd(row.dueDate),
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
    include: { linkedSessions: { select: { id: true }, take: 1 } },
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
  if (existing.status === 'STARTED' || existing.linkedSessions.length > 0 || existing.countSessionId) {
    throw new InventoryLedgerError('Count request has already started.', 'COUNT_REQUEST_STATUS', 409);
  }
  if (existing.status !== 'OPEN') {
    throw new InventoryLedgerError('Only open count requests can be cancelled.', 'COUNT_REQUEST_STATUS', 409);
  }
  const row = await prisma.countRequest.update({
    where: { id: existing.id },
    data: { status: 'CANCELLED' },
  });
  return toSummary(row);
}

async function departmentHasApprovedSession(
  tx: Prisma.TransactionClient,
  requestId: string,
  department: Department
): Promise<boolean> {
  const hit = await tx.countSession.findFirst({
    where: {
      countRequestId: requestId,
      scopeDepartment: department,
      status: 'APPROVED',
    },
    select: { id: true },
  });
  return Boolean(hit);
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
      const approved = await prisma.countSession.findFirst({
        where: { countRequestId: candidate.id, status: 'APPROVED' },
        select: { id: true },
      });
      if (!approved) return { id: candidate.id };
      continue;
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
  await tx.countSession.update({
    where: { id: input.sessionId },
    data: { countRequestId: input.requestId },
  });
  const request = await tx.countRequest.findUnique({
    where: { id: input.requestId },
    select: { status: true, countSessionId: true, scope: true },
  });
  if (!request) return;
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

export async function touchCountRequestOnSessionCreate(input: {
  sessionId: string;
  storeId: string;
  scopeDepartment: Department | null;
}): Promise<void> {
  const match = await findLinkableCountRequest({
    storeId: input.storeId,
    scopeDepartment: input.scopeDepartment,
  });
  if (!match) return;
  const request = await prisma.countRequest.findUnique({
    where: { id: match.id },
    select: { scope: true },
  });
  if (!request) return;
  await prisma.$transaction(async (tx) => {
    await linkCountSessionToRequest(tx, {
      sessionId: input.sessionId,
      requestId: match.id,
      scope: request.scope,
    });
  });
}

export async function touchCountRequestOnApprove(
  tx: LotTx,
  input: { sessionId: string; countRequestId: string | null }
): Promise<void> {
  if (!input.countRequestId) return;
  const request = await tx.countRequest.findUnique({
    where: { id: input.countRequestId },
    select: { id: true, scope: true, departments: true, status: true },
  });
  if (!request || request.status === 'COMPLETED' || request.status === 'CANCELLED') return;

  if (request.scope === 'STORE') {
    await tx.countRequest.update({
      where: { id: request.id },
      data: { status: 'COMPLETED' },
    });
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