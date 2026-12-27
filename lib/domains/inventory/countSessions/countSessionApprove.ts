import { InventoryLocation, TransactionType } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { InventoryLedgerError, getCurrentStock } from '@/lib/domains/inventory/ledger';
import { invalidateInventoryCaches } from '@/lib/domains/inventory/inventoryCache';
import {
  createLotOnReceive,
  consumeLotsFifo,
  lockProductInventory,
  type LotTx,
} from '@/lib/domains/inventory/lots';
import { recordLotConsumptions } from '@/lib/domains/inventory/lotConsumptionLog';
import {
  ledgerQtyCasesFields,
  normalizeProductPackFields,
  signedCaseDeltaFromSellableQty,
} from '@/lib/domains/inventory/stock';
import { countLineVarianceUnits } from '@/lib/domains/inventory/countSessions/countVariance';
import { buildCountReviewLines } from '@/lib/domains/inventory/countSessions/countVariance';
import { effectiveScopeDepartment } from '@/lib/domains/inventory/countSessions/countDepartmentScope';
import { touchCycleCountTimestampsOnApprove } from '@/lib/domains/inventory/countSessions/cycleCountDue';
import { touchCountRequestOnApprove } from '@/lib/domains/inventory/countSessions/countRequests';
import { postDepartmentWideCountVariances } from '@/lib/domains/inventory/countSessions/countAllLocationsPosting';
import type { CountLineView } from '@/lib/domains/inventory/countSessions/countSessionTypes';
import { storeIdForWrite } from '@/lib/domains/stores/storeStamp';
import {
  assertCountSessionInStore,
  getCountStoreScope,
} from '@/lib/domains/stores/countStoreScope';
import { scopeForStoreId } from '@/lib/domains/stores/ledgerStoreScope';
import { getOperationalStoreForRequest } from '@/lib/domains/stores/operationalStoreScope';
import type { RoleName } from '@/lib/utils/roles';
import {
  assertMayApproveCountSession,
  CountApprovalForbiddenError,
} from '@/lib/domains/inventory/countSessions/countSessionApprovePolicy';
import { readScopedLocationOnHand } from '@/lib/domains/stores/operationalWriteStoreScope';
import { getCountVarianceThresholdsForStore } from '@/lib/domains/stores/storeSettingsForStore';

const LEDGER_WRITE_TX = { maxWait: 10_000, timeout: 60_000 };

export async function postCountLossPair(
  tx: LotTx,
  input: {
    productId: string;
    staffId: string;
    location: InventoryLocation;
    qty: number;
    unitCost: number;
    referenceId: string;
    countLineId: string;
    storeId?: string | null;
  }
): Promise<void> {
  const stampedStoreId = input.storeId ?? (await storeIdForWrite()) ?? undefined;
  const product = await tx.product.findUnique({
    where: { id: input.productId },
    select: {
      receivePackSize: true,
      splitFactor: true,
      casePackSize: true,
      yieldMeasureUnit: true,
      packMeasureUnit: true,
    },
  });
  if (!product) return;
  const pack = normalizeProductPackFields(product);
  const packUnit = product.yieldMeasureUnit ?? product.packMeasureUnit ?? 'units';
  const baseScope = await getOperationalStoreForRequest();
  const lotStoreScope =
    input.storeId && baseScope.multiStore
      ? scopeForStoreId(input.storeId, baseScope)
      : undefined;
  const allocations = await consumeLotsFifo(tx, {
    productId: input.productId,
    location: input.location,
    qty: input.qty,
    unitCost: input.unitCost,
    excludeExpired: false,
    storeScope: lotStoreScope,
  });
  const outCase = signedCaseDeltaFromSellableQty(-input.qty, pack, packUnit);
  const shared = {
    productId: input.productId,
    staffId: input.staffId,
    unitCostAtTime: input.unitCost,
    referenceId: input.referenceId,
    fromLocation: input.location,
    toLocation: InventoryLocation.Unexplained_Loss,
    notes: `Count loss (line ${input.countLineId})`,
  };
  const lossRow = await tx.inventoryTransaction.create({
    data: {
      ...shared,
      storeId: stampedStoreId,
      qtyChange: -input.qty,
      ...ledgerQtyCasesFields(outCase.qtyCases, outCase.snapshot),
      transactionType: TransactionType.COUNT_LOSS,
    },
  });
  if (allocations.length > 0) {
    await recordLotConsumptions(tx, {
      transactionId: lossRow.id,
      productId: input.productId,
      storeId: stampedStoreId ?? null,
      allocations,
    });
  }
  await tx.inventoryTransaction.create({
    data: {
      ...shared,
      storeId: stampedStoreId,
      qtyChange: input.qty,
      ...ledgerQtyCasesFields(
        signedCaseDeltaFromSellableQty(input.qty, pack, packUnit).qtyCases,
        signedCaseDeltaFromSellableQty(input.qty, pack, packUnit).snapshot
      ),
      transactionType: TransactionType.COUNT_LOSS,
    },
  });
}

