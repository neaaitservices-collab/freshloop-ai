/** Gemini v1beta OpenAPI-style response schema for invoice OCR JSON (matches the vision prompt). */

const invoiceOcrLineItemSchema = {
  type: 'OBJECT',
  properties: {
    name: {
      type: 'STRING',
      description: 'Product name only; quantity and unitCost are separate fields on this row.',
    },
    department: { type: 'STRING' },
    shipped: {
      type: 'NUMBER',
      description: 'Received or shipped unit count when printed separately from quantity.',
    },
    quantity: {
      type: 'NUMBER',
      description: 'How many units shipped (a whole count unless sold by weight or volume).',
    },
    unit: { type: 'STRING' },
    code: { type: 'STRING' },
    struckThrough: { type: 'BOOLEAN' },
    casePackSize: { type: 'NUMBER' },
    subUnit: { type: 'STRING' },
    unitCost: {
      type: 'NUMBER',
      description: 'Price of one unit in currency; not the line total.',
    },
    totalCost: {
      type: 'NUMBER',
      description: 'Printed line amount; should equal quantity times unitCost.',
    },
    caseRetailPrice: { type: 'NUMBER', nullable: true },
    extractionConfidence: { type: 'NUMBER' },
  },
} as const;

export const INVOICE_OCR_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  required: ['lineItems'],
  properties: {
    vendorName: { type: 'STRING' },
    invoiceNumber: { type: 'STRING' },
    pageNumber: { type: 'STRING' },
    invoiceDate: { type: 'STRING' },
    orderDate: { type: 'STRING' },
    subtotal: { type: 'NUMBER' },
    hst: { type: 'NUMBER' },
    pst: { type: 'NUMBER' },
    gst: { type: 'NUMBER' },
    notes: {
      type: 'STRING',
      description: 'Non-product handwritten or printed remark, copied as printed, at most 200 characters.',
    },
    lineItems: {
      type: 'ARRAY',
      description: 'Every product row on the page, printed or handwritten; payment marks are not rows.',
      items: invoiceOcrLineItemSchema,
    },
  },
} as const;

/** Fields merged into `generationConfig` for invoice OCR model reads. */
export const invoiceOcrStructuredGenerationExtras = {
  responseSchema: INVOICE_OCR_RESPONSE_SCHEMA,
  mediaResolution: 'MEDIA_RESOLUTION_MEDIUM',
} as const;