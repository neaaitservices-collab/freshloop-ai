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