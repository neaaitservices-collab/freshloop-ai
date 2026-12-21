export function planNegativeSaleLotConsumption(input: {
  available: number;
  qty: number;
  allowNegativeStock: boolean;
}): { canProceed: boolean; lotQtyToConsume: number; resultingOnHand: number } {
  const qty = Number(Math.abs(input.qty).toFixed(4));
  const available = Number(input.available.toFixed(4));
  const resultingOnHand = Number((available - qty).toFixed(4));

  if (!input.allowNegativeStock) {
    const canProceed = available + 0.0001 >= qty;
    return {
      canProceed,
      lotQtyToConsume: canProceed ? qty : 0,
      resultingOnHand,
    };
  }

  const lotQtyToConsume =
    available > 0.0001 ? Number(Math.min(available, qty).toFixed(4)) : 0;
  return {
    canProceed: true,
    lotQtyToConsume,
    resultingOnHand,
  };
}

export function reconcileArrivingLotQty(input: {
  qtyArriving: number;
  priorOnHand: number;
}): { shortfall: number; absorbed: number; qtyRemaining: number } {
  const qtyArriving = Number(Math.max(0, input.qtyArriving).toFixed(4));
  const shortfall =
    input.priorOnHand < -0.0001 ? Number(Math.abs(input.priorOnHand).toFixed(4)) : 0;
  let absorbed = Number(Math.min(qtyArriving, shortfall).toFixed(4));
  let qtyRemaining = Number(Math.max(0, qtyArriving - absorbed).toFixed(4));
  if (qtyRemaining <= 0.0001) {
    qtyRemaining = 0;
    absorbed = qtyArriving;
  }
  return { shortfall, absorbed, qtyRemaining };
}

export function planTransferLotReconciliation<T extends { qty: number }>(input: {
  allocations: readonly T[];
  priorToOnHand: number;
}): Array<T & { absorbed: number; qtyRemaining: number }> {
  let remainingShortfall =
    input.priorToOnHand < -0.0001
      ? Number(Math.abs(input.priorToOnHand).toFixed(4))
      : 0;
  const planned: Array<T & { absorbed: number; qtyRemaining: number }> = [];
  for (const alloc of input.allocations) {
    const r = reconcileArrivingLotQty({
      qtyArriving: alloc.qty,
      priorOnHand: -remainingShortfall,
    });
    remainingShortfall = Number(Math.max(0, remainingShortfall - r.absorbed).toFixed(4));
    planned.push({ ...alloc, absorbed: r.absorbed, qtyRemaining: r.qtyRemaining });
  }
  return planned;
}

export function planBatchReceiptLotReconciliation(
  lines: ReadonlyArray<{ productId: string; qtyArriving: number }>,
  priorOnHandByProduct: ReadonlyMap<string, number>
): Array<{ productId: string; qtyArriving: number; absorbed: number; qtyRemaining: number }> {
  const runningShortfall = new Map<string, number>();
  const planned: Array<{
    productId: string;
    qtyArriving: number;
    absorbed: number;
    qtyRemaining: number;
  }> = [];

  for (const line of lines) {
    if (!runningShortfall.has(line.productId)) {
      const prior = priorOnHandByProduct.get(line.productId) ?? 0;
      const seed = prior < -0.0001 ? Number(Math.abs(prior).toFixed(4)) : 0;
      runningShortfall.set(line.productId, seed);
    }
    const short = runningShortfall.get(line.productId) ?? 0;
    const r = reconcileArrivingLotQty({
      qtyArriving: line.qtyArriving,
      priorOnHand: -short,
    });
    runningShortfall.set(
      line.productId,
      Number(Math.max(0, short - r.absorbed).toFixed(4))
    );
    planned.push({
      productId: line.productId,
      qtyArriving: line.qtyArriving,
      absorbed: r.absorbed,
      qtyRemaining: r.qtyRemaining,
    });
  }
  return planned;
}