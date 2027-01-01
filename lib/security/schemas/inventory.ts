import { Department } from '@prisma/client';
import { z } from 'zod';
import { rotationModeSchema } from '@/lib/domains/inventory/rotationMode';
import { numericInput } from '@/lib/security/numericInput';
import { optionalSafeText, productIdSchema, safeText } from '@/lib/security/schemas/common';
import { sanitizePlainText } from '@/lib/security/sanitize';

const itemNamePatchSchema = z
  .string()
  .max(320)
  .transform((value) => value.trim())
  .refine((value) => value.length > 0, { message: 'Item name is required.' })
  .refine((value) => value.length <= 160, { message: 'Item name is too long.' })
  .transform((value) => sanitizePlainText(value, 160));
import { isCountWeightPair } from '@/lib/domains/inventory/countWeightConversion';
import {
  crossTypeConversionMessage,
  isYieldMeasureUnit,
  yieldFactorMessage,
} from '@/lib/domains/receiving/units';

const clientMutationIdSchema = z.string().trim().min(8).max(128).optional();

const moveQuantity = numericInput(z.number().finite().positive().max(1_000_000));

/** Catalog abbreviation, name, legacy code, or catalog id. The save route resolves it. */
const pricingUnitSchema = z.string().trim().min(1).max(64);

function yieldFactorSchema(label: string) {
  return z.unknown().transform((value, ctx): number => {
    if (typeof value !== 'number') {
      ctx.addIssue({
        code: 'custom',
        message: `${label} must be a finite number greater than 0.`,
      });
      return z.NEVER;
    }
    const message = yieldFactorMessage(label, value);
    if (message) {
      ctx.addIssue({ code: 'custom', message });
      return z.NEVER;
    }
    return value;
  });
}

const optionalFloorDepartmentSchema = z.nativeEnum(Department).optional();

const moveIdentity = {
  productId: productIdSchema,
  clientMutationId: clientMutationIdSchema,
  department: optionalFloorDepartmentSchema,
};

/** Rescue, waste, production waste, and production-to-floor require a positive quantity. Markdown does not. */
export const inventoryMoveBodySchema = z.discriminatedUnion('action', [
  z.object({ ...moveIdentity, action: z.literal('rescue'), quantity: moveQuantity }).strip(),
  z.object({ ...moveIdentity, action: z.literal('waste'), quantity: moveQuantity }).strip(),
  z
    .object({ ...moveIdentity, action: z.literal('kitchen_waste'), quantity: moveQuantity })
    .strip(),
  z
    .object({ ...moveIdentity, action: z.literal('production_to_floor'), quantity: moveQuantity })
    .strip(),
  z
    .object({ ...moveIdentity, action: z.literal('production_waste'), quantity: moveQuantity })
    .strip(),
  z
    .object({
      ...moveIdentity,
      action: z.literal('markdown'),
      discountPct: z.number().finite().min(0).max(100).optional(),
    })
    .strip(),
]);

export const volumetricScrapBodySchema = z
  .object({
    buckets: z.coerce.number().finite().positive().max(500),
  })
  .strip();

const barcodePatchSchema = z
  .union([z.string().max(64), z.literal(''), z.null()])
  .optional()
  .transform((value): string | null | undefined => {
    if (value === undefined) return undefined;
    if (value === null || value === '') return null;
    const trimmed = sanitizePlainText(value.trim(), 64);
    return trimmed || null;
  });

export const inventoryLevelsPatchSchema = z
  .object({
    productId: productIdSchema,
    name: itemNamePatchSchema.optional(),
    barcode: barcodePatchSchema,
    action: z
      .enum([
        'rescue',
        'waste',
        'markdown',
        'generateInStoreBarcode',
        'setLotExpiration',
      ])
      .optional(),
    parCases: numericInput(z.number().finite().min(0).max(100_000)).optional(),
    minOnHandUnits: z.union([z.null(), numericInput(z.number().finite().min(0).max(100_000))]).optional(),
    supplier: optionalSafeText(200),
    packSize: yieldFactorSchema('Pack size').optional(),
    splitFactor: yieldFactorSchema('Split factor').optional(),
    yieldMultiplier: yieldFactorSchema('Multiplier').optional(),
    packMeasureUnit: pricingUnitSchema.optional(),
    yieldMeasureUnit: pricingUnitSchema.optional(),
    countWeightFactor: z.number().finite().positive().max(1_000_000).nullable().optional(),
    confirmUnitCostChange: z.boolean().optional(),
    retailUnit: optionalSafeText(32),
    retailPrice: z.number().finite().min(0).max(1_000_000).optional(),
    caseRetailPrice: z.union([z.number().finite().min(0).max(1_000_000), z.null()]).optional(),
    caseCost: z.number().finite().min(0).max(1_000_000).optional(),
    yieldPct: z.number().finite().min(1).max(100).optional(),
    casesOnHand: numericInput(
      z.number().finite().min(0, { message: "Count can't be negative." }).max(1_000_000)
    ).optional(),
    quantity: z.number().finite().positive().max(1_000_000).optional(),
    discountPct: z.number().finite().min(0).max(100).optional(),
    department: optionalSafeText(64),
    origin: z.union([safeText(120), z.null()]).optional(),
    pullSensitivityDays: z.number().int().min(0).max(30).nullable().optional(),
    rotationMode: rotationModeSchema.optional(),
    clearRotationOverride: z.literal(true).optional(),
    clearShelfLifeOverride: z.literal(true).optional(),
    shelfLifeDays: numericInput(z.number().int().min(1).max(365)).optional(),
    pluCode: z.union([z.string().max(8), z.literal(''), z.null()]).optional(),
    lotId: z.string().uuid().optional(),
    lotExpirationDate: z.union([z.string().datetime(), z.literal(''), z.null()]).optional(),
    clientMutationId: clientMutationIdSchema,
  })
  .strict()
  .superRefine((body, ctx) => {
    if (!body.packMeasureUnit || !body.yieldMeasureUnit) return;
    if (!isYieldMeasureUnit(body.packMeasureUnit) || !isYieldMeasureUnit(body.yieldMeasureUnit)) return;
    const message = crossTypeConversionMessage(body.packMeasureUnit, body.yieldMeasureUnit);
    if (!message) return;
    if (
      isCountWeightPair(body.packMeasureUnit, body.yieldMeasureUnit) &&
      typeof body.countWeightFactor === 'number' &&
      body.countWeightFactor > 0
    ) {
      return;
    }
    ctx.addIssue({ code: 'custom', message, path: ['yieldMeasureUnit'] });
  });

export const catalogImportBodySchema = z
  .object({
    csv: z.string().min(1),
    dryRun: z.boolean().optional(),
  })
  .strict();

export const posCatalogSyncBodySchema = z
  .object({
    dryRun: z.boolean().optional(),
  })
  .strict();

export const inventoryLevelsQuerySchema = z.object({
  auditProductId: productIdSchema.optional(),
  productId: productIdSchema.optional(),
  inStockOnly: z.enum(['0', '1']).optional(),
  includePosSales: z.enum(['0', '1']).optional(),
  salesDays: z.string().regex(/^\d{1,3}$/).optional(),
});
