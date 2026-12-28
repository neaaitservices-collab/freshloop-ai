'use client';

import { Button } from '@/components/ui/Button';
import {
  addOcrSupplierLabel,
  matchSupplierByName,
  type SupplierNameCandidate,
} from '@/lib/domains/suppliers/supplierInvoiceMatch';

/** Shown only when the printed vendor matches no saved supplier. Creation is the click. */
export function OcrSupplierCreateButton({
  vendorName,
  suppliers,
  creating,
  disabled,
  onCreate,
}: {
  vendorName: string;
  suppliers: readonly SupplierNameCandidate[];
  creating: boolean;
  disabled?: boolean;
  onCreate: () => void;
}) {
  if (matchSupplierByName(vendorName, suppliers).status !== 'none') return null;
  const label = addOcrSupplierLabel(vendorName);
  if (!label) return null;
  return (
    <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-2">
      <p className="mb-2 flex items-center gap-2 text-xs font-semibold text-amber-100">
        <span aria-hidden>⚠</span>
        New supplier from invoice: &quot;{vendorName.trim()}&quot;
      </p>
      <Button
        type="button"
        variant="secondary"
        className="min-h-11 w-full border-amber-500/40 bg-amber-500/15 text-amber-50"
        disabled={disabled || creating}
        onClick={onCreate}
      >
        {creating ? 'Adding supplier…' : label}
      </Button>
    </div>
  );
}
