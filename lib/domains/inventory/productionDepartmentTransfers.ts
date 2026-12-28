import {
  Department,
  InventoryLocation,
  ProductionDepartmentTransferStatus,
  type Prisma,
} from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { InventoryLedgerError } from '@/lib/domains/inventory/ledger';
import { lockProductInventory } from '@/lib/domains/inventory/lots';
import {
  confirmProductionDepartmentTransferLedger,
  reloadLevelAfterPdtConfirm,
} from '@/lib/domains/inventory/productionDepartmentTransferLedger';
import type { StockLevel } from '@/lib/domains/inventory/stock';
import { hasAnyRole, type RoleSubject } from '@/lib/auth/effectiveRoles';
import type { RoleName } from '@/lib/utils/roles';
import { readScopedLocationOnHand } from '@/lib/domains/stores/operationalWriteStoreScope';
import { resolveWasteWriteStoreContext } from '@/lib/domains/inventory/wasteMoveStoreScope';
import { operationalStoreWhere } from '@/lib/domains/stores/operationalStorePredicate';
import { getOperationalStoreForRequest } from '@/lib/domains/stores/operationalStoreScope';
import { FOOD_TRANSFER_DEPARTMENTS } from '@/lib/domains/inventory/floorDepartmentShared';

export { FOOD_TRANSFER_DEPARTMENTS };

const SEND_ROLES: RoleName[] = ['DELI_CHEF', 'PRODUCTION_STAFF', 'STORE_MANAGER', 'ADMIN'];
const CONFIRM_ROLES: RoleName[] = [
  'ADMIN',
  'STORE_MANAGER',
  'INVENTORY_MANAGER',
  'FLOOR_STAFF',
  'RECEIVING_CLERK',
];

const LEDGER_WRITE_TX = { maxWait: 15_000, timeout: 30_000 } as const;

export type PendingProductionTransferRow = {
  id: string;
  productId: string;
  productName: string;
  destinationDepartment: Department;
  quantitySent: number;
  status: ProductionDepartmentTransferStatus;
  sentAt: string;
  sentByStaffId: string;
  note: string | null;
};

export function assertCanSendProductionDepartmentTransfer(actor: RoleSubject): void {
  if (!hasAnyRole(actor, SEND_ROLES)) {
    throw new InventoryLedgerError('Not allowed to send production stock.', 'FORBIDDEN', 403);
  }
}

export function assertCanConfirmProductionDepartmentTransfer(actor: RoleSubject): void {
  if (!hasAnyRole(actor, CONFIRM_ROLES)) {
    throw new InventoryLedgerError('Not allowed to confirm this transfer.', 'FORBIDDEN', 403);
  }
}

export function assertFoodDestinationDepartment(department: Department): void {
  if (!FOOD_TRANSFER_DEPARTMENTS.includes(department)) {
    throw new InventoryLedgerError(
      'Destination must be an active food department.',
      'INVALID_DEPARTMENT',
      400
    );
  }
}

export async function sumPendingProductionTransferQty(
  tx: Prisma.TransactionClient,
  productId: string,
  storeId: string
): Promise<number> {
  const agg = await tx.productionDepartmentTransfer.aggregate({
    where: {
      productId,
      storeId,
      status: ProductionDepartmentTransferStatus.PENDING,
    },
    _sum: { quantitySent: true },
  });
  return Number((agg._sum.quantitySent ?? 0).toFixed(4));
}

export async function sumPendingProductionTransferQtyForProducts(
  storeId: string,
  productIds: readonly string[]
): Promise<Map<string, number>> {
  if (productIds.length === 0) return new Map();
  const rows = await prisma.productionDepartmentTransfer.groupBy({
    by: ['productId'],
    where: {
      storeId,
      productId: { in: [...productIds] },
      status: ProductionDepartmentTransferStatus.PENDING,
    },
    _sum: { quantitySent: true },
  });
  return new Map(
    rows.map((row) => [row.productId, Number((row._sum.quantitySent ?? 0).toFixed(4))])
  );
}

export function availableProductionAfterPending(onHand: number, pendingSent: number): number {
  return Number(Math.max(0, onHand - pendingSent).toFixed(4));
}

function mapPendingRow(
  row: Prisma.ProductionDepartmentTransferGetPayload<{
    include: { product: { select: { name: true } } };
  }>
): PendingProductionTransferRow {
  return {
    id: row.id,
    productId: row.productId,
    productName: row.product.name,
    destinationDepartment: row.destinationDepartment,
    quantitySent: row.quantitySent,
    status: row.status,
    sentAt: row.sentAt.toISOString(),
    sentByStaffId: row.sentByStaffId,
    note: row.note,
  };
}

export async function listPendingProductionTransfersForStore(
  storeId: string
): Promise<PendingProductionTransferRow[]> {
  const rows = await prisma.productionDepartmentTransfer.findMany({
    where: { storeId, status: ProductionDepartmentTransferStatus.PENDING },
    include: { product: { select: { name: true } } },
    orderBy: { sentAt: 'asc' },
  });
  return rows.map(mapPendingRow);
}