export async function postCountGainPair(
  tx: LotTx,
  input: {
    productId: string;
    staffId: string;
    location: InventoryLocation;
    qty: number;
    unitCost: number;
    referenceId: string;
    countLineId: string;
    storeId?: string | null;
  }
): Promise<void> {
  const stampedStoreId = input.storeId ?? (await storeIdForWrite()) ?? undefined;
  const requestScope = await getOperationalStoreForRequest();
  const gainStoreScope = requestScope.multiStore
    ? scopeForStoreId(
        (input.storeId?.trim() || stampedStoreId || requestScope.storeId) ?? requestScope.storeId,
        requestScope
      )
    : undefined;
  const product = await tx.product.findUnique({
    where: { id: input.productId },
    select: {
      receivePackSize: true,
      splitFactor: true,
      casePackSize: true,
      yieldMeasureUnit: true,
      packMeasureUnit: true,
    },
  });
  if (!product) return;
  const pack = normalizeProductPackFields(product);
  const packUnit = product.yieldMeasureUnit ?? product.packMeasureUnit ?? 'units';
  const gainRef = `${input.referenceId}-gain`;
  const lossSide = signedCaseDeltaFromSellableQty(-input.qty, pack, packUnit);
  await lockProductInventory(tx, input.productId, input.location);
  const priorOnHand = gainStoreScope?.multiStore
    ? await readScopedLocationOnHand(tx, input.productId, input.location, gainStoreScope)
    : await getCurrentStock(input.productId, input.location, tx);
  const created = await tx.inventoryTransaction.create({
    data: {
      storeId: stampedStoreId,
      productId: input.productId,
      staffId: input.staffId,
      qtyChange: -input.qty,
      ...ledgerQtyCasesFields(lossSide.qtyCases, lossSide.snapshot),
      transactionType: TransactionType.COUNT_GAIN,
      fromLocation: InventoryLocation.Count_Gain,
      toLocation: input.location,
      unitCostAtTime: input.unitCost,
      referenceId: gainRef,
      notes: `Count gain source (line ${input.countLineId})`,
    },
  });
  await createLotOnReceive(tx, {
    productId: input.productId,
    location: input.location,
    qty: input.qty,
    priorOnHand,
    unitCostAtTime: input.unitCost,
    receiveReferenceId: gainRef,
    receiveTransactionId: created.id,
    skipLock: true,
    storeId: stampedStoreId,
  });
  await tx.inventoryTransaction.create({
    data: {
      storeId: stampedStoreId,
      productId: input.productId,
      staffId: input.staffId,
      qtyChange: input.qty,
      ...ledgerQtyCasesFields(
        signedCaseDeltaFromSellableQty(input.qty, pack, packUnit).qtyCases,
        signedCaseDeltaFromSellableQty(input.qty, pack, packUnit).snapshot
      ),
      transactionType: TransactionType.COUNT_GAIN,
      fromLocation: InventoryLocation.Count_Gain,
      toLocation: input.location,
      unitCostAtTime: input.unitCost,
      referenceId: input.referenceId,
      notes: `Count gain (line ${input.countLineId})`,
    },
  });
}

export { assertMayApproveCountSession } from '@/lib/domains/inventory/countSessions/countSessionApprovePolicy';

