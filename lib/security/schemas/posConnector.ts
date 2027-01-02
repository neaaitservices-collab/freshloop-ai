import { z } from 'zod';
import { departmentCodeSchema } from '@/lib/security/schemas/departmentCode';

export const posItemMatchBodySchema = z
  .object({
    matchId: z.string().min(1),
    productId: z.string().min(1).optional(),
    bundleId: z.string().min(1).optional(),
    posBarcode: z.string().max(64).nullable().optional(),
  })
  .refine((body) => Boolean(body.productId) !== Boolean(body.bundleId), {
    message: 'Send exactly one of productId or bundleId.',
  });

export const posCreateCatalogBodySchema = z.object({
  matchId: z.string().min(1),
});

export const posSalesSyncFromBodySchema = z.object({
  salesSyncFrom: z.string().datetime(),
});

export const posCatalogBulkCreateBodySchema = z
  .object({
    mode: z.enum(['import_all', 'create_unmatched']),
    fallbackDepartment: departmentCodeSchema.optional(),
    dryRun: z.boolean().optional(),
  })
  .strict();