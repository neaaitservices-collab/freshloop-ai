/** The standalone New supplier checkbox is gone. The compact add-supplier banner replaces it. */
export function showNewSupplierToggle(_input: { supplierId: string; newSupplier: boolean }): boolean {
  return false;
}

/** Compact amber banner: unrecognized OCR vendor and no saved supplier selected. */
export function showNewSupplierBanner(input: { supplierId: string; vendorName?: string | null }): boolean {
  return input.supplierId.trim() === '' && Boolean(input.vendorName?.trim());
}

export interface AfterSupplierCreatedPlan {
  /** Turn the new-supplier line preset on now. */
  enablePreset: boolean;
}

/** Called ONLY after the supplier was created and selected. Always enable the unmatched-line preset. */
export function planAfterSupplierCreated(_input: { newSupplier: boolean }): AfterSupplierCreatedPlan {
  return { enablePreset: true };
}

/** Quiet confirmation after the printed vendor was added. */
export function newSupplierOnNote(input: { newSupplier: boolean; vendorName?: string | null }): string | null {
  if (!input.newSupplier) return null;
  const name = input.vendorName?.trim();
  return name ? `Added ${name}` : 'Added supplier';
}

export function addedSupplierPill(vendorName: string | null | undefined): string | null {
  const name = vendorName?.trim();
  return name ? `✓ Added ${name}` : null;
}