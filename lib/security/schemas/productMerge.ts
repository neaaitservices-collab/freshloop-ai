import { z } from 'zod';
import { productIdSchema } from '@/lib/security/schemas/common';

export const mergeProductsBodySchema = z
  .object({
    sourceProductId: productIdSchema,
    targetProductId: productIdSchema,
  })
  .strict();