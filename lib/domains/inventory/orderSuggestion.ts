import type { StockLevel } from '@/lib/domains/inventory/stock';
import { stockFromPar } from '@/lib/domains/inventory/parLevel';
import { effectiveMinUnits } from '@/lib/domains/orders/minOnHand';

export type OrderSuggestionBasis = 'par_no_history' | 'forecast';

export type OrderBreakdown = {
  basis: OrderSuggestionBasis;
  demandSource: 'sales' | 'production_consume';
  demandPerDay: number;
  lookbackDaysUsed: number;
  coverageDays: number;
  neededUnits: number;
  usableFloorUnits: number;
  usableStorageUnits: number;
  usableTotalUnits: number;
  expiredExcludedUnits: number;
  incomingPoCases: number;
  hasUnparsedOpenPo: boolean;
  perishableCapped: boolean;
  perishableCapCases: number | null;
  suggestedCases: number;
  casePackSize: number;
  shortReason: string;
  internalProductionAddOnUnits?: number;
};

export type EffectiveOrderingSettings = {
  lookbackDays: number;
  slowLookbackDays: number;
  slowThreshold: number;
  deliveryDays: number;
  nextOrderDays: number;
  safetyDays: number;
  capPerishables: boolean;
  seasonalFactor?: number;
};

export type OrderSuggestionProductInputs = {
  primaryWindowUnits: number;
  slowWindowUnits: number;
  usesProductionConsume: boolean;
  expiredStorageQty: number;
  storageQty: number;
  incomingPoCases: number;
  hasUnparsedOpenPo: boolean;
  extraProductionDemandUnits?: number;
};

export type OrderSuggestionResult = {
  orderCases: number;
  orderCost: number;
  low: boolean;
  forecastDriven: boolean;
  suggestedCases: number;
  forecastRationale: string;
  forecastDailyVelocity: number | null;
  usableStorageQty: number;
  expiredStorageQty: number;
  usableTotalStock: number;
  expiredExcluded: number;
  incomingPoCases: number;
  hasUnparsedOpenPo: boolean;
  orderBreakdown: OrderBreakdown;
};

function round2(value: number): number {
  return Number(value.toFixed(2));
}

