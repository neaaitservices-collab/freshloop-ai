export type VendorCreditReason = 'QUALITY' | 'DAMAGE' | 'INCORRECT_ITEM' | 'CREDIT';

export const VENDOR_CREDIT_REASON_OPTIONS: ReadonlyArray<{ value: VendorCreditReason; label: string }> = [
  { value: 'QUALITY', label: 'Quality' },
  { value: 'DAMAGE', label: 'Damage' },
  { value: 'INCORRECT_ITEM', label: 'Incorrect item' },
  { value: 'CREDIT', label: 'Credit' },
];

export function isVendorCreditReason(value: string): value is VendorCreditReason {
  return VENDOR_CREDIT_REASON_OPTIONS.some((option) => option.value === value);
}