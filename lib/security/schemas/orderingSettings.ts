import { z } from 'zod';
import { numericInput } from '@/lib/security/numericInput';

const nullableInt = (min: number, max: number) =>
  z.union([z.literal(null), numericInput(z.number().int().min(min).max(max))]).optional();

const nullableFloat = (min: number, max: number) =>
  z.union([z.literal(null), z.coerce.number().finite().min(min).max(max)]).optional();

export const orderingSettingsFieldsSchema = z
  .object({
    lookbackDays: nullableInt(1, 90),
    slowLookbackDays: nullableInt(1, 90),
    slowThreshold: nullableFloat(0, 100),
    deliveryDays: nullableInt(0, 30),
    nextOrderDays: nullableInt(0, 30),
    safetyDays: nullableInt(0, 30),
    capPerishables: z.union([z.literal(null), z.boolean()]).optional(),
  })
  .strict();

export const orderingSettingsPatchSchema = orderingSettingsFieldsSchema
  .extend({
    scope: z.enum(['defaults', 'store']),
    targetStoreId: z.string().trim().min(1).max(128).optional(),
    reset: z.boolean().optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.scope === 'store' && !value.reset && !value.targetStoreId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'targetStoreId is required for store scope.',
        path: ['targetStoreId'],
      });
    }
    if (
      value.lookbackDays != null &&
      value.slowLookbackDays != null &&
      value.lookbackDays > value.slowLookbackDays
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'slowLookbackDays must be at least lookbackDays.',
        path: ['slowLookbackDays'],
      });
    }
  });

export type OrderingSettingsPatchInput = z.infer<typeof orderingSettingsPatchSchema>;