export async function approveCountSession(input: {
  sessionId: string;
  actorId: string;
  actorRole: RoleName;
}): Promise<{ approved: boolean; idempotent: boolean }> {
  const peek = await prisma.countSession.findUnique({
    where: { id: input.sessionId },
    select: { id: true, status: true, storeId: true },
  });
  if (!peek) {
    throw new InventoryLedgerError('Count session not found.', 'COUNT_SESSION_NOT_FOUND', 404);
  }
  const scope = await getCountStoreScope();
  assertCountSessionInStore(peek.storeId, scope);

  if (peek.status === 'APPROVED') {
    return { approved: true, idempotent: true };
  }

  const idempotencyKey = `COUNT-APPROVE-${input.sessionId}`;
  const existingKey = await prisma.ledgerIdempotencyKey.findUnique({ where: { key: idempotencyKey } });
  if (existingKey) {
    await prisma.countSession.update({
      where: { id: input.sessionId },
      data: { status: 'APPROVED', approvedBy: input.actorId, approvedAt: new Date() },
    });
    return { approved: true, idempotent: true };
  }

  const { thresholdPct, thresholdCad } = await getCountVarianceThresholdsForStore(peek.storeId);

  let idempotent = false;

  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`
      SELECT id FROM count_sessions WHERE id = ${input.sessionId} FOR UPDATE
    `;
    const session = await tx.countSession.findUnique({
      where: { id: input.sessionId },
      include: {
        lines: {
          include: { product: { select: { id: true, name: true, barcode: true } } },
        },
      },
    });
    if (!session) {
      throw new InventoryLedgerError('Count session not found.', 'COUNT_SESSION_NOT_FOUND', 404);
    }
    if (session.status === 'APPROVED') {
      idempotent = true;
      return;
    }
    if (session.status !== 'SUBMITTED') {
      throw new InventoryLedgerError(
        'Only submitted counts can be approved.',
        'COUNT_STATUS',
        409
      );
    }

    try {
      assertMayApproveCountSession({
        actorId: input.actorId,
        actorRole: input.actorRole,
        submittedBy: session.submittedBy,
        counterIds: session.lines.map((line) => line.countedBy),
      });
    } catch (error) {
      if (error instanceof CountApprovalForbiddenError) {
        throw new InventoryLedgerError(error.message, error.code, error.statusCode);
      }
      throw error;
    }

    const lineViews: CountLineView[] = session.lines.map((line) => ({
      id: line.id,
      sessionId: line.sessionId,
      productId: line.productId,
      productName: line.product.name,
      barcode: line.product.barcode,
      location: line.location,
      countedQty: line.countedQty,
      unit: line.unit,
      countedAt: line.countedAt.toISOString(),
      countedBy: line.countedBy,
      expectedQtyAtCount: line.expectedQtyAtCount,
      unitCostAtCount: line.unitCostAtCount,
      reasonCode: line.reasonCode,
      reasonNote: line.reasonNote,
      recountRequested: line.recountRequested,
      pendingVendorCredit: line.pendingVendorCredit,
    }));

    await tx.ledgerIdempotencyKey.create({ data: { key: idempotencyKey } });
    const sessionStoreId = session.storeId;
    const sessionStoreScope = scopeForStoreId(session.storeId, scope);
    if (session.scopeLocation == null) {
      await postDepartmentWideCountVariances(tx, {
        lines: lineViews,
        actorId: input.actorId,
        thresholdPct,
        thresholdCad,
        storeScope: scope.multiStore ? sessionStoreScope : undefined,
        postCountLossPair: (lotTx, pairInput) =>
          postCountLossPair(lotTx, { ...pairInput, storeId: sessionStoreId }),
        postCountGainPair: (lotTx, pairInput) =>
          postCountGainPair(lotTx, { ...pairInput, storeId: sessionStoreId }),
      });
    } else {
      const reviewLines = buildCountReviewLines(lineViews, { thresholdPct, thresholdCad });
      for (const line of reviewLines) {
        const variance = countLineVarianceUnits(line);
        if (variance == null || Math.abs(variance) < 0.0001) continue;
        const qty = Math.abs(variance);
        const referenceId = `COUNT-LINE-${line.id}`;
        if (variance < 0) {
          await postCountLossPair(tx, {
            productId: line.productId,
            staffId: input.actorId,
            location: line.location,
            qty,
            unitCost: line.unitCostAtCount,
            referenceId,
            countLineId: line.id,
            storeId: sessionStoreId,
          });
        } else {
          await postCountGainPair(tx, {
            productId: line.productId,
            staffId: input.actorId,
            location: line.location,
            qty,
            unitCost: line.unitCostAtCount,
            referenceId,
            countLineId: line.id,
            storeId: sessionStoreId,
          });
        }
      }
    }
    const approvedAt = new Date();
    await tx.countSession.update({
      where: { id: session.id },
      data: {
        status: 'APPROVED',
        approvedBy: input.actorId,
        approvedAt,
      },
    });
    await touchCycleCountTimestampsOnApprove(
      tx,
      {
        approvedAt,
        scopeLocation: session.scopeLocation,
        scopeDepartment: effectiveScopeDepartment(session),
      },
      scope.multiStore ? session.storeId : undefined
    );
    await touchCountRequestOnApprove(tx, {
      sessionId: session.id,
      countRequestId: session.countRequestId,
    });
  }, LEDGER_WRITE_TX);

  if (idempotent) {
    return { approved: true, idempotent: true };
  }

  invalidateInventoryCaches();
  return { approved: true, idempotent: false };
}