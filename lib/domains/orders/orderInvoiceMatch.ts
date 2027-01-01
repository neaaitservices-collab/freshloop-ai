import { computeOrderReceiveStatus } from '@/lib/domains/orders/receiveAgainstOrderMath';

export type OrderInvoiceMatchRow = {
  productId: string;
  itemName: string;
  orderedCases: number;
  invoicedCases: number;
  receivedCases: number;
  effectiveCaseCost: number;
  hasMismatch: boolean;
  billedNotReceivedCases: number;
};

export type BilledNotReceivedItem = {
  productId: string;
  itemName: string;
  billedNotReceivedCases: number;
  invoicedCaseCost: number;
};

export type OrderInvoiceMatch = {
  rows: OrderInvoiceMatchRow[];
  billedNotReceived: BilledNotReceivedItem[];
  orderStatus: 'RECEIVED' | 'PARTIALLY_RECEIVED';
  shortfallItemCount: number;
};

function finiteOrZero(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

/** Match FreshLoop invoice lines to order lines by productId and flag billed-but-not-received cases. */
export function buildOrderInvoiceMatch(input: {
  orderLines: {
    productId: string;
    itemName: string;
    orderedCases: number;
    receivedCases: number;
    fallbackCaseCost: number;
  }[];
  invoiceLines: {
    productId: string | null;
    itemName: string;
    invoicedCases: number;
    caseCost: number;
  }[];
}): OrderInvoiceMatch {
  const invoicedByProduct = new Map<
    string,
    { itemName: string; invoicedCases: number; caseCost: number }
  >();
  const unmatched: {
    productId: string;
    itemName: string;
    invoicedCases: number;
    caseCost: number;
  }[] = [];

  for (const line of input.invoiceLines) {
    const productId = line.productId?.trim() ?? '';
    const invoicedCases = finiteOrZero(line.invoicedCases);
    const caseCost = finiteOrZero(line.caseCost);
    if (!productId) {
      unmatched.push({
        productId: '',
        itemName: line.itemName,
        invoicedCases,
        caseCost,
      });
      continue;
    }
    const existing = invoicedByProduct.get(productId);
    if (existing) {
      existing.invoicedCases += invoicedCases;
      if (caseCost > 0) existing.caseCost = caseCost;
      if (!existing.itemName && line.itemName) existing.itemName = line.itemName;
    } else {
      invoicedByProduct.set(productId, {
        itemName: line.itemName,
        invoicedCases,
        caseCost,
      });
    }
  }

  const rows: OrderInvoiceMatchRow[] = [];
  const seen = new Set<string>();

  for (const orderLine of input.orderLines) {
    const productId = orderLine.productId.trim();
    seen.add(productId);
    const invoice = invoicedByProduct.get(productId);
    const orderedCases = finiteOrZero(orderLine.orderedCases);
    const receivedCases = finiteOrZero(orderLine.receivedCases);
    const invoicedCases = invoice ? invoice.invoicedCases : 0;
    const fallbackCaseCost = finiteOrZero(orderLine.fallbackCaseCost);
    const invoiceCost = invoice && invoice.caseCost > 0 ? invoice.caseCost : 0;
    const effectiveCaseCost = invoiceCost > 0 ? invoiceCost : fallbackCaseCost;
    const billedNotReceivedCases = Math.max(0, invoicedCases - receivedCases);
    const hasMismatch =
      orderedCases !== invoicedCases || invoicedCases !== receivedCases || orderedCases !== receivedCases;
    rows.push({
      productId,
      itemName: orderLine.itemName,
      orderedCases,
      invoicedCases,
      receivedCases,
      effectiveCaseCost,
      hasMismatch,
      billedNotReceivedCases,
    });
  }

  for (const [productId, invoice] of invoicedByProduct) {
    if (seen.has(productId)) continue;
    const billedNotReceivedCases = Math.max(0, invoice.invoicedCases);
    rows.push({
      productId,
      itemName: invoice.itemName,
      orderedCases: 0,
      invoicedCases: invoice.invoicedCases,
      receivedCases: 0,
      effectiveCaseCost: invoice.caseCost,
      hasMismatch: invoice.invoicedCases !== 0,
      billedNotReceivedCases,
    });
  }

  for (const line of unmatched) {
    rows.push({
      productId: line.productId,
      itemName: line.itemName,
      orderedCases: 0,
      invoicedCases: line.invoicedCases,
      receivedCases: 0,
      effectiveCaseCost: line.caseCost,
      hasMismatch: line.invoicedCases !== 0,
      billedNotReceivedCases: Math.max(0, line.invoicedCases),
    });
  }

  const billedNotReceived: BilledNotReceivedItem[] = rows
    .filter((row) => row.billedNotReceivedCases > 0)
    .map((row) => ({
      productId: row.productId,
      itemName: row.itemName,
      billedNotReceivedCases: row.billedNotReceivedCases,
      invoicedCaseCost: row.effectiveCaseCost,
    }));

  const orderStatus = computeOrderReceiveStatus(
    input.orderLines.map((line) => ({
      ordered: finiteOrZero(line.orderedCases),
      received: finiteOrZero(line.receivedCases),
    }))
  );

  return {
    rows,
    billedNotReceived,
    orderStatus: orderStatus.status,
    shortfallItemCount: orderStatus.shortfallItemCount,
  };
}
