interface SquareMoney {
  amount?: number;
  currency?: string;
}

interface SquareLineMoneyFields {
  total_money?: SquareMoney;
  total_tax_money?: SquareMoney;
  total_discount_money?: SquareMoney;
}

function moneyCad(money?: SquareMoney): number {
  const amount = money?.amount ?? 0;
  return Number((amount / 100).toFixed(2));
}

/**
 * Square `total_money` on a line is already net of discounts; do not subtract `total_discount_money` again.
 * Pre-tax line revenue is total minus tax when tax is broken out separately.
 */
export function squareLineRevenueCad(line: SquareLineMoneyFields): number {
  const total = moneyCad(line.total_money);
  const tax = moneyCad(line.total_tax_money);
  return Math.max(0, Number((total - tax).toFixed(2)));
}

export function squareRefundExternalLineId(lineUid: string, refundId?: string | null): string {
  const refundKey = refundId?.trim() || 'order';
  return `refund:${refundKey}:${lineUid}`;
}