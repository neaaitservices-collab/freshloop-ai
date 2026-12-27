import type { RoleName } from '@/lib/utils/roles';
import { prisma } from '@/lib/db/prisma';
import { prismaErrorCode } from '@/lib/db/prismaErrorCode';
import { invalidateInventoryCaches } from '@/lib/domains/inventory/inventoryCache';
import type { EffectiveOrderingSettings } from '@/lib/domains/inventory/orderSuggestion';
import { getOperationalStoreForRequest } from '@/lib/domains/stores/operationalStoreScope';
import { getDefaultStoreId } from '@/lib/domains/stores/activeStore';
import type { OrderingSettingsPatchInput } from '@/lib/security/schemas/orderingSettings';

export const GLOBAL_SCOPE_KEY = 'GLOBAL';

export const CODE_DEFAULT_ORDERING_SETTINGS: EffectiveOrderingSettings = {
  lookbackDays: 7,
  slowLookbackDays: 14,
  slowThreshold: 1,
  deliveryDays: 2,
  nextOrderDays: 1,
  safetyDays: 1,
  capPerishables: true,
};

export type ResolvedOrderingSettings = EffectiveOrderingSettings & {
  scopeKey: string;
  storeId: string | null;
  hasStoreOverride: boolean;
};

type OrderingRow = {
  lookbackDays: number | null;
  slowLookbackDays: number | null;
  slowThreshold: number | null;
  deliveryDays: number | null;
  nextOrderDays: number | null;
  safetyDays: number | null;
  capPerishables: boolean | null;
};

export function storeScopeKey(storeId: string): string {
  return `store:${storeId}`;
}

export function resolveRow(
  storeRow: OrderingRow | null | undefined,
  globalRow: OrderingRow | null | undefined
): EffectiveOrderingSettings {
  const pick = <T>(field: keyof OrderingRow): T =>
    (storeRow?.[field] ?? globalRow?.[field] ?? CODE_DEFAULT_ORDERING_SETTINGS[field as keyof EffectiveOrderingSettings]) as T;
  return {
    lookbackDays: pick<number>('lookbackDays'),
    slowLookbackDays: Math.max(pick<number>('lookbackDays'), pick<number>('slowLookbackDays')),
    slowThreshold: pick<number>('slowThreshold'),
    deliveryDays: pick<number>('deliveryDays'),
    nextOrderDays: pick<number>('nextOrderDays'),
    safetyDays: pick<number>('safetyDays'),
    capPerishables: pick<boolean>('capPerishables'),
  };
}

async function readGlobalRow(): Promise<OrderingRow | null> {
  try {
    return await prisma.orderingSetting.findUnique({
      where: { scopeKey: GLOBAL_SCOPE_KEY },
      select: {
        lookbackDays: true,
        slowLookbackDays: true,
        slowThreshold: true,
        deliveryDays: true,
        nextOrderDays: true,
        safetyDays: true,
        capPerishables: true,
      },
    });
  } catch (error) {
    const code = prismaErrorCode(error);
    if (code === 'P2021' || code === 'P2022') return null;
    throw error;
  }
}

async function readStoreRow(storeId: string): Promise<OrderingRow | null> {
  try {
    return await prisma.orderingSetting.findUnique({
      where: { scopeKey: storeScopeKey(storeId) },
      select: {
        lookbackDays: true,
        slowLookbackDays: true,
        slowThreshold: true,
        deliveryDays: true,
        nextOrderDays: true,
        safetyDays: true,
        capPerishables: true,
      },
    });
  } catch (error) {
    const code = prismaErrorCode(error);
    if (code === 'P2021' || code === 'P2022') return null;
    throw error;
  }
}

export async function getEffectiveOrderingSettingsForStore(
  storeId: string
): Promise<ResolvedOrderingSettings> {
  const [globalRow, storeRow] = await Promise.all([readGlobalRow(), readStoreRow(storeId)]);
  return {
    ...resolveRow(storeRow, globalRow),
    scopeKey: storeScopeKey(storeId),
    storeId,
    hasStoreOverride: storeRow != null,
  };
}

