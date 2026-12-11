'use client';

import React, { Suspense } from 'react';
import dynamic from 'next/dynamic';
import type { ComponentProps } from 'react';

function ModalShellFallback() {
  return (
    <div
      className="pointer-events-none fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/40 backdrop-blur-[1px]"
      aria-hidden
    >
      <div className="h-12 w-12 animate-pulse rounded-2xl border border-slate-700 bg-slate-900/80" />
    </div>
  );
}

type InvoiceProps = ComponentProps<
  typeof import('@/components/features/invoices/InvoiceUploadModal').InvoiceUploadModal
>;
type ManualRecipeProps = ComponentProps<
  typeof import('@/components/features/recipes/ManualRecipeCreatorModal').ManualRecipeCreatorModal
>;
type RecipeProductionProps = ComponentProps<
  typeof import('@/components/features/recipes/RecipeProductionModal').RecipeProductionModal
>;
type DeliLabelProps = ComponentProps<
  typeof import('@/components/features/recipes/DeliLabelModal').DeliLabelModal
>;
type DeliLabelPickerProps = ComponentProps<
  typeof import('@/components/features/recipes/DeliLabelRecipePickerModal').DeliLabelRecipePickerModal
>;
type InvoiceScanSheetProps = ComponentProps<
  typeof import('@/components/features/receive/InvoicePageScanSheet').InvoicePageScanSheet
>;
type PoEmailPanelProps = ComponentProps<
  typeof import('@/components/features/orders/PoEmailPanel').PoEmailPanel
>;
type LabelSettingsModalProps = ComponentProps<
  typeof import('@/components/features/admin/LabelSettingsModal').LabelSettingsModal
>;
type PosConnectionModalProps = ComponentProps<
  typeof import('@/components/features/admin/PosConnectionModal').PosConnectionModal
>;

const InvoiceUploadModalDynamic = dynamic<InvoiceProps>(
  () =>
    import('@/components/features/invoices/InvoiceUploadModal').then(
      (m) => m.InvoiceUploadModal
    ),
  { ssr: false }
);

const ManualRecipeCreatorModalDynamic = dynamic<ManualRecipeProps>(
  () =>
    import('@/components/features/recipes/ManualRecipeCreatorModal').then(
      (m) => m.ManualRecipeCreatorModal
    ),
  { ssr: false }
);

const RecipeProductionModalDynamic = dynamic<RecipeProductionProps>(
  () =>
    import('@/components/features/recipes/RecipeProductionModal').then(
      (m) => m.RecipeProductionModal
    ),
  { ssr: false }
);

const DeliLabelModalDynamic = dynamic<DeliLabelProps>(
  () =>
    import('@/components/features/recipes/DeliLabelModal').then((m) => m.DeliLabelModal),
  { ssr: false }
);

const InvoicePageScanSheetDynamic = dynamic<InvoiceScanSheetProps>(
  () =>
    import('@/components/features/receive/InvoicePageScanSheet').then(
      (m) => m.InvoicePageScanSheet
    ),
  { ssr: false }
);

const PoEmailPanelDynamic = dynamic<PoEmailPanelProps>(
  () => import('@/components/features/orders/PoEmailPanel').then((m) => m.PoEmailPanel),
  { ssr: false }
);

const DeliLabelRecipePickerModalDynamic = dynamic<DeliLabelPickerProps>(
  () =>
    import('@/components/features/recipes/DeliLabelRecipePickerModal').then(
      (m) => m.DeliLabelRecipePickerModal
    ),
  { ssr: false }
);

const LabelSettingsModalDynamic = dynamic<LabelSettingsModalProps>(
  () =>
    import('@/components/features/admin/LabelSettingsModal').then((m) => m.LabelSettingsModal),
  { ssr: false }
);

const PosConnectionModalDynamic = dynamic<PosConnectionModalProps>(
  () =>
    import('@/components/features/admin/PosConnectionModal').then((m) => m.PosConnectionModal),
  { ssr: false }
);

function withModalSuspense<P extends object>(Component: React.ComponentType<P>) {
  return function LazyModalWithSuspense(props: P) {
    return (
      <Suspense fallback={<ModalShellFallback />}>
        <Component {...props} />
      </Suspense>
    );
  };
}

export const LazyInvoiceUploadModal = withModalSuspense(InvoiceUploadModalDynamic);
export const LazyInvoicePageScanSheet = withModalSuspense(InvoicePageScanSheetDynamic);
export const LazyPoEmailPanel = withModalSuspense(PoEmailPanelDynamic);
export const LazyManualRecipeCreatorModal = withModalSuspense(ManualRecipeCreatorModalDynamic);
export const LazyRecipeProductionModal = withModalSuspense(RecipeProductionModalDynamic);
export const LazyDeliLabelModal = withModalSuspense(DeliLabelModalDynamic);
export const LazyDeliLabelRecipePickerModal = withModalSuspense(DeliLabelRecipePickerModalDynamic);
export const LazyLabelSettingsModal = withModalSuspense(LabelSettingsModalDynamic);
export const LazyPosConnectionModal = withModalSuspense(PosConnectionModalDynamic);
