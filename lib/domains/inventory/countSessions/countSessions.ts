import { CountSessionStatus, InventoryLocation, Prisma } from '@prisma/client';
import {
  effectiveScopeDepartment,
  planCountScopeWrite,
  productMatchesDepartment,
} from '@/lib/domains/inventory/countSessions/countDepartmentScope';
import {
  assertCountableDepartmentCode,
  loadCountDepartmentRefs,
} from '@/lib/domains/inventory/countSessions/countDepartmentScopeDb';
import { prisma } from '@/lib/db/prisma';
import {
  assertCountSessionInStore,
  countStoreIdForRequest,
  getCountStoreScope,
} from '@/lib/domains/stores/countStoreScope';
import { getCountVarianceThresholdsForStore } from '@/lib/domains/stores/storeSettingsForStore';
import {
  getMovingAverageCost,
  InventoryLedgerError,
} from '@/lib/domains/inventory/ledger';
import { getStoreScopedMovingAverageCost } from '@/lib/domains/inventory/countSessions/countStoreCost';
import { operationalScopeForStoreId } from '@/lib/domains/stores/ledgerStoreScope';
import type { OperationalStoreScope } from '@/lib/domains/stores/operationalStoreScope';
import {
  convertCountedQtyToBase,
  productSellableBaseUnit,
} from '@/lib/domains/inventory/countSessions/countUnitConversion';
import { getStockAtTimestamp } from '@/lib/domains/inventory/countSessions/stockAtTimestamp';
import {
  buildAllLocationsCountReviewLines,
  sumOnHandAllCountLocations,
} from '@/lib/domains/inventory/countSessions/countAllLocations';
import type {
  CountLineStaffView,
  CountLineView,
  CountSessionSummary,
} from '@/lib/domains/inventory/countSessions/countSessionTypes';
import { COUNT_LOCATIONS } from '@/lib/domains/inventory/countSessions/countSessionTypes';
import {
  buildCountReviewLines,
  COUNT_REASON_CODES,
  type CountReasonCode,
  type CountReviewLine,
} from '@/lib/domains/inventory/countSessions/countVariance';
import { approveCountSession } from '@/lib/domains/inventory/countSessions/countSessionApprove';
import { formatCountDepartmentLabel } from '@/lib/domains/inventory/countSessions/countReportText';
import {
  findLinkableCountRequest,
  findLinkedDraftSessionForRequest,
  linkCountSessionToRequest,
  unlinkCountSessionFromRequest,
} from '@/lib/domains/inventory/countSessions/countRequests';
import {
  assertCountSessionAccess,
  validateAssignedStaffIds,
} from '@/lib/domains/inventory/countSessions/countSessionAssignment';
import { hasAnyRole } from '@/lib/auth/effectiveRoles';
import { canManageInventory, type RoleName } from '@/lib/utils/roles';

const lineInclude = {
  product: {
    select: {
      id: true,
      name: true,
      barcode: true,
      department: true,
      departmentRef: { select: { code: true, name: true, sortOrder: true } },
    },
  },
} satisfies Prisma.CountLineInclude;

type LineRow = Prisma.CountLineGetPayload<{ include: typeof lineInclude }>;