export function computeOrderSuggestion(
  row: StockLevel,
  settings: EffectiveOrderingSettings,
  inputs: OrderSuggestionProductInputs
): OrderSuggestionResult {
  const casePackSize = row.casePackSize > 0 ? row.casePackSize : 1;
  const unitCost = row.unitCost > 0 ? row.unitCost : 0;

  if (row.isManufactured) {
    const emptyBreakdown: OrderBreakdown = {
      basis: 'forecast',
      demandSource: 'sales',
      demandPerDay: 0,
      lookbackDaysUsed: settings.lookbackDays,
      coverageDays: 0,
      neededUnits: 0,
      usableFloorUnits: 0,
      usableStorageUnits: 0,
      usableTotalUnits: 0,
      expiredExcludedUnits: 0,
      incomingPoCases: 0,
      hasUnparsedOpenPo: false,
      perishableCapped: false,
      perishableCapCases: null,
      suggestedCases: 0,
      casePackSize,
      shortReason: 'Manufactured SKU',
    };
    return {
      orderCases: 0,
      orderCost: 0,
      low: false,
      forecastDriven: false,
      suggestedCases: 0,
      forecastRationale: '',
      forecastDailyVelocity: null,
      usableStorageQty: 0,
      expiredStorageQty: 0,
      usableTotalStock: 0,
      expiredExcluded: 0,
      incomingPoCases: 0,
      hasUnparsedOpenPo: false,
      orderBreakdown: emptyBreakdown,
    };
  }

  const expiredFloorQty = Number(row.expiredFloorQty ?? 0);
  const floorOnHand = Number(row.onHand ?? 0);
  const usableFloorQty = Math.max(0, Number((floorOnHand - expiredFloorQty).toFixed(2)));
  const storageQty = Number(inputs.storageQty ?? row.storageQty ?? 0);
  const expiredStorageQty = Math.max(0, Number(inputs.expiredStorageQty.toFixed(2)));
  const usableStorageQty = Math.max(0, Number((storageQty - expiredStorageQty).toFixed(2)));
  const usableTotalStock = usableFloorQty + usableStorageQty;
  const expiredExcluded = expiredFloorQty + expiredStorageQty;
  const incomingPoCases = Math.max(0, inputs.incomingPoCases);
  const incomingUnits = incomingPoCases * casePackSize;
  const hasUnparsedOpenPo = inputs.hasUnparsedOpenPo;
  const seasonal = settings.seasonalFactor && settings.seasonalFactor > 0 ? settings.seasonalFactor : 1;

  const parUnits = effectiveMinUnits({
    minOnHandUnits: row.minOnHandUnits,
    parCases: row.parCases,
    casePackSize: row.casePackSize,
  });

  const noHistory =
    inputs.primaryWindowUnits <= 0 && inputs.slowWindowUnits <= 0;

  if (noHistory) {
    const addOnUnitsNoHistory = inputs.usesProductionConsume
      ? 0
      : Math.max(0, inputs.extraProductionDemandUnits ?? 0);
    const parLine = stockFromPar({
      onHand: usableTotalStock,
      casePackSize,
      unitCost,
      parCases: row.parCases,
      minOnHandUnits: row.minOnHandUnits,
    });
    const parNeededUnits = Math.max(parLine.parUnits, addOnUnitsNoHistory);
    const parOrderCases =
      addOnUnitsNoHistory > parLine.parUnits
        ? Math.max(
            parLine.orderCases,
            Math.ceil((parNeededUnits - usableTotalStock) / casePackSize)
          )
        : parLine.orderCases;
    const breakdown: OrderBreakdown = {
      basis: 'par_no_history',
      demandSource: inputs.usesProductionConsume ? 'production_consume' : 'sales',
      demandPerDay: 0,
      lookbackDaysUsed: settings.lookbackDays,
      coverageDays:
        settings.deliveryDays + settings.nextOrderDays + settings.safetyDays,
      neededUnits: parNeededUnits,
      usableFloorUnits: usableFloorQty,
      usableStorageUnits: usableStorageQty,
      usableTotalUnits: usableTotalStock,
      expiredExcludedUnits: expiredExcluded,
      incomingPoCases,
      hasUnparsedOpenPo,
      perishableCapped: false,
      perishableCapCases: null,
      suggestedCases: parOrderCases,
      casePackSize,
      shortReason: 'No sales history',
      internalProductionAddOnUnits: addOnUnitsNoHistory > 0 ? addOnUnitsNoHistory : undefined,
    };
    return {
      orderCases: parOrderCases,
      orderCost: Number((parOrderCases * casePackSize * unitCost).toFixed(2)),
      low: parLine.low || parOrderCases > parLine.orderCases,
      forecastDriven: false,
      suggestedCases: parOrderCases,
      forecastRationale: 'Par fallback (no sales history)',
      forecastDailyVelocity: null,
      usableStorageQty,
      expiredStorageQty,
      usableTotalStock,
      expiredExcluded,
      incomingPoCases,
      hasUnparsedOpenPo,
      orderBreakdown: breakdown,
    };
  }

  const primaryAvg = inputs.primaryWindowUnits / settings.lookbackDays;
  let demandPerDay = primaryAvg;
  let lookbackUsed = settings.lookbackDays;
  const demandSource: 'sales' | 'production_consume' = inputs.usesProductionConsume
    ? 'production_consume'
    : 'sales';

  if (primaryAvg < settings.slowThreshold) {
    demandPerDay = inputs.slowWindowUnits / settings.slowLookbackDays;
    lookbackUsed = settings.slowLookbackDays;
  }
  demandPerDay *= seasonal;

  const coverageDays =
    settings.deliveryDays + settings.nextOrderDays + settings.safetyDays;
  const addOnUnits = inputs.usesProductionConsume
    ? 0
    : Math.max(0, inputs.extraProductionDemandUnits ?? 0);
  let neededUnits = demandPerDay * coverageDays + addOnUnits;
  const minOnHandActive =
    row.minOnHandUnits != null && row.minOnHandUnits > 0 && row.casePackSize > 0;
  if (minOnHandActive && row.minOnHandUnits != null) {
    neededUnits = Math.max(neededUnits, row.minOnHandUnits);
  }
  let rawCases = Math.max(
    0,
    Math.ceil((neededUnits - usableTotalStock - incomingUnits) / casePackSize)
  );

  let perishableCapped = false;
  let perishableCapCases: number | null = null;
  if (
    settings.capPerishables &&
    row.shelfLifeDays > 0 &&
    demandPerDay > 0
  ) {
    const capCases = Math.max(
      0,
      Math.floor((demandPerDay * row.shelfLifeDays - usableTotalStock) / casePackSize)
    );
    perishableCapCases = capCases;
    if (rawCases > capCases) {
      rawCases = capCases;
      perishableCapped = true;
    }
  }

  if (minOnHandActive && row.minOnHandUnits != null) {
    const minCases =
      usableTotalStock + incomingUnits >= row.minOnHandUnits
        ? 0
        : Math.max(
            1,
            Math.ceil((row.minOnHandUnits - usableTotalStock - incomingUnits) / casePackSize)
          );
    if (rawCases < minCases) rawCases = minCases;
  }

  const suggestedCases = rawCases;
  const orderCost = round2(suggestedCases * casePackSize * unitCost);
  const low = suggestedCases > 0 || usableTotalStock < parUnits;
  const minRaisedOrder =
    minOnHandActive &&
    row.minOnHandUnits != null &&
    usableTotalStock + incomingUnits < row.minOnHandUnits &&
    suggestedCases >=
      Math.max(
        1,
        Math.ceil((row.minOnHandUnits - usableTotalStock - incomingUnits) / casePackSize)
      );
  const shortReason =
    perishableCapped && !minRaisedOrder
      ? 'Perishable cap'
      : minRaisedOrder
        ? 'Minimum on hand'
        : `${lookbackUsed}d ${demandSource === 'production_consume' ? 'prep use' : 'sales'}`;

  const breakdown: OrderBreakdown = {
    basis: 'forecast',
    demandSource,
    demandPerDay: Number(demandPerDay.toFixed(4)),
    lookbackDaysUsed: lookbackUsed,
    coverageDays,
    neededUnits: Number(neededUnits.toFixed(2)),
    usableFloorUnits: usableFloorQty,
    usableStorageUnits: usableStorageQty,
    usableTotalUnits: usableTotalStock,
    expiredExcludedUnits: expiredExcluded,
    incomingPoCases,
    hasUnparsedOpenPo,
    perishableCapped,
    perishableCapCases,
    suggestedCases,
    casePackSize,
    shortReason,
    internalProductionAddOnUnits: addOnUnits > 0 ? addOnUnits : undefined,
  };

  return {
    orderCases: suggestedCases,
    orderCost,
    low,
    forecastDriven: suggestedCases > 0,
    suggestedCases,
    forecastRationale: `Coverage ${coverageDays}d · ${demandPerDay.toFixed(1)} u/day`,
    forecastDailyVelocity: Number(demandPerDay.toFixed(4)),
    usableStorageQty,
    expiredStorageQty,
    usableTotalStock,
    expiredExcluded,
    incomingPoCases,
    hasUnparsedOpenPo,
    orderBreakdown: breakdown,
  };
}

