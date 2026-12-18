import { Department } from '@prisma/client';
import { z } from 'zod';

export const posItemMatchBodySchema = z.object({
  matchId: z.string().min(1),
  productId: z.string().min(1),
  posBarcode: z.string().max(64).nullable().optional(),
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
    fallbackDepartment: z.nativeEnum(Department).optional(),
    dryRun: z.boolean().optional(),
  })
  .strict();