export async function getOperationalOrderingSettings(): Promise<ResolvedOrderingSettings> {
  const scope = await getOperationalStoreForRequest();
  return getEffectiveOrderingSettingsForStore(scope.storeId);
}

export async function getResolvedGlobalOrderingSettings(): Promise<EffectiveOrderingSettings> {
  const globalRow = await readGlobalRow();
  return resolveRow(null, globalRow);
}

export async function getGlobalOrderingSettingsResponse(): Promise<ResolvedOrderingSettings> {
  return {
    ...(await getResolvedGlobalOrderingSettings()),
    scopeKey: GLOBAL_SCOPE_KEY,
    storeId: null,
    hasStoreOverride: false,
  };
}

export type OrderingSettingsPermissions = {
  canEditDefaults: boolean;
  canEditStore: boolean;
  canReadDefaults: boolean;
  canResetStore: boolean;
  allowedStoreIds: string[] | 'all';
};

export function orderingSettingsPermissions(input: {
  role: RoleName;
  staffStoreId: string | null;
  defaultStoreId: string;
  targetStoreId?: string;
}): OrderingSettingsPermissions {
  const ownStoreId = input.staffStoreId?.trim() || input.defaultStoreId;
  if (input.role === 'ADMIN') {
    return {
      canEditDefaults: true,
      canEditStore: true,
      canReadDefaults: true,
      canResetStore: true,
      allowedStoreIds: 'all',
    };
  }
  if (input.role === 'INVENTORY_MANAGER') {
    return {
      canEditDefaults: false,
      canEditStore: true,
      canReadDefaults: true,
      canResetStore: true,
      allowedStoreIds: 'all',
    };
  }
  if (input.role === 'STORE_MANAGER') {
    const allowed =
      !input.targetStoreId || input.targetStoreId === ownStoreId ? [ownStoreId] : [];
    return {
      canEditDefaults: false,
      canEditStore: allowed.length > 0,
      canReadDefaults: true,
      canResetStore: allowed.length > 0,
      allowedStoreIds: [ownStoreId],
    };
  }
  return {
    canEditDefaults: false,
    canEditStore: false,
    canReadDefaults: false,
    canResetStore: false,
    allowedStoreIds: [],
  };
}

async function assertStoreTarget(
  actor: { role: RoleName; staffStoreId: string | null },
  targetStoreId: string
): Promise<void> {
  const perms = orderingSettingsPermissions({
    role: actor.role,
    staffStoreId: actor.staffStoreId,
    defaultStoreId: (await getDefaultStoreId(prisma)) ?? '',
    targetStoreId,
  });
  if (perms.allowedStoreIds !== 'all' && !perms.allowedStoreIds.includes(targetStoreId)) {
    throw Object.assign(new Error('Forbidden'), { statusCode: 403 });
  }
}

