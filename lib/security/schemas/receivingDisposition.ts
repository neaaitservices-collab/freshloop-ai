import { z } from 'zod';
import { numericInput } from '@/lib/security/numericInput';

export const receivingDispositionBodySchema = z
  .object({
    externalLogId: z.string().trim().min(1, 'externalLogId is required.').max(256),
    itemName: z.string().trim().min(1, 'itemName is required.').max(256),
    casesReceived: numericInput(
      z
        .number({ message: 'casesReceived must be a number.' })
        .finite('casesReceived must be a number.')
        .min(0, 'casesReceived cannot be negative.')
        .max(1_000_000, 'casesReceived is too large.')
    ),
    caseCost: numericInput(
      z
        .number({ message: 'caseCost must be a number.' })
        .finite('caseCost must be a number.')
        .min(0, 'caseCost cannot be negative.')
        .max(1_000_000, 'caseCost is too large.')
    ),
    reason: z.enum(['NOT_RECEIVED', 'REMOVED'], {
      message: 'reason must be NOT_RECEIVED or REMOVED.',
    }),
    note: z.union([z.string().trim().max(1000), z.null()]).optional(),
  })
  .strict();

export const receivingDispositionIdSchema = z
  .string()
  .trim()
  .min(1, 'Credit id is required.')
  .max(128);

export type ReceivingDispositionBody = z.output<typeof receivingDispositionBodySchema>;

export const receivingDispositionResolveBodySchema = z
  .object({
    creditReason: z.enum(['QUALITY', 'DAMAGE', 'INCORRECT_ITEM', 'CREDIT']).optional(),
  })
  .strict();
