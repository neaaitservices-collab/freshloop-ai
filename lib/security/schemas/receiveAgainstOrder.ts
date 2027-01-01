import { z } from 'zod';

const invoiceLineSchema = z
  .object({
    productId: z.string().trim().max(128).nullable(),
    itemName: z.string().trim().min(1).max(256),
    invoicedCases: z.number().finite().min(0).max(1_000_000),
    caseCost: z.number().finite().min(0).max(1_000_000),
  })
  .strict();

export const linkedInvoiceSchema = z
  .object({
    vendorInvoiceId: z.string().trim().min(1).max(128).optional(),
    ocrDraftId: z.string().trim().min(1).max(128).optional(),
    invoiceNumber: z.string().trim().max(128).optional(),
    invoiceDate: z.string().trim().max(32).optional(),
    invoiceLines: z.array(invoiceLineSchema).max(200).optional(),
  })
  .strict();

export const receiveAgainstOrderQuerySchema = z.object({
  supplierId: z.string().trim().min(1).max(128),
});

export const receiveAgainstOrderConfirmSchema = z
  .object({
    action: z.literal('confirm'),
    purchaseOrderId: z.string().trim().min(1).max(128),
    receivedLines: z
      .array(
        z
          .object({
            productId: z.string().trim().min(1).max(128),
            receivedCases: z.number().finite().min(0).max(1_000_000),
          })
          .strict()
      )
      .max(200),
    linkedInvoice: linkedInvoiceSchema.optional(),
    closeWithoutInvoice: z.boolean().optional(),
    manualReviewOverride: z.boolean().optional(),
  })
  .strict();

export const receiveAgainstOrderLinkSchema = z
  .object({
    action: z.literal('link_invoice'),
    purchaseOrderId: z.string().trim().min(1).max(128),
    linkedInvoice: linkedInvoiceSchema,
    manualReviewOverride: z.boolean().optional(),
  })
  .strict();

export const receiveAgainstOrderCreditSchema = z
  .object({
    action: z.literal('request_credit'),
    purchaseOrderId: z.string().trim().min(1).max(128),
    manualReviewOverride: z.boolean().optional(),
  })
  .strict();

export const receiveAgainstOrderBodySchema = z.discriminatedUnion('action', [
  receiveAgainstOrderConfirmSchema,
  receiveAgainstOrderLinkSchema,
  receiveAgainstOrderCreditSchema,
]);

export type ReceiveAgainstOrderBody = z.output<typeof receiveAgainstOrderBodySchema>;