export async function patchOrderingSettings(
  actor: { id: string; role: RoleName; staffStoreId: string | null },
  input: OrderingSettingsPatchInput
): Promise<void> {
  if (input.scope === 'defaults') {
    const perms = orderingSettingsPermissions({
      role: actor.role,
      staffStoreId: actor.staffStoreId,
      defaultStoreId: (await getDefaultStoreId(prisma)) ?? '',
    });
    if (!perms.canEditDefaults) {
      throw Object.assign(new Error('Forbidden'), { statusCode: 403 });
    }
    await prisma.orderingSetting.upsert({
      where: { scopeKey: GLOBAL_SCOPE_KEY },
      create: {
        scopeKey: GLOBAL_SCOPE_KEY,
        storeId: null,
        lookbackDays: input.lookbackDays ?? null,
        slowLookbackDays: input.slowLookbackDays ?? null,
        slowThreshold: input.slowThreshold ?? null,
        deliveryDays: input.deliveryDays ?? null,
        nextOrderDays: input.nextOrderDays ?? null,
        safetyDays: input.safetyDays ?? null,
        capPerishables: input.capPerishables ?? null,
      },
      update: {
        ...(input.lookbackDays !== undefined ? { lookbackDays: input.lookbackDays } : {}),
        ...(input.slowLookbackDays !== undefined ? { slowLookbackDays: input.slowLookbackDays } : {}),
        ...(input.slowThreshold !== undefined ? { slowThreshold: input.slowThreshold } : {}),
        ...(input.deliveryDays !== undefined ? { deliveryDays: input.deliveryDays } : {}),
        ...(input.nextOrderDays !== undefined ? { nextOrderDays: input.nextOrderDays } : {}),
        ...(input.safetyDays !== undefined ? { safetyDays: input.safetyDays } : {}),
        ...(input.capPerishables !== undefined ? { capPerishables: input.capPerishables } : {}),
      },
    });
    invalidateInventoryCaches();
    return;
  }

  const targetStoreId = input.targetStoreId?.trim();
  if (!targetStoreId) {
    throw Object.assign(new Error('targetStoreId is required.'), { statusCode: 400 });
  }
  const storeExists = await prisma.store.findUnique({
    where: { id: targetStoreId },
    select: { id: true },
  });
  if (!storeExists) {
    throw Object.assign(new Error('Store not found.'), { statusCode: 404 });
  }
  await assertStoreTarget(actor, targetStoreId);
  const perms = orderingSettingsPermissions({
    role: actor.role,
    staffStoreId: actor.staffStoreId,
    defaultStoreId: (await getDefaultStoreId(prisma)) ?? '',
    targetStoreId,
  });
  if (!perms.canEditStore && !perms.canResetStore) {
    throw Object.assign(new Error('Forbidden'), { statusCode: 403 });
  }

  if (input.reset === true) {
    await prisma.orderingSetting.deleteMany({
      where: { scopeKey: storeScopeKey(targetStoreId) },
    });
    invalidateInventoryCaches();
    return;
  }

  await prisma.orderingSetting.upsert({
    where: { scopeKey: storeScopeKey(targetStoreId) },
    create: {
      scopeKey: storeScopeKey(targetStoreId),
      storeId: targetStoreId,
      lookbackDays: input.lookbackDays ?? null,
      slowLookbackDays: input.slowLookbackDays ?? null,
      slowThreshold: input.slowThreshold ?? null,
      deliveryDays: input.deliveryDays ?? null,
      nextOrderDays: input.nextOrderDays ?? null,
      safetyDays: input.safetyDays ?? null,
      capPerishables: input.capPerishables ?? null,
    },
    update: {
      ...(input.lookbackDays !== undefined ? { lookbackDays: input.lookbackDays } : {}),
      ...(input.slowLookbackDays !== undefined ? { slowLookbackDays: input.slowLookbackDays } : {}),
      ...(input.slowThreshold !== undefined ? { slowThreshold: input.slowThreshold } : {}),
      ...(input.deliveryDays !== undefined ? { deliveryDays: input.deliveryDays } : {}),
      ...(input.nextOrderDays !== undefined ? { nextOrderDays: input.nextOrderDays } : {}),
      ...(input.safetyDays !== undefined ? { safetyDays: input.safetyDays } : {}),
      ...(input.capPerishables !== undefined ? { capPerishables: input.capPerishables } : {}),
    },
  });
  invalidateInventoryCaches();
}

export type BuyListForecastQueryOverrides = {
  velocityLookbackDays?: number;
  leadTimeDays?: number;
  safetyStockDays?: number;
  seasonalFactor?: number;
};

export function explicitBuyForecastOverridesFromSearchParams(
  params: URLSearchParams,
  parsed: {
    lookbackDays: number;
    leadTimeDays: number;
    safetyDays: number;
    seasonalFactor?: number;
  }
): BuyListForecastQueryOverrides | undefined {
  const overrides: BuyListForecastQueryOverrides = {};
  if (params.has('lookbackDays')) overrides.velocityLookbackDays = parsed.lookbackDays;
  if (params.has('leadTimeDays')) overrides.leadTimeDays = parsed.leadTimeDays;
  if (params.has('safetyDays')) overrides.safetyStockDays = parsed.safetyDays;
  if (params.has('seasonalFactor') && parsed.seasonalFactor !== undefined) {
    overrides.seasonalFactor = parsed.seasonalFactor;
  }
  return Object.keys(overrides).length > 0 ? overrides : undefined;
}

