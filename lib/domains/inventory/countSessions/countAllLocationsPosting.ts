import type { InventoryLocation } from '@prisma/client';
import type { LotTx } from '@/lib/domains/inventory/lots';
import type { CountLineView } from '@/lib/domains/inventory/countSessions/countSessionTypes';
import type { OperationalStoreScope } from '@/lib/domains/stores/operationalStoreScope';
import {
  buildAllLocationsCountReviewLines,
  groupCountLinesByProduct,
  onHandByCountLocation,
  pickCountGainLocation,
  splitLossQtyAcrossLocations,
} from '@/lib/domains/inventory/countSessions/countAllLocations';
import { countLineVarianceUnits } from '@/lib/domains/inventory/countSessions/countVariance';

type PostLoss = (
  tx: LotTx,
  input: {
    productId: string;
    staffId: string;
    location: InventoryLocation;
    qty: number;
    unitCost: number;
    referenceId: string;
    countLineId: string;
  }
) => Promise<void>;

type PostGain = (
  tx: LotTx,
  input: {
    productId: string;
    staffId: string;
    location: InventoryLocation;
    qty: number;
    unitCost: number;
    referenceId: string;
    countLineId: string;
  }
) => Promise<void>;

/** Approve department-wide counts: one variance per product, split losses across buckets. */
export async function postDepartmentWideCountVariances(
  tx: LotTx,
  input: {
    lines: CountLineView[];
    actorId: string;
    thresholdPct: number;
    thresholdCad: number;
    storeScope?: OperationalStoreScope;
    postCountLossPair: PostLoss;
    postCountGainPair: PostGain;
  }
): Promise<void> {
  const reviewLines = await buildAllLocationsCountReviewLines(input.lines, {
    thresholdPct: input.thresholdPct,
    thresholdCad: input.thresholdCad,
  }, tx, input.storeScope);
  const reviewByProduct = new Map(reviewLines.map((line) => [line.productId, line]));
  const groups = groupCountLinesByProduct(input.lines);

  for (const group of groups) {
    const reviewLine = reviewByProduct.get(group.productId);
    if (!reviewLine) continue;
    const variance = countLineVarianceUnits(reviewLine);
    if (variance == null || Math.abs(variance) < 0.0001) continue;

    const qty = Math.abs(variance);
    const referenceId = `COUNT-LINE-${reviewLine.id}`;
    const countLineId = reviewLine.id;
    const stockByLocation = await onHandByCountLocation(
      group.productId,
      group.countedAt,
      tx,
      input.storeScope
    );

    if (variance < 0) {
      const allocations = splitLossQtyAcrossLocations({
        lossQty: qty,
        stockByLocation,
        preferredLocation: group.primaryLine.location,
      });
      if (allocations.length === 0) {
        const fallback =
          (stockByLocation.get(group.primaryLine.location) ?? 0) > 0
            ? group.primaryLine.location
            : pickCountGainLocation(stockByLocation);
        await input.postCountLossPair(tx, {
          productId: group.productId,
          staffId: input.actorId,
          location: fallback,
          qty,
          unitCost: reviewLine.unitCostAtCount,
          referenceId,
          countLineId,
        });
        continue;
      }
      for (const slice of allocations) {
        await input.postCountLossPair(tx, {
          productId: group.productId,
          staffId: input.actorId,
          location: slice.location,
          qty: slice.qty,
          unitCost: reviewLine.unitCostAtCount,
          referenceId,
          countLineId,
        });
      }
    } else {
      const gainLocation = pickCountGainLocation(stockByLocation);
      await input.postCountGainPair(tx, {
        productId: group.productId,
        staffId: input.actorId,
        location: gainLocation,
        qty,
        unitCost: reviewLine.unitCostAtCount,
        referenceId,
        countLineId,
      });
    }
  }
}