/** Standalone "New supplier" checkbox: only when no saved supplier is selected, or while the preset is already on (so it can be undone). */
export function showNewSupplierToggle(input: { supplierId: string; newSupplier: boolean }): boolean {
  return input.newSupplier || input.supplierId.trim() === '';
}

export interface AfterSupplierCreatedPlan {
  /** Turn the new-supplier line preset on now. */
  enablePreset: boolean;
}

/** Called ONLY after the supplier was created and selected. Never enables the preset twice (that would overwrite the undo baseline). */
export function planAfterSupplierCreated(input: { newSupplier: boolean }): AfterSupplierCreatedPlan {
  return { enablePreset: !input.newSupplier };
}

/** Helper line under the checkbox while the preset is on; null otherwise. */
export function newSupplierOnNote(input: { newSupplier: boolean }): string | null {
  return input.newSupplier
    ? 'New supplier is on. Lines that are not in the catalog are set up as new products. Untick New supplier to undo.'
    : null;
}