export type ResolveSafeReceivingUnitCostInput = {
  caseCost: number;
  packSize: number;
  casePackSize: number;
  existingCasePackSize?: number | null;
  existingStandardCost?: number | null;
  existingReceiveCaseCost?: number | null;
};

export type ResolveSafeReceivingUnitCostResult = {
  unitCost: number;
  effectiveCasePackSize: number;
  normalizedFromCaseCost: boolean;
  deviationFlagged: boolean;
  reason?: string;
};

export type GuardLotUnitCostInput = {
  unitCost: number;
  existingStandardCost?: number | null;
  existingCasePackSize?: number | null;
  existingReceiveCaseCost?: number | null;
};

export type GuardLotUnitCostResult = {
  unitCost: number;
  normalizedFromCaseCost: boolean;
  deviationFlagged: boolean;
  reason?: string;
};

function deviationAgainstStandard(
  unitCost: number,
  existingStandardCost: number | null | undefined
): boolean {
  if (existingStandardCost == null || !(existingStandardCost > 0) || !(unitCost > 0)) {
    return false;
  }
  return unitCost / existingStandardCost >= 5 || existingStandardCost / unitCost >= 5;
}

function matchesExistingCaseCost(caseCost: number, existingReceiveCaseCost: number | null | undefined): boolean {
  if (existingReceiveCaseCost == null || !(existingReceiveCaseCost > 0) || !(caseCost > 0)) {
    return false;
  }
  return Math.abs(caseCost - existingReceiveCaseCost) / existingReceiveCaseCost <= 0.35;
}

function matchesScaledStandardCost(
  caseCost: number,
  existingCasePackSize: number,
  existingStandardCost: number
): boolean {
  if (!(caseCost > 0) || !(existingStandardCost > 0) || !(existingCasePackSize > 1)) {
    return false;
  }
  const ratio = caseCost / existingStandardCost;
  if (ratio < Math.max(3, existingCasePackSize * 0.5)) {
    return false;
  }
  const impliedUnit = caseCost / existingCasePackSize;
  return Math.abs(impliedUnit - existingStandardCost) / existingStandardCost <= 0.5;
}

function shouldNormalizeCaseCostAsUnit(
  caseCost: number,
  packSize: number,
  existingCasePackSize: number | null | undefined,
  existingStandardCost: number | null | undefined,
  existingReceiveCaseCost: number | null | undefined
): { normalize: boolean; effectiveCasePackSize: number } {
  const incomingPack = packSize > 0 ? packSize : 1;
  if (incomingPack > 1 || caseCost <= 0) {
    return { normalize: false, effectiveCasePackSize: 1 };
  }
  if (existingCasePackSize == null || !(existingCasePackSize > 1)) {
    return { normalize: false, effectiveCasePackSize: 1 };
  }
  const fromReceive = matchesExistingCaseCost(caseCost, existingReceiveCaseCost);
  const fromStandard =
    existingStandardCost != null &&
    existingStandardCost > 0 &&
    matchesScaledStandardCost(caseCost, existingCasePackSize, existingStandardCost);
  if (!fromReceive && !fromStandard) {
    return { normalize: false, effectiveCasePackSize: 1 };
  }
  return { normalize: true, effectiveCasePackSize: existingCasePackSize };
}

/** Normalize case-cost mistaken as per-unit cost on multi-pack SKUs; flag large deviations. */
export function resolveSafeReceivingUnitCost(
  input: ResolveSafeReceivingUnitCostInput
): ResolveSafeReceivingUnitCostResult {
  const caseCost = Number(input.caseCost);
  const casePackSize = input.casePackSize > 0 ? input.casePackSize : 1;
  let unitCost = casePackSize > 0 ? caseCost / casePackSize : caseCost;
  let effectiveCasePackSize = casePackSize > 0 ? casePackSize : 1;
  let normalizedFromCaseCost = false;
  let reason: string | undefined;

  const detection = shouldNormalizeCaseCostAsUnit(
    caseCost,
    input.packSize,
    input.existingCasePackSize,
    input.existingStandardCost,
    input.existingReceiveCaseCost
  );
  if (detection.normalize) {
    effectiveCasePackSize = detection.effectiveCasePackSize;
    unitCost = caseCost / effectiveCasePackSize;
    normalizedFromCaseCost = true;
    reason = 'normalized_case_cost_to_unit_cost';
  }

  const deviationFlagged = deviationAgainstStandard(unitCost, input.existingStandardCost);

  return {
    unitCost,
    effectiveCasePackSize,
    normalizedFromCaseCost,
    deviationFlagged,
    reason,
  };
}

/** Same normalization when callers pass only unit cost (e.g. postProductReceipt). */
export function guardLotUnitCost(input: GuardLotUnitCostInput): GuardLotUnitCostResult {
  let unitCost = Number(input.unitCost);
  let normalizedFromCaseCost = false;
  let reason: string | undefined;

  if (
    input.existingCasePackSize != null &&
    input.existingCasePackSize > 1 &&
    unitCost > 0
  ) {
    const detection = shouldNormalizeCaseCostAsUnit(
      unitCost,
      1,
      input.existingCasePackSize,
      input.existingStandardCost,
      input.existingReceiveCaseCost
    );
    if (detection.normalize) {
      unitCost = unitCost / input.existingCasePackSize;
      normalizedFromCaseCost = true;
      reason = 'normalized_case_cost_to_unit_cost';
    }
  }

  const deviationFlagged = deviationAgainstStandard(unitCost, input.existingStandardCost);

  return {
    unitCost,
    normalizedFromCaseCost,
    deviationFlagged,
    reason,
  };
}