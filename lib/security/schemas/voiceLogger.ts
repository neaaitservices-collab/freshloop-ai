import { z } from 'zod';
import { numericInput } from '@/lib/security/numericInput';
import { productIdSchema } from '@/lib/security/schemas/common';

export const MAX_VOICE_CONFIRMED_ITEMS = 50;

export const confirmedVoiceItemSchema = z
  .object({
    product_id: productIdSchema,
    quantity: numericInput(z.number().finite().positive().max(1_000_000)),
    target_action: z.enum(['PULL_RESCUE', 'DISCARD']),
    condition: z.string().trim().max(120).optional(),
  })
  .strict();

export const confirmedVoiceItemsSchema = z
  .array(confirmedVoiceItemSchema)
  .min(1, 'At least one confirmed item is required.')
  .max(
    MAX_VOICE_CONFIRMED_ITEMS,
    `At most ${MAX_VOICE_CONFIRMED_ITEMS} confirmed items per request.`
  );

export const voiceLoggerBodySchema = z
  .object({
    audioBase64: z.string().optional(),
    mimeType: z.string().trim().max(128).optional(),
    spokenText: z.string().max(10_000).optional(),
    confirmCommit: z.boolean().optional(),
    confirmedItems: z
      .array(confirmedVoiceItemSchema)
      .max(
        MAX_VOICE_CONFIRMED_ITEMS,
        `At most ${MAX_VOICE_CONFIRMED_ITEMS} confirmed items per request.`
      )
      .optional(),
    /** Ignored for ledger auth (session user is canonical); accepted for client compatibility. */
    staffId: z.string().max(128).optional(),
    transcript: z.string().max(10_000).optional(),
    clientMutationId: z.string().trim().max(128).optional(),
  })
  .strict()
  .superRefine((body, ctx) => {
    if (body.confirmCommit === true && (!body.confirmedItems || body.confirmedItems.length === 0)) {
      ctx.addIssue({
        code: 'custom',
        path: ['confirmedItems'],
        message: 'Each confirmed item needs a product_id and a positive quantity.',
      });
    }
  });

export type VoiceLoggerBodyInput = z.output<typeof voiceLoggerBodySchema>;
export type ConfirmedVoiceItemInput = z.output<typeof confirmedVoiceItemSchema>;