function toSummary(row: {
  id: string;
  storeId: string;
  scopeLocation: InventoryLocation | null;
  scopeDepartment: string | null;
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

function toLineView(row: LineRow, hideExpected: boolean): CountLineView | CountLineStaffView {
  const base = {
    id: row.id,
    sessionId: row.sessionId,
    productId: row.productId,
    productName: row.product.name,
    barcode: row.product.barcode,
    location: row.location,
    countedQty: row.countedQty,
    unit: row.unit,
    countedAt: row.countedAt.toISOString(),
    countedBy: row.countedBy,
    unitCostAtCount: row.unitCostAtCount,
    reasonCode: row.reasonCode,
    reasonNote: row.reasonNote,
    recountRequested: row.recountRequested,
    pendingVendorCredit: row.pendingVendorCredit,
    departmentCode: row.product.departmentRef?.code ?? row.product.department ?? 'UNCATEGORIZED',
    departmentName:
      row.product.departmentRef?.name ??
      formatCountDepartmentLabel(row.product.department) ??
      'Uncategorized',
    departmentSortOrder: row.product.departmentRef?.sortOrder ?? 9999,
  };
  if (hideExpected) return base;
  return { ...base, expectedQtyAtCount: row.expectedQtyAtCount };
}

function assertCountLocation(location: InventoryLocation): void {
  if (!COUNT_LOCATIONS.includes(location)) {
    throw new InventoryLedgerError(
      'Counts are only supported in store stock locations.',
      'INVALID_COUNT_LOCATION',
      400
    );
  }
}

async function loadSessionOrThrow(sessionId: string) {
  const session = await prisma.countSession.findUnique({
    where: { id: sessionId },
    include: { _count: { select: { lines: true } } },
  });
  if (!session) {
    throw new InventoryLedgerError('Count session not found.', 'COUNT_SESSION_NOT_FOUND', 404);
  }
  const scope = await getCountStoreScope();
  assertCountSessionInStore(session.storeId, scope);
  return session;
}

async function productMatchesScope(
  productId: string,
  scopeDepartment: string | null
): Promise<{
  id: string;
  name: string;
  barcode: string | null;
  department: string;
  departmentId: string | null;
  yieldMeasureUnit: string | null;
  packMeasureUnit: string | null;
  unitType: string;
}> {
  const product = await prisma.product.findUnique({
    where: { id: productId },
    select: {
      id: true,
      name: true,
      barcode: true,
      department: true,
      departmentId: true,
      yieldMeasureUnit: true,
      packMeasureUnit: true,
      unitType: true,
    },
  });
  if (!product) {
    throw new InventoryLedgerError('Product not found.', 'PRODUCT_NOT_FOUND', 404);
  }
  if (scopeDepartment) {
    const refs = await loadCountDepartmentRefs(prisma);
    if (!productMatchesDepartment(product, scopeDepartment, refs)) {
      throw new InventoryLedgerError(
        'That product is outside the count department scope.',
        'COUNT_SCOPE_MISMATCH',
        400
      );
    }
  }
  return product;
}

async function resolveExpectedQty(input: {
  productId: string;
  location: InventoryLocation;
  countedAt: Date;
  pendingVendorCredit: boolean;
  allLocations: boolean;
  storeScope?: OperationalStoreScope;
}): Promise<number | null> {
  if (input.pendingVendorCredit) return null;
  if (input.allLocations) {
    return sumOnHandAllCountLocations(
      input.productId,
      input.countedAt,
      prisma,
      input.storeScope
    );
  }
  return getStockAtTimestamp(
    input.productId,
    input.location,
    input.countedAt,
    prisma,
    input.storeScope
  );
}

export async function createCountSession(input: {
  actorId: string;
  scopeLocation?: InventoryLocation | null;
  scopeDepartment?: string | null;
  assignedStaffIds?: readonly string[];
}): Promise<CountSessionSummary> {
  if (!input.scopeLocation && !input.scopeDepartment) {
    throw new InventoryLedgerError(
      'Choose a location and/or department for this count.',
      'COUNT_SCOPE_REQUIRED',
      400
    );
  }
  if (input.scopeLocation) assertCountLocation(input.scopeLocation);
  const assignedStaffIds = await validateAssignedStaffIds(input.assignedStaffIds);
  const storeId = await countStoreIdForRequest();
  const scopeDepartment = input.scopeDepartment ?? null;
  const match = await findLinkableCountRequest({ storeId, scopeDepartment: scopeDepartment });
  if (match && !input.scopeLocation && Boolean(scopeDepartment)) {
    const existingDraft = await findLinkedDraftSessionForRequest({
      requestId: match.id,
      scopeDepartment,
    });
    if (existingDraft) return existingDraft;
  }
  const linkTarget = match
    ? await prisma.countRequest.findUnique({
        where: { id: match.id },
        select: { id: true, scope: true },
      })
    : null;

  const row = await prisma.$transaction(async (tx) => {
    const refs = scopeDepartment
      ? await assertCountableDepartmentCode(tx, scopeDepartment)
      : await loadCountDepartmentRefs(tx);
    const scopeWrite = planCountScopeWrite(scopeDepartment, refs);
    const created = await tx.countSession.create({
      data: {
        storeId,
        scopeLocation: input.scopeLocation ?? null,
        scopeDepartment: scopeWrite.scopeDepartment,
        scopeDepartmentCode: scopeWrite.scopeDepartmentCode,
        status: 'DRAFT',
        startedBy: input.actorId,
        assignedStaffIds,
      },
      include: { _count: { select: { lines: true } } },
    });
    if (linkTarget) {
      await linkCountSessionToRequest(tx, {
        sessionId: created.id,
        requestId: linkTarget.id,
        scope: linkTarget.scope,
      });
    }
    return created;
  });
  return toSummary(row);
}

export async function listCountSessions(
  limit = 40,
  viewer?: { actorId: string; role: RoleName; extraRoles?: readonly RoleName[] | null }
): Promise<CountSessionSummary[]> {
  const storeId = await countStoreIdForRequest();
  const staffFilter =
    viewer &&
    !(
      canManageInventory(viewer.role) ||
      hasAnyRole({ role: viewer.role, extraRoles: viewer.extraRoles }, [
        'ADMIN',
        'STORE_MANAGER',
        'INVENTORY_MANAGER',
      ])
    )
      ? {
          status: 'DRAFT' as const,
          assignedStaffIds: { has: viewer.actorId },
        }
      : {};
  const rows = await prisma.countSession.findMany({
    where: { storeId, ...staffFilter },
    orderBy: { startedAt: 'desc' },
    take: limit,
    include: { _count: { select: { lines: true } } },
  });
  return rows.map(toSummary);
}

export async function getCountSessionDetail(input: {
  sessionId: string;
  hideExpected: boolean;
}): Promise<{ session: CountSessionSummary; lines: Array<CountLineView | CountLineStaffView> }> {
  const session = await loadSessionOrThrow(input.sessionId);
  const lines = await prisma.countLine.findMany({
    where: { sessionId: input.sessionId },
    include: lineInclude,
    orderBy: { countedAt: 'desc' },
  });
  return {
    session: toSummary({ ...session, _count: { lines: lines.length } }),
    lines: lines.map((line) => toLineView(line, input.hideExpected)),
  };
}

export async function upsertCountLine(input: {
  sessionId: string;
  actorId: string;
  actorRole?: RoleName;
  actorExtraRoles?: readonly RoleName[] | null;
  productId: string;
  location: InventoryLocation;
  quantity: number;
  unit: string;
  pendingVendorCredit?: boolean;
  barcode?: string | null;
}): Promise<CountLineStaffView> {
  const session = await loadSessionOrThrow(input.sessionId);
  if (input.actorRole) {
    assertCountSessionAccess({
      role: input.actorRole,
      extraRoles: input.actorExtraRoles,
      actorId: input.actorId,
      assignedStaffIds: session.assignedStaffIds,
    });
  }
  if (session.status !== 'DRAFT') {
    throw new InventoryLedgerError(
      'This count is closed for data entry.',
      'COUNT_SESSION_CLOSED',
      409
    );
  }
  assertCountLocation(input.location);
  if (session.scopeLocation && input.location !== session.scopeLocation) {
    throw new InventoryLedgerError(
      'Count this product in the session location only.',
      'COUNT_LOCATION_SCOPE',
      400
    );
  }

  const product = await productMatchesScope(
    input.productId,
    effectiveScopeDepartment(session)
  );
  if (input.barcode?.trim() && product.barcode && product.barcode !== input.barcode.trim()) {
    throw new InventoryLedgerError('Barcode does not match this product.', 'BARCODE_MISMATCH', 409);
  }

  const baseUnit = productSellableBaseUnit({
    yieldMeasureUnit: product.yieldMeasureUnit,
    packMeasureUnit: product.packMeasureUnit,
    unitType: String(product.unitType),
  });
  const countedQty = convertCountedQtyToBase({
    quantity: input.quantity,
    fromUnit: input.unit,
    baseUnit,
  });
  const countedAt = new Date();
  const sessionStoreScope = await operationalScopeForStoreId(session.storeId);
  const countStockScope = sessionStoreScope.multiStore ? sessionStoreScope : undefined;
  const unitCostAtCount = countStockScope
    ? await getStoreScopedMovingAverageCost(product.id, countStockScope, prisma)
    : await getMovingAverageCost(product.id);
  const pendingVendorCredit = input.pendingVendorCredit === true;
  const expectedQtyAtCount = await resolveExpectedQty({
    productId: product.id,
    location: input.location,
    countedAt,
    pendingVendorCredit,
    allLocations: session.scopeLocation == null,
    storeScope: countStockScope,
  });

  const row = await prisma.countLine.upsert({
    where: {
      sessionId_productId_location: {
        sessionId: input.sessionId,
        productId: product.id,
        location: input.location,
      },
    },
    create: {
      sessionId: input.sessionId,
      productId: product.id,
      location: input.location,
      countedQty,
      unit: input.unit.trim(),
      countedAt,
      countedBy: input.actorId,
      expectedQtyAtCount,
      unitCostAtCount,
      pendingVendorCredit,
    },
    update: {
      countedQty,
      unit: input.unit.trim(),
      countedAt,
      countedBy: input.actorId,
      expectedQtyAtCount,
      unitCostAtCount,
      pendingVendorCredit,
    },
    include: lineInclude,
  });
  return toLineView(row, true) as CountLineStaffView;
}

export async function getCountSessionReview(sessionId: string): Promise<{
  session: CountSessionSummary;
  lines: CountReviewLine[];
}> {
  const detail = await getCountSessionDetail({ sessionId, hideExpected: false });
  const thresholds = await getCountVarianceThresholdsForStore(detail.session.storeId);
  const lineViews = detail.lines as CountLineView[];
  const sessionStoreScope = await operationalScopeForStoreId(detail.session.storeId);
  const countStockScope = sessionStoreScope.multiStore ? sessionStoreScope : undefined;
  const lines =
    detail.session.scopeLocation == null
      ? await buildAllLocationsCountReviewLines(
          lineViews,
          thresholds,
          prisma,
          countStockScope
        )
      : buildCountReviewLines(lineViews, thresholds);
  return { session: detail.session, lines };
}

export async function updateCountLineReview(input: {
  sessionId: string;
  lineId: string;
  reasonCode?: CountReasonCode | null;
  reasonNote?: string | null;
  recountRequested?: boolean;
}): Promise<CountReviewLine> {
  const session = await loadSessionOrThrow(input.sessionId);
  if (session.status !== 'SUBMITTED') {
    throw new InventoryLedgerError(
      'Review edits are only allowed on submitted counts.',
      'COUNT_STATUS',
      409
    );
  }
  if (input.reasonCode && !COUNT_REASON_CODES.includes(input.reasonCode)) {
    throw new InventoryLedgerError('Invalid reason code.', 'COUNT_REASON', 400);
  }
  const row = await prisma.countLine.update({
    where: { id: input.lineId },
    data: {
      reasonCode: input.reasonCode ?? undefined,
      reasonNote: input.reasonNote ?? undefined,
      recountRequested: input.recountRequested,
    },
    include: lineInclude,
  });
  const review = await getCountSessionReview(input.sessionId);
  const match = review.lines.find((line) => line.id === row.id);
  if (!match) {
    throw new InventoryLedgerError('Count line not found.', 'COUNT_LINE_NOT_FOUND', 404);
  }
  return match;
}

export { approveCountSession };

export async function submitCountSession(input: {
  sessionId: string;
  actorId: string;
}): Promise<CountSessionSummary> {
  const session = await loadSessionOrThrow(input.sessionId);
  if (session.status !== 'DRAFT') {
    throw new InventoryLedgerError('Only draft counts can be submitted.', 'COUNT_STATUS', 409);
  }
  const row = await prisma.countSession.update({
    where: { id: input.sessionId },
    data: {
      status: 'SUBMITTED',
      submittedBy: input.actorId,
      submittedAt: new Date(),
    },
    include: { _count: { select: { lines: true } } },
  });
  return toSummary(row);
}

export async function deleteCountSession(input: {
  sessionId: string;
  actorId: string;
}): Promise<void> {
  void input.actorId;
  const storeId = await countStoreIdForRequest();
  const scope = await getCountStoreScope();
  await prisma.$transaction(async (tx) => {
    const session = await tx.countSession.findUnique({
      where: { id: input.sessionId },
      select: { id: true, storeId: true, status: true, countRequestId: true },
    });
    if (!session) {
      throw new InventoryLedgerError('Count session not found.', 'COUNT_SESSION_NOT_FOUND', 404);
    }
    if (session.storeId !== storeId) {
      if (scope.multiStore) {
        throw new InventoryLedgerError('Count session not found.', 'COUNT_SESSION_NOT_FOUND', 404);
      }
      throw new InventoryLedgerError(
        'That count session is outside this store.',
        'STORE_SCOPE',
        403
      );
    }
    if (session.status !== 'DRAFT') {
      throw new InventoryLedgerError('Only draft counts can be deleted.', 'COUNT_STATUS', 409);
    }
    if (session.countRequestId) {
      await unlinkCountSessionFromRequest(tx, {
        sessionId: session.id,
        countRequestId: session.countRequestId,
      });
    }
    const deleted = await tx.countSession.deleteMany({
      where: { id: session.id, status: 'DRAFT' },
    });
    if (deleted.count !== 1) {
      throw new InventoryLedgerError('Only draft counts can be deleted.', 'COUNT_STATUS', 409);
    }
  });
}