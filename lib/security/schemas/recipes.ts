import { z } from 'zod';
import { numericInput } from '@/lib/security/numericInput';
import { optionalSafeText, productIdSchema, safeText } from '@/lib/security/schemas/common';

const recipeIngredientSchema = z
  .object({
    productId: productIdSchema,
    quantity: z.number().finite().positive().max(1_000_000),
    unit: optionalSafeText(32),
    yieldPctOverride: z.number().finite().min(1).max(100).nullable().optional(),
  })
  .strict();

const recipeCoreSchema = z.object({
  name: safeText(200),
  department: optionalSafeText(64),
  outputProductId: productIdSchema.optional(),
  category: optionalSafeText(100),
  yieldPortions: z.number().finite().positive().max(100_000),
  packSize: numericInput(z.number().finite().positive().max(100_000)).optional(),
  splitFactor: numericInput(z.number().finite().positive().max(100_000)).optional(),
  portionSize: optionalSafeText(64),
  targetRetailPrice: numericInput(z.number().finite().min(0).max(1_000_000)).optional(),
  targetMarginPct: numericInput(z.number().finite().min(1).max(95)).optional(),
  instructions: optionalSafeText(8000),
  outputUnit: optionalSafeText(32),
  laborHours: numericInput(z.number().finite().min(0).max(10_000)).optional(),
  laborRate: numericInput(z.number().finite().min(0).max(10_000)).optional(),
  packagingCostPerUnit: numericInput(z.number().finite().min(0).max(1_000_000)).optional(),
  ingredients: z.array(recipeIngredientSchema).min(1).max(100),
});

export const recipeCreateBodySchema = recipeCoreSchema.strict();

export const recipeUpdateBodySchema = recipeCoreSchema.strict();

export const recipeIdParamSchema = z.string().trim().min(1).max(128);