export async function listPendingProductionTransfersForCurrentStore(): Promise<
  PendingProductionTransferRow[]
> {
  const ctx = await resolveWasteWriteStoreContext();
  if (!ctx.storeId) return [];
  return listPendingProductionTransfersForStore(ctx.storeId);
}

export async function sendProductionDepartmentTransfer(input: {
  actor: RoleSubject & { id: string };
  productId: string;
  destinationDepartment: Department;
  quantity: number;
  clientMutationId?: string | null;
  note?: string | null;
}): Promise<{ transfer: PendingProductionTransferRow; pendingTransfers: PendingProductionTransferRow[] }> {
  assertCanSendProductionDepartmentTransfer(input.actor);
  assertFoodDestinationDepartment(input.destinationDepartment);
  if (!Number.isFinite(input.quantity) || input.quantity <= 0) {
    throw new InventoryLedgerError('Quantity must be positive.', 'INVALID_QTY', 400);
  }

  const ctx = await resolveWasteWriteStoreContext();
  const storeId = ctx.storeId;
  if (!storeId) {
    throw new InventoryLedgerError('Store context is required.', 'NO_STORE', 400);
  }

  if (input.clientMutationId?.trim()) {
    const existing = await prisma.productionDepartmentTransfer.findUnique({
      where: { clientMutationId: input.clientMutationId.trim() },
      include: { product: { select: { name: true } } },
    });
    if (existing) {
      if (existing.storeId !== storeId) {
        throw new InventoryLedgerError('Transfer not found.', 'NOT_FOUND', 404);
      }
      const pending = await listPendingProductionTransfersForStore(storeId);
      return { transfer: mapPendingRow(existing), pendingTransfers: pending };
    }
  }

  const transfer = await prisma.$transaction(async (tx) => {
    await lockProductInventory(tx, input.productId, InventoryLocation.Deli_Grab_N_Go);
    if (input.clientMutationId?.trim()) {
      const duplicate = await tx.productionDepartmentTransfer.findUnique({
        where: { clientMutationId: input.clientMutationId.trim() },
        include: { product: { select: { name: true } } },
      });
      if (duplicate) {
        if (duplicate.storeId !== storeId) {
          throw new InventoryLedgerError('Transfer not found.', 'NOT_FOUND', 404);
        }
        return mapPendingRow(duplicate);
      }
    }
    const onHand = await readScopedLocationOnHand(
      tx,
      input.productId,
      InventoryLocation.Deli_Grab_N_Go,
      ctx.storeScope
    );
    const pending = await sumPendingProductionTransferQty(tx, input.productId, storeId);
    const available = availableProductionAfterPending(onHand, pending);
    if (input.quantity > available + 0.0001) {
      throw new InventoryLedgerError(
        `Only ${available} units are available in production stock (${pending} reserved for pending sends).`,
        'INSUFFICIENT_PRODUCTION',
        409
      );
    }
  const created = await tx.productionDepartmentTransfer.create({
      data: {
        storeId,
        productId: input.productId,
        destinationDepartment: input.destinationDepartment,
        quantitySent: Number(input.quantity.toFixed(4)),
        status: ProductionDepartmentTransferStatus.PENDING,
        sentByStaffId: input.actor.id,
        note: input.note?.trim() || null,
        clientMutationId: input.clientMutationId?.trim() || null,
      },
      include: { product: { select: { name: true } } },
    });
    return mapPendingRow(created);
  }, LEDGER_WRITE_TX);

  const pendingTransfers = await listPendingProductionTransfersForStore(storeId);
  return { transfer, pendingTransfers };
}