export function buyForecastOverridesToSettingsPartial(
  overrides?: BuyListForecastQueryOverrides
):
  | {
      velocityLookbackDays?: number;
      leadTimeDays?: number;
      safetyStockDays?: number;
      hooks?: { seasonalFactor?: number };
    }
  | undefined {
  if (!overrides) return undefined;
  const partial: {
    velocityLookbackDays?: number;
    leadTimeDays?: number;
    safetyStockDays?: number;
    hooks?: { seasonalFactor?: number };
  } = {};
  if (overrides.velocityLookbackDays !== undefined) {
    partial.velocityLookbackDays = overrides.velocityLookbackDays;
  }
  if (overrides.leadTimeDays !== undefined) partial.leadTimeDays = overrides.leadTimeDays;
  if (overrides.safetyStockDays !== undefined) partial.safetyStockDays = overrides.safetyStockDays;
  if (overrides.seasonalFactor !== undefined) {
    partial.hooks = { seasonalFactor: overrides.seasonalFactor };
  }
  return Object.keys(partial).length > 0 ? partial : undefined;
}

export function mergeBuyListForecastOverrides(
  partialConfig?: {
    velocityLookbackDays?: number;
    leadTimeDays?: number;
    safetyStockDays?: number;
    hooks?: { seasonalFactor?: number };
  },
  forecastOverrides?: BuyListForecastQueryOverrides
): BuyListForecastQueryOverrides | undefined {
  const merged: BuyListForecastQueryOverrides = { ...forecastOverrides };
  if (partialConfig?.velocityLookbackDays !== undefined) {
    merged.velocityLookbackDays = partialConfig.velocityLookbackDays;
  }
  if (partialConfig?.leadTimeDays !== undefined) merged.leadTimeDays = partialConfig.leadTimeDays;
  if (partialConfig?.safetyStockDays !== undefined) {
    merged.safetyStockDays = partialConfig.safetyStockDays;
  }
  if (partialConfig?.hooks?.seasonalFactor !== undefined) {
    merged.seasonalFactor = partialConfig.hooks.seasonalFactor;
  }
  return Object.keys(merged).length > 0 ? merged : undefined;
}

export function applyBuyForecastQueryToSettings(
  settings: EffectiveOrderingSettings,
  partial?: {
    velocityLookbackDays?: number;
    leadTimeDays?: number;
    safetyStockDays?: number;
    hooks?: { seasonalFactor?: number };
  }
): EffectiveOrderingSettings {
  if (!partial) return settings;
  return {
    ...settings,
    lookbackDays:
      partial.velocityLookbackDays !== undefined
        ? partial.velocityLookbackDays
        : settings.lookbackDays,
    deliveryDays:
      partial.leadTimeDays !== undefined ? partial.leadTimeDays : settings.deliveryDays,
    safetyDays:
      partial.safetyStockDays !== undefined ? partial.safetyStockDays : settings.safetyDays,
    seasonalFactor:
      partial.hooks?.seasonalFactor !== undefined
        ? partial.hooks.seasonalFactor
        : settings.seasonalFactor,
  };
}

export function effectiveBuyForecastResponseConfig(
  settings: EffectiveOrderingSettings
): {
  lookbackDays: number;
  leadTimeDays: number;
  safetyDays: number;
  seasonalFactor: number;
} {
  return {
    lookbackDays: settings.lookbackDays,
    leadTimeDays: settings.deliveryDays,
    safetyDays: settings.safetyDays,
    seasonalFactor: settings.seasonalFactor && settings.seasonalFactor > 0 ? settings.seasonalFactor : 1,
  };
}