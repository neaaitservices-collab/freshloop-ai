/** Gemini v1beta OpenAPI-style response schema for invoice OCR JSON (matches the vision prompt). */

const invoiceOcrLineItemSchema = {
  type: 'OBJECT',
  properties: {
    name: { type: 'STRING' },
    department: { type: 'STRING' },
    shipped: { type: 'NUMBER' },
    quantity: { type: 'NUMBER' },
    unit: { type: 'STRING' },
    code: { type: 'STRING' },
    struckThrough: { type: 'BOOLEAN' },
    casePackSize: { type: 'NUMBER' },
    subUnit: { type: 'STRING' },
    unitCost: { type: 'NUMBER' },
    totalCost: { type: 'NUMBER' },
    caseRetailPrice: { type: 'NUMBER', nullable: true },
    extractionConfidence: { type: 'NUMBER' },
  },
} as const;

export const INVOICE_OCR_RESPONSE_SCHEMA = {
  type: 'OBJECT',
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
    lineItems: {
      type: 'ARRAY',
      items: invoiceOcrLineItemSchema,
    },
  },
} as const;

/** Fields merged into `generationConfig` for invoice OCR model reads. */
export const invoiceOcrStructuredGenerationExtras = {
  responseSchema: INVOICE_OCR_RESPONSE_SCHEMA,
  mediaResolution: 'MEDIA_RESOLUTION_MEDIUM',
} as const;