export async function cancelProductionDepartmentTransfer(input: {
  actor: RoleSubject & { id: string };
  transferId: string;
}): Promise<{ transfer: PendingProductionTransferRow; pendingTransfers: PendingProductionTransferRow[] }> {
  assertCanSendProductionDepartmentTransfer(input.actor);
  const ctx = await resolveWasteWriteStoreContext();
  const storeId = ctx.storeId;
  if (!storeId) throw new InventoryLedgerError('Store context is required.', 'NO_STORE', 400);

  const updated = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "production_department_transfers" WHERE "id" = ${input.transferId} FOR UPDATE`;
    const row = await tx.productionDepartmentTransfer.findUnique({ where: { id: input.transferId } });
    if (!row || row.storeId !== storeId) {
      throw new InventoryLedgerError('Transfer not found.', 'NOT_FOUND', 404);
    }
    if (row.status !== ProductionDepartmentTransferStatus.PENDING) {
      throw new InventoryLedgerError('Transfer is no longer pending.', 'CONFLICT', 409);
    }
    const saved = await tx.productionDepartmentTransfer.update({
      where: { id: input.transferId },
      data: { status: ProductionDepartmentTransferStatus.CANCELLED },
      include: { product: { select: { name: true } } },
    });
    return mapPendingRow(saved);
  }, LEDGER_WRITE_TX);

  const pendingTransfers = await listPendingProductionTransfersForStore(storeId);
  return { transfer: updated, pendingTransfers };
}

export async function confirmProductionDepartmentTransfer(input: {
  actor: RoleSubject & { id: string };
  transferId: string;
  quantityReceived: number;
  confirmMutationId?: string | null;
}): Promise<{
  transfer: PendingProductionTransferRow;
  pendingTransfers: PendingProductionTransferRow[];
  level?: StockLevel;
}> {
  assertCanConfirmProductionDepartmentTransfer(input.actor);
  const ctx = await resolveWasteWriteStoreContext();
  const storeId = ctx.storeId;
  if (!storeId) throw new InventoryLedgerError('Store context is required.', 'NO_STORE', 400);

  if (input.confirmMutationId?.trim()) {
    const prior = await prisma.productionDepartmentTransfer.findUnique({
      where: { confirmMutationId: input.confirmMutationId.trim() },
      include: { product: { select: { name: true } } },
    });
    if (prior && prior.status === ProductionDepartmentTransferStatus.CONFIRMED) {
      if (prior.storeId !== storeId) {
        throw new InventoryLedgerError('Transfer not found.', 'NOT_FOUND', 404);
      }
      const pending = await listPendingProductionTransfersForStore(storeId);
      const level = await reloadLevelAfterPdtConfirm(prior.productId);
      return { transfer: mapPendingRow(prior), pendingTransfers: pending, level };
    }
  }

  if (!Number.isFinite(input.quantityReceived) || input.quantityReceived < 0) {
    throw new InventoryLedgerError('Received quantity must be zero or greater.', 'INVALID_QTY', 400);
  }

  let productId = '';
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "production_department_transfers" WHERE "id" = ${input.transferId} FOR UPDATE`;
    const row = await tx.productionDepartmentTransfer.findUnique({ where: { id: input.transferId } });
    if (!row || row.storeId !== storeId) {
      throw new InventoryLedgerError('Transfer not found.', 'NOT_FOUND', 404);
    }
    if (row.status !== ProductionDepartmentTransferStatus.PENDING) {
      throw new InventoryLedgerError('Transfer is no longer pending.', 'CONFLICT', 409);
    }
    if (input.quantityReceived > row.quantitySent + 0.0001) {
      throw new InventoryLedgerError('Received quantity exceeds sent quantity.', 'INVALID_QTY', 400);
    }
    productId = row.productId;
    const referenceId = `PDT-${row.id}`;
    if (input.quantityReceived > 0) {
      await confirmProductionDepartmentTransferLedger(tx, {
        transferId: row.id,
        productId: row.productId,
        staffId: input.actor.id,
        quantityReceived: input.quantityReceived,
        destinationDepartment: row.destinationDepartment,
        storeId: row.storeId,
        storeScope: ctx.storeScope,
        referenceId,
      });
    }
    await tx.productionDepartmentTransfer.update({
      where: { id: row.id },
      data: {
        status: ProductionDepartmentTransferStatus.CONFIRMED,
        quantityReceived: Number(input.quantityReceived.toFixed(4)),
        confirmedByStaffId: input.actor.id,
        confirmedAt: new Date(),
        confirmMutationId: input.confirmMutationId?.trim() || null,
      },
    });
  }, LEDGER_WRITE_TX);

  const saved = await prisma.productionDepartmentTransfer.findUniqueOrThrow({
    where: { id: input.transferId },
    include: { product: { select: { name: true } } },
  });
  const pendingTransfers = await listPendingProductionTransfersForStore(storeId);
  const level = await reloadLevelAfterPdtConfirm(productId);
  return { transfer: mapPendingRow(saved), pendingTransfers, level };
}

export async function assertProductionMoveWithinAvailable(
  tx: Prisma.TransactionClient,
  productId: string,
  quantity: number,
  onHand: number,
  storeId: string
): Promise<number> {
  const pending = await sumPendingProductionTransferQty(tx, productId, storeId);
  const available = availableProductionAfterPending(onHand, pending);
  if (!(available > 0)) {
    throw new InventoryLedgerError(
      'Nothing is in production stock to move.',
      'INSUFFICIENT_PRODUCTION',
      409
    );
  }
  if (quantity > available + 0.0001) {
    throw new InventoryLedgerError(
      `Quantity ${quantity} is more than the ${available} production (${pending} reserved for pending sends).`,
      'QTY_OVER_ON_HAND',
      409
    );
  }
  return Number(Math.min(quantity, available).toFixed(4));
}

export async function operationalStoreIdForTransfers(): Promise<string | null> {
  const scope = await getOperationalStoreForRequest();
  return scope.storeId ?? null;
}

export async function listPendingForOperationalScope(): Promise<PendingProductionTransferRow[]> {
  const scope = await getOperationalStoreForRequest();
  if (!scope.storeId) return [];
  const filter = operationalStoreWhere(scope);
  if (!filter) return listPendingProductionTransfersForStore(scope.storeId);
  return listPendingProductionTransfersForStore(scope.storeId);
}