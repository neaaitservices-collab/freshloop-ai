import { z } from 'zod';

export const posItemMatchBodySchema = z.object({
  matchId: z.string().min(1),
  productId: z.string().min(1),
});