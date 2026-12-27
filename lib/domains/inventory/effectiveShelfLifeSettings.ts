import {
  normalizePullSensitivityDays,
  parseProductPullOverride,
  type PullSensitivityDays,
} from '@/lib/domains/inventory/pullSensitivity';
import { resolveRotationModeWithDatedRule } from '@/lib/domains/inventory/datedProductRotation';
import {
  normalizeRotationMode,
  type RotationMode,
} from '@/lib/domains/inventory/rotationMode';

export type DepartmentShelfLifeDefaults = {
  defaultRotationMode: RotationMode | null;
  defaultShelfLifeDays: number | null;
  defaultPullDays: number | null;
};

export type ProductShelfLifeFields = {
  rotationMode: string | null | undefined;
  rotationModeSetAt: Date | string | null | undefined;
  shelfLifeDays: number | null | undefined;
  shelfLifeSetAt: Date | string | null | undefined;
  pullSensitivityDays: number | null | undefined;
};

export type EffectiveShelfLifeSettings = {
  rotationMode: RotationMode;
  rotationSource: 'product' | 'department' | 'default';
  shelfLifeDays: number | null;
  shelfLifeSource: 'product' | 'department' | 'unset';
  pullDays: number;
  pullSource: 'product' | 'department' | 'store';
};

function parseDeptPullDays(value: number | null | undefined): number | null {
  return parseProductPullOverride(value);
}

function parseDeptShelfDays(value: number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const rounded = Math.round(value);
  if (rounded < 1 || rounded > 365) return null;
  return rounded;
}

export function effectiveRotationModeForLots(input: {
  rotationMode: string | null | undefined;
  rotationModeSetAt: Date | string | null | undefined;
  department: DepartmentShelfLifeDefaults | null | undefined;
  shelfLifeDays?: number | null;
  shelfLifeSetAt?: Date | string | null;
  hasDatedOpenLot?: boolean;
}): RotationMode {
  return resolveRotationModeWithDatedRule({
    rotationMode: input.rotationMode,
    rotationModeSetAt: input.rotationModeSetAt,
    shelfLifeDays: input.shelfLifeDays,
    shelfLifeSetAt: input.shelfLifeSetAt,
    department: input.department,
    hasDatedOpenLot: input.hasDatedOpenLot,
  });
}

export function resolveEffectiveShelfLifeSettings(input: {
  product: ProductShelfLifeFields;
  department: DepartmentShelfLifeDefaults | null | undefined;
  storePullDays: PullSensitivityDays;
}): EffectiveShelfLifeSettings {
  const dept = input.department ?? {
    defaultRotationMode: null,
    defaultShelfLifeDays: null,
    defaultPullDays: null,
  };

  let rotationMode: RotationMode;
  let rotationSource: EffectiveShelfLifeSettings['rotationSource'];
  if (input.product.rotationModeSetAt) {
    rotationMode = normalizeRotationMode(input.product.rotationMode);
    rotationSource = 'product';
  } else if (dept.defaultRotationMode) {
    rotationMode = normalizeRotationMode(dept.defaultRotationMode);
    rotationSource = 'department';
  } else {
    rotationMode = 'FRESHNESS_WINDOW';
    rotationSource = 'default';
  }

  let shelfLifeDays: number | null;
  let shelfLifeSource: EffectiveShelfLifeSettings['shelfLifeSource'];
  if (input.product.shelfLifeSetAt) {
    shelfLifeDays =
      input.product.shelfLifeDays && input.product.shelfLifeDays > 0
        ? Math.round(input.product.shelfLifeDays)
        : 7;
    shelfLifeSource = 'product';
  } else {
    const fromDept = parseDeptShelfDays(dept.defaultShelfLifeDays);
    if (fromDept !== null) {
      shelfLifeDays = fromDept;
      shelfLifeSource = 'department';
    } else {
      shelfLifeDays = null;
      shelfLifeSource = 'unset';
    }
  }

  const productPull = parseProductPullOverride(input.product.pullSensitivityDays);
  const deptPull = parseDeptPullDays(dept.defaultPullDays);
  let pullDays: number;
  let pullSource: EffectiveShelfLifeSettings['pullSource'];
  if (productPull !== null) {
    pullDays = productPull;
    pullSource = 'product';
  } else if (deptPull !== null) {
    pullDays = deptPull;
    pullSource = 'department';
  } else {
    pullDays = normalizePullSensitivityDays(input.storePullDays);
    pullSource = 'store';
  }

  return {
    rotationMode,
    rotationSource,
    shelfLifeDays,
    shelfLifeSource,
    pullDays,
    pullSource,
  };
}