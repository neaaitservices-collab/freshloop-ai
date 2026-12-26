import { InventoryLocation, Prisma, TransactionType } from '@prisma/client';
import { getCurrentStock } from '@/lib/domains/inventory/ledger';
import type { LotTx } from '@/lib/domains/inventory/lots';
import {
  listStoresForCatalogWrite,
  readScopedProductOnHand,
} from '@/lib/domains/stores/operationalAdminStoreScope';
import { operationalStoreWhere } from '@/lib/domains/stores/operationalStorePredicate';
import type { OperationalStoreScope } from '@/lib/domains/stores/operationalStoreScope';
import { storeIdForWrite } from '@/lib/domains/stores/storeStamp';

const PACK_RESCALE_STAFF_ID = 'PACK-SIZE-RESCALE';

function roundQty(value: number): number {
  return Number(value.toFixed(4));
}

function caseDecimal(value: number): Prisma.Decimal {
  return new Prisma.Decimal(Number(value.toFixed(6)));
}

function formatPack(value: number): string {
  const fixed = Number(value.toFixed(6));
  return Number.isInteger(fixed) ? String(fixed) : String(fixed);
}

function formatUnits(value: number): string {
  return String(roundQty(value));
}

function ledgerSnapshotForNewPack(newPack: number) {
  const q = caseDecimal(newPack);
  return {
    qtyCases: caseDecimal(0),
    snapshotPackSize: q,
    snapshotPackUnit: 'units',
    snapshotYieldMultiplier: caseDecimal(1),
    snapshotSplitFactor: caseDecimal(1),
    snapshotSellablePerCase: q,
  };
}

async function rescaleOnHandForPackChangeInStore(
  tx: LotTx,
  productId: string,
  oldPack: number,
  newPack: number,
  storeScope: OperationalStoreScope | undefined,
  stampStoreId: string | undefined
): Promise<void> {
  const p = Number(oldPack);
  const q = Number(newPack);
  if (!(p > 0) || !(q > 0) || Math.abs(p - q) < 0.000_000_1) {
    return;
  }

  const onHandBefore = storeScope?.multiStore
    ? roundQty(await readScopedProductOnHand(tx, productId, storeScope))
    : roundQty(await getCurrentStock(productId, undefined, tx));
  if (Math.abs(onHandBefore) < 0.0001) {
    return;
  }

  const factor = q / p;
  const onHandAfter = roundQty(onHandBefore * factor);
  const delta = roundQty(onHandAfter - onHandBefore);
  if (Math.abs(delta) < 0.0001) {
    return;
  }

  const casesKept = roundQty(onHandBefore / p);
  let roundingNote = '';
  const storeFilter = operationalStoreWhere(storeScope);
  const openLots = await tx.inventoryLot.findMany({
    where: {
      AND: [
        ...(storeFilter ? [storeFilter] : []),
        { productId, qtyRemaining: { gt: 0 } },
      ],
    },
    select: { id: true, qtyRemaining: true },
    orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }],
  });

  const scaledQtys: number[] = [];
  for (const lot of openLots) {
    const raw = lot.qtyRemaining * factor;
    const next = roundQty(raw);
    if (Math.abs(next - raw) >= 0.000_05) {
      roundingNote = ' (lot qty rounded to 4 decimals)';
    }
    scaledQtys.push(next);
  }
  const lotSumAfter = roundQty(scaledQtys.reduce((sum, n) => sum + n, 0));
  if (openLots.length > 0 && Math.abs(lotSumAfter - onHandAfter) >= 0.0001) {
    const lastIdx = scaledQtys.length - 1;
    scaledQtys[lastIdx] = roundQty(scaledQtys[lastIdx] + (onHandAfter - lotSumAfter));
    roundingNote = roundingNote || ' (lot qty rounded to 4 decimals)';
  }
  for (let i = 0; i < openLots.length; i += 1) {
    await tx.inventoryLot.update({
      where: { id: openLots[i].id },
      data: { qtyRemaining: scaledQtys[i] },
    });
  }

  const product = await tx.product.findUnique({
    where: { id: productId },
    select: { standardCost: true },
  });
  const unitCost =
    product?.standardCost != null && product.standardCost > 0 ? product.standardCost : 0;

  const note = `Pack size ${formatPack(p)}→${formatPack(q)}: kept ${formatUnits(casesKept)} cases (units ${formatUnits(onHandBefore)}→${formatUnits(onHandAfter)})${roundingNote}`;
  const referenceId =
    storeScope?.multiStore && stampStoreId
      ? `PACK-RESIZE-${productId}-${Date.now()}:${stampStoreId}`
      : `PACK-RESIZE-${productId}-${Date.now()}`;
  const snapshot = ledgerSnapshotForNewPack(q);
  const qtyCasesValue = q > 0 ? Number((delta / q).toFixed(6)) : 0;

  const writeStoreId = stampStoreId ?? (await storeIdForWrite()) ?? undefined;

  const shared = {
    productId,
    staffId: PACK_RESCALE_STAFF_ID,
    qtyChange: delta,
    qtyCases: caseDecimal(qtyCasesValue),
    snapshotPackSize: snapshot.snapshotPackSize,
    snapshotPackUnit: snapshot.snapshotPackUnit,
    snapshotYieldMultiplier: snapshot.snapshotYieldMultiplier,
    snapshotSplitFactor: snapshot.snapshotSplitFactor,
    snapshotSellablePerCase: snapshot.snapshotSellablePerCase,
    transactionType: TransactionType.Adjustment,
    unitCostAtTime: unitCost,
    referenceId,
    notes: note,
  };

  if (delta > 0) {
    await tx.inventoryTransaction.create({
      data: {
        storeId: writeStoreId,
        ...shared,
        fromLocation: InventoryLocation.External_Vendor,
        toLocation: InventoryLocation.Retail_Floor,
      },
    });
  } else {
    await tx.inventoryTransaction.create({
      data: {
        storeId: writeStoreId,
        ...shared,
        fromLocation: InventoryLocation.Retail_Floor,
        toLocation: InventoryLocation.Waste_Bin,
      },
    });
  }
}

/**
 * When sellable units per case changes from P to Q, keep the same case count and rescale
 * on-hand units and open lots by Q/P. Writes a single Adjustment ledger row for the delta.
 */
export async function rescaleOnHandForPackChange(
  tx: LotTx,
  productId: string,
  oldPack: number,
  newPack: number
): Promise<void> {
  const storeRows = await listStoresForCatalogWrite(tx);
  if (storeRows.length === 0) {
    await rescaleOnHandForPackChangeInStore(tx, productId, oldPack, newPack, undefined, undefined);
    return;
  }
  for (const { storeId, scope } of storeRows) {
    await rescaleOnHandForPackChangeInStore(tx, productId, oldPack, newPack, scope, storeId);
  }
}