export function applyOrderSuggestionToLevel(
  row: StockLevel,
  settings: EffectiveOrderingSettings,
  inputs: OrderSuggestionProductInputs
): StockLevel {
  const suggestion = computeOrderSuggestion(row, settings, inputs);
  const usableOnHand = Math.max(
    0,
    Number(row.onHand ?? 0) - Number(row.expiredFloorQty ?? 0)
  );
  return {
    ...row,
    usableOnHand,
    onHandCases: row.onHandCases,
    low: suggestion.low,
    orderCases: suggestion.orderCases,
    orderCost: suggestion.orderCost,
    forecastRationale: suggestion.forecastRationale || undefined,
    forecastDailyVelocity: suggestion.forecastDailyVelocity ?? undefined,
    forecastDriven: suggestion.forecastDriven || undefined,
    suggestedCases: suggestion.suggestedCases,
    usableStorageQty: suggestion.usableStorageQty,
    expiredStorageQty: suggestion.expiredStorageQty,
    usableTotalStock: suggestion.usableTotalStock,
    expiredExcluded: suggestion.expiredExcluded,
    incomingPoCases: suggestion.incomingPoCases,
    hasUnparsedOpenPo: suggestion.hasUnparsedOpenPo || undefined,
    orderBreakdown: suggestion.orderBreakdown,
  };
}

export function formatBreakdownLine(key: string, value: string): string {
  return `${key}: ${value}`;
}