/** Deterministic OCR money, quantity, and line caps (M1). */
export const INVOICE_OCR_BOUNDS = {
  maxQuantity: 10_000,
  maxCasePackSize: 5_000,
  maxUnitCost: 10_000,
  maxLineTotal: 50_000,
  maxInvoiceTotal: 250_000,
  maxMoney: 250_000,
  noHistoryReviewLineTotal: 1_500,
  noHistoryReviewUnitCost: 750,
} as const;

/** Below {@link INVOICE_OCR_CONFIDENCE_THRESHOLD} so tier-2 flags force manual review. */
export const INVOICE_OCR_SAFETY_REVIEW_CONFIDENCE = 0.84;

export type InvoiceLineSafetyFlag =
  | 'quantity_over_limit'
  | 'unit_cost_over_limit'
  | 'pack_size_over_limit'
  | 'line_total_over_limit'
  | 'invoice_total_over_limit'
  | 'high_value_no_cost_history';

export interface InvoiceLineSafetyInput {
  quantity: number;
  unitCost: number;
  totalCost: number;
  casePackSize: number;
  hasCostHistory: boolean;
  invoiceExtendedTotal: number;
}

export interface InvoiceLineSafety {
  flags: InvoiceLineSafetyFlag[];
  notes: string[];
  requiresApproval: boolean;
  confidenceCeiling: number | null;
}

function finiteNonNegative(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

export function sumInvoiceExtendedTotal(
  lines: ReadonlyArray<{ quantity: number; unitCost: number }>
): number {
  let sum = 0;
  for (const line of lines) {
    const q = finiteNonNegative(line.quantity);
    const c = finiteNonNegative(line.unitCost);
    if (q > 0 && c > 0) sum += q * c;
  }
  return Number(sum.toFixed(2));
}

export function assessInvoiceLineSafety(input: InvoiceLineSafetyInput): InvoiceLineSafety {
  const quantity = finiteNonNegative(input.quantity);
  const unitCost = finiteNonNegative(input.unitCost);
  const totalCost = finiteNonNegative(input.totalCost);
  const casePackSize = finiteNonNegative(input.casePackSize);
  const extended = Number((quantity * unitCost).toFixed(2));
  const invoiceExtendedTotal = finiteNonNegative(input.invoiceExtendedTotal);

  const flags: InvoiceLineSafetyFlag[] = [];
  const notes: string[] = [];
  let requiresApproval = false;
  let confidenceCeiling: number | null = null;

  const pushTier2 = (flag: InvoiceLineSafetyFlag, note: string) => {
    flags.push(flag);
    notes.push(note);
    confidenceCeiling = INVOICE_OCR_SAFETY_REVIEW_CONFIDENCE;
  };

  if (quantity > INVOICE_OCR_BOUNDS.maxQuantity) {
    pushTier2(
      'quantity_over_limit',
      `Safety check: quantity ${quantity} is over the ${INVOICE_OCR_BOUNDS.maxQuantity} limit. Retake the page.`
    );
  }
  if (unitCost > INVOICE_OCR_BOUNDS.maxUnitCost) {
    pushTier2(
      'unit_cost_over_limit',
      `Safety check: unit cost $${unitCost.toFixed(2)} is over the $${INVOICE_OCR_BOUNDS.maxUnitCost} limit. Retake the page.`
    );
  }
  if (casePackSize > INVOICE_OCR_BOUNDS.maxCasePackSize) {
    pushTier2(
      'pack_size_over_limit',
      `Safety check: case pack ${casePackSize} is over the ${INVOICE_OCR_BOUNDS.maxCasePackSize} limit. Retake the page.`
    );
  }
  if (extended > INVOICE_OCR_BOUNDS.maxLineTotal || totalCost > INVOICE_OCR_BOUNDS.maxLineTotal) {
    const lineVal = Math.max(extended, totalCost);
    pushTier2(
      'line_total_over_limit',
      `Safety check: line total $${lineVal.toFixed(2)} is over the $${INVOICE_OCR_BOUNDS.maxLineTotal} limit. Retake the page.`
    );
  }
  if (invoiceExtendedTotal > INVOICE_OCR_BOUNDS.maxInvoiceTotal) {
    pushTier2(
      'invoice_total_over_limit',
      `Safety check: invoice total $${invoiceExtendedTotal.toFixed(2)} is over the $${INVOICE_OCR_BOUNDS.maxInvoiceTotal} limit. Retake the page.`
    );
  }

  if (
    !input.hasCostHistory &&
    (extended >= INVOICE_OCR_BOUNDS.noHistoryReviewLineTotal ||
      unitCost >= INVOICE_OCR_BOUNDS.noHistoryReviewUnitCost)
  ) {
    flags.push('high_value_no_cost_history');
    requiresApproval = true;
    notes.push(
      `Safety check: line value $${Math.max(extended, totalCost).toFixed(2)} with no cost history needs manager approval.`
    );
  }

  return { flags, notes, requiresApproval, confidenceCeiling };
}

export function gateLineWithSafety(input: {
  lineConfidence: number;
  requiresApproval: boolean;
  guardrailReason: string | null;
  assessment: InvoiceLineSafety;
}): {
  lineConfidence: number;
  requiresApproval: boolean;
  guardrailReason: string | null;
  flagged: boolean;
} {
  const assessment = input.assessment;
  let lineConfidence = input.lineConfidence;
  if (assessment.confidenceCeiling !== null) {
    lineConfidence = Math.min(lineConfidence, assessment.confidenceCeiling);
  }
  const requiresApproval = input.requiresApproval || assessment.requiresApproval;
  const noteText = assessment.notes.join(' ');
  const guardrailReason =
    [input.guardrailReason, noteText].filter((part) => part && part.trim()).join(' ').trim() || null;
  return {
    lineConfidence,
    requiresApproval,
    guardrailReason: guardrailReason || null,
    flagged: assessment.flags.length > 0,
  };
}