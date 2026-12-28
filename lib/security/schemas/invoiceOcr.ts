import { z } from 'zod';
import { departmentCodeSchema } from '@/lib/security/schemas/departmentCode';
import { INVOICE_PDF_MAX_PAGES } from '@/lib/domains/ai/invoiceScan';
import { INVOICE_OCR_MAX_BASE64_CHARS_PER_PAGE } from '@/lib/security/invoiceOcrBudget';
import { numericInput } from '@/lib/security/numericInput';

/** A blank product id is omitted. It is never stored as an empty match. */
function blankToUndefined(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

export const invoiceOcrResolutionsSchema = z
  .object({
    vendorName: z.string().trim().min(1).max(256).optional(),
    invoiceNumber: z.string().trim().min(1).max(128).optional(),
    invoiceDate: z.string().trim().min(1).max(32).optional(),
    lines: z
      .array(
        z
          .object({
            index: z.number().int().nonnegative().max(500),
            line_name: z.string().trim().min(1).max(256).optional(),
            quantity: z.number().finite().positive().max(1_000_000).optional(),
            department: departmentCodeSchema.optional(),
            unit_cost: z.number().finite().nonnegative().max(1_000_000).optional(),
            case_pack_size: z.number().finite().positive().max(1_000_000).optional(),
            product_id: z.preprocess(blankToUndefined, z.string().min(1).max(128).optional()),
            remember: z.boolean().optional(),
            unlink: z.boolean().optional(),
            create_new: z.boolean().optional(),
            retail_price: z.number().finite().nonnegative().max(1_000_000).optional(),
            pack_unit: z.string().trim().min(1).max(16).optional(),
            shelf_life_days: z.number().int().min(1).max(365).optional(),
            /** Manager-only. A clerk who sends this is rejected with 409, not a schema error. */
            not_stocked: z.boolean().optional(),
            not_stocked_reason: z.string().trim().max(500).optional(),
            not_received: z.boolean().optional(),
          })
          .strict()
      )
      .max(500)
      .optional(),
  })
  .strict();

export const invoiceOcrResolveBodySchema = z
  .object({
    resolveDraft: z.literal(true),
    draftId: z.string().trim().min(1).max(128),
    manualReviewOverride: z.boolean().optional(),
    resolutions: invoiceOcrResolutionsSchema,
  })
  .strict();

export const invoiceOcrCommitBodySchema = z
  .object({
    confirmCommit: z.literal(true),
    /** Server scan id. Quantities and costs come from that draft, not this body. */
    draftId: z.string().trim().min(1).max(128),
    supplierId: z
      .string()
      .trim()
      .min(1, 'Select a saved supplier before this invoice can be received.'),
    manualReviewOverride: z.boolean().optional(),
    /** Required when manualReviewOverride is true. Stored on the receipt. */
    priceOverrideAuditNote: z.string().trim().min(3).max(500).optional(),
    /** Fills stored gaps. A clerk cannot clear an assumed department with this. */
    resolutions: invoiceOcrResolutionsSchema.optional(),
  })
  .strict()
  .superRefine((body, ctx) => {
    if (body.manualReviewOverride === true && !body.priceOverrideAuditNote) {
      ctx.addIssue({
        code: 'custom',
        path: ['priceOverrideAuditNote'],
        message: 'A price override requires an audit note.',
      });
    }
  });

export type InvoiceOcrCommitBody = z.infer<typeof invoiceOcrCommitBodySchema>;

const invoicePageImageSchema = z
  .object({
    index: numericInput(z.number().int().min(1).max(INVOICE_PDF_MAX_PAGES)),
    imageBase64: z.string().trim().min(1).max(INVOICE_OCR_MAX_BASE64_CHARS_PER_PAGE),
    mimeType: z.string().trim().min(1).max(128).optional(),
  })
  .strict();

export const invoicePageScanBodySchema = z
  .object({
    clientScanId: z.string().uuid(),
    pageCount: numericInput(z.number().int().min(1).max(INVOICE_PDF_MAX_PAGES)),
    pages: z.array(invoicePageImageSchema).min(1).max(INVOICE_PDF_MAX_PAGES),
    supplierId: z.string().trim().min(1).max(128).optional(),
  })
  .strict()
  .superRefine((body, ctx) => {
    const seen = new Set<number>();
    for (const page of body.pages) {
      if (page.index > body.pageCount) {
        ctx.addIssue({ code: 'custom', message: 'Page index is outside this invoice.', path: ['pages'] });
      }
      if (seen.has(page.index)) {
        ctx.addIssue({ code: 'custom', message: 'Each page index can be sent once.', path: ['pages'] });
      }
      seen.add(page.index);
    }
  });

export const invoicePageRetryBodySchema = z
  .object({
    retryPage: z.literal(true),
    draftId: z.string().trim().min(1).max(128),
    page: invoicePageImageSchema,
  })
  .strict();

export const invoicePageUndoBodySchema = z
  .object({
    undoDedupe: z.literal(true),
    draftId: z.string().trim().min(1).max(128),
  })
  .strict();

export type InvoicePageScanBody = z.infer<typeof invoicePageScanBodySchema>;
export type InvoicePageRetryBody = z.infer<typeof invoicePageRetryBodySchema>;
