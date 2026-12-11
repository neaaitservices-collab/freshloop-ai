export function posConnectorLedgerKey(input: {
  provider: string;
  connectionId: string;
  externalOrderId: string;
  externalLineId: string;
  isRefund: boolean;
}): string {
  const kind = input.isRefund ? 'refund' : 'sale';
  return [
    'sale:pos',
    input.provider.toLowerCase(),
    input.connectionId,
    input.externalOrderId,
    input.externalLineId,
    kind,
  ].join(':');
}