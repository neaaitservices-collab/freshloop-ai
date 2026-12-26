'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { InvoiceOcrResult } from '@/lib/types';
import { useRole } from '@/components/auth/RoleProvider';
import { isManager } from '@/lib/utils/roles';
import { hasAnyRole } from '@/lib/auth/effectiveRoles';
import { DepartmentBadge } from '@/components/ui/DepartmentBadge';
import {
  invoiceOcrUploadBody,
  limitInvoiceOcrUpload,
  OCR_PAGES_NOT_READY_ERROR,
  OCR_UPLOAD_TOO_LARGE_ERROR,
  prepareImageFileForOcr,
  reprepareEveryOcrPage,
  type PreparedOcrFile,
} from '@/lib/utils/prepareImageForOcr';
import { AlertTriangle, ArrowRight, Camera, CheckCircle2, FileText, ImagePlus, Loader2, Sparkles, Upload, X } from 'lucide-react';
import { ModalBody, ModalFooter, ModalHeader, ModalShell, ScrollTable } from '@/components/ui/layout';
import type { SupplierRecord } from '@/lib/domains/suppliers/suppliers';
import {
  ADD_OCR_SUPPLIER_VALUE,
  addOcrSupplierLabel,
  matchSupplierByName,
  supplierInvoiceSavePlan,
} from '@/lib/domains/suppliers/supplierInvoiceMatch';

interface InvoiceUploadModalProps {
  isOpen: boolean;
  onClose: () => void;
  onInvoiceImported: (result: InvoiceOcrResult) => void;
  suppliers?: SupplierRecord[];
  selectedSupplierId?: string;
  onSupplierChange?: (supplierId: string) => void;
  /** Fired when save creates the printed supplier, before the invoice is linked. */
  onSupplierCreated?: (supplier: SupplierRecord) => void;
}

export const InvoiceUploadModal: React.FC<InvoiceUploadModalProps> = ({
  isOpen,
  onClose,
  onInvoiceImported,
  suppliers = [],
  onSupplierChange,
  onSupplierCreated,
}) => {
  const [loading, setLoading] = useState(false);
  const [loadingPhase, setLoadingPhase] = useState<'prepare' | 'ocr' | null>(null);
  const scanGeneration = useRef(0);
  const preparedUpload = useRef<PreparedOcrFile | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [rawPreviewUrl, setRawPreviewUrl] = useState<string | null>(null);
  const [compressingImage, setCompressingImage] = useState(false);
  const [ocrResult, setOcrResult] = useState<InvoiceOcrResult | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [managerApprovedCosts, setManagerApprovedCosts] = useState(false);
  /** Null follows the automatic match. A string is the clerk's own pick, including add-new. */
  const [supplierChoice, setSupplierChoice] = useState<string | null>(null);
  const [creatingSupplier, setCreatingSupplier] = useState(false);
  const { activeUser } = useRole();
  const managerCanApprove = Boolean(
    activeUser && (isManager(activeUser.role) || hasAnyRole(activeUser, ['ADMIN', 'STORE_MANAGER']))
  );

  useEffect(() => {
    return () => {
      if (rawPreviewUrl?.startsWith('blob:')) URL.revokeObjectURL(rawPreviewUrl);
    };
  }, [rawPreviewUrl]);

  const busyWithImage = compressingImage || loading;

  const runInvoiceScan = useCallback(async (useDemo: boolean) => {
    const generation = ++scanGeneration.current;
    const ready = preparedUpload.current;
    if (!useDemo && !ready) {
      setScanError('Take a photo of the invoice, or choose one from your photos.');
      return;
    }

    setLoading(true);
    setScanError(null);
    try {
      let pages = ready?.pages ?? [];
      if (!useDemo && ready) {
        if (!ready.fitsUpload) {
          setLoadingPhase('prepare');
          const reprepared = await reprepareEveryOcrPage(ready);
          if (generation !== scanGeneration.current) return;
          preparedUpload.current = reprepared;
          pages = reprepared.pages;
        }
        setLoadingPhase('prepare');
        pages = await limitInvoiceOcrUpload(pages);
        if (generation !== scanGeneration.current) return;
        const current = preparedUpload.current ?? ready;
        preparedUpload.current = {
          ...current,
          dataUrl: pages[0]?.dataUrl ?? current.dataUrl,
          mimeType: pages[0]?.mimeType || current.mimeType,
          previewUrl: pages[0]?.dataUrl ?? current.previewUrl,
          fitsUpload: true,
          pages,
        };
      }

      setLoadingPhase('ocr');
      const res = await fetch('/api/invoice-ocr', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(invoiceOcrUploadBody(pages, useDemo)),
      });

      if (generation !== scanGeneration.current) return;

      const json = await res.json();
      if (!res.ok || !json.success || !json.data?.lineItems?.length) {
        setScanError(
          (typeof json.error === 'string' && json.error) ||
            (typeof json.message === 'string' && json.message) ||
            'The invoice could not be read. Try a clearer photo.'
        );
        return;
      }
      const parsed = {
        ...(json.data as InvoiceOcrResult),
        requiresManagerApproval: Boolean(
          json.requires_manager_approval ?? json.data?.requiresManagerApproval
        ),
        flaggedItemsCount: Number(
          json.flagged_items_count ?? json.data?.flaggedItemsCount ?? 0
        ),
        guardrailThresholdPct: Number(
          json.guardrail_threshold_pct ?? json.data?.guardrailThresholdPct ?? 20
        ),
        needsManualReview: Boolean(json.needs_manual_review ?? json.data?.needsManualReview),
        lowConfidenceItemsCount: Number(
          json.low_confidence_items_count ?? json.data?.lowConfidenceItemsCount ?? 0
        ),
        ocrConfidenceThreshold: Number(
          json.ocr_confidence_threshold ?? json.data?.ocrConfidenceThreshold ?? 0.85
        ),
      };
      setOcrResult(parsed);
      setSupplierChoice(null);
      setManagerApprovedCosts(false);
    } catch (err) {
      if (generation !== scanGeneration.current) return;
      const message = err instanceof Error ? err.message : '';
      if (message === OCR_PAGES_NOT_READY_ERROR || message === OCR_UPLOAD_TOO_LARGE_ERROR) {
        setScanError(message);
        return;
      }
      console.error('Invoice OCR scan error:', err);
      setScanError('The scan did not reach the server. Check the connection and try again.');
    } finally {
      if (generation === scanGeneration.current) {
        setLoading(false);
        setLoadingPhase(null);
      }
    }
  }, []);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setScanError(null);
    setOcrResult(null);
    setManagerApprovedCosts(false);
    setPreviewUrl(null);
    preparedUpload.current = null;
    setCompressingImage(true);
    setLoading(true);
    setLoadingPhase('prepare');
    if (rawPreviewUrl?.startsWith('blob:')) URL.revokeObjectURL(rawPreviewUrl);
    const instant = URL.createObjectURL(file);
    setRawPreviewUrl(instant);
    void prepareImageFileForOcr(file)
      .then((prepared) => {
        preparedUpload.current = prepared;
        setCompressingImage(false);
        setPreviewUrl(prepared.previewUrl);
        void runInvoiceScan(false);
      })
      .catch((err: unknown) => {
        console.error('Invoice image prepare error:', err);
        setScanError(
          err instanceof Error ? err.message : 'Could not prepare the photo. Try another image.'
        );
        setCompressingImage(false);
        setLoading(false);
        setLoadingPhase(null);
      });
  };

  const handleResetScanner = () => {
    setOcrResult(null);
    setPreviewUrl(null);
    if (rawPreviewUrl?.startsWith('blob:')) URL.revokeObjectURL(rawPreviewUrl);
    setRawPreviewUrl(null);
    setCompressingImage(false);
    preparedUpload.current = null;
    setScanError(null);
    setSupplierChoice(null);
    setCreatingSupplier(false);
    for (const id of ['invoice-file-input', 'invoice-camera-input']) {
      const fileInput = document.getElementById(id) as HTMLInputElement | null;
      if (fileInput) fileInput.value = '';
    }
  };

  const handleScanInvoice = (useDemo: boolean = false) => {
    void runInvoiceScan(useDemo);
  };

  const flaggedInvoice = Boolean(ocrResult?.requiresManagerApproval);
  const needsManualReviewInvoice = Boolean(ocrResult?.needsManualReview);
  const ocrThresholdPct = Math.round((ocrResult?.ocrConfidenceThreshold ?? 0.85) * 100);
  const needsManagerGate =
    flaggedInvoice && (!managerCanApprove || !managerApprovedCosts);

  const offersSupplierPicker = Boolean(onSupplierChange);
  const supplierMatch = ocrResult ? matchSupplierByName(ocrResult.vendorName, suppliers) : null;
  const autoSupplierId = supplierMatch?.status === 'matched' ? supplierMatch.supplier.id : '';
  const supplierPick = supplierChoice ?? autoSupplierId;
  const addSupplierLabel =
    ocrResult && supplierMatch?.status === 'none' ? addOcrSupplierLabel(ocrResult.vendorName) : null;
  const savePlan = ocrResult
    ? supplierInvoiceSavePlan({
        ocrName: ocrResult.vendorName,
        selectedSupplierId: supplierPick,
      })
    : null;
  const supplierBlocked = offersSupplierPicker && savePlan?.action === 'blocked';

  const handleAddToReceiving = async () => {
    if (!ocrResult || needsManagerGate || ocrResult.source === 'sample' || supplierBlocked || !savePlan) {
      return;
    }
    let supplierId: string | undefined;
    if (offersSupplierPicker && savePlan.action === 'create') {
      setCreatingSupplier(true);
      setScanError(null);
      try {
        const res = await fetch('/api/receiving-suppliers', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: savePlan.name }),
        });
        const json = (await res.json()) as {
          success?: boolean;
          supplier?: SupplierRecord;
          error?: string;
        };
        if (!res.ok || !json.success || !json.supplier?.id) {
          setScanError(json.error || 'Could not add that supplier.');
          return;
        }
        supplierId = json.supplier.id;
        onSupplierCreated?.(json.supplier);
      } catch {
        setScanError('Could not add that supplier. Check the connection and try again.');
        return;
      } finally {
        setCreatingSupplier(false);
      }
    } else if (savePlan.action === 'link') {
      supplierId = savePlan.supplierId;
    }
    onInvoiceImported({
      ...ocrResult,
      supplierId,
      ...(managerApprovedCosts && managerCanApprove ? { manualReviewOverride: true } : {}),
    });
    onClose();
  };

  return (
    <ModalShell
      open={isOpen}
      onClose={onClose}
      width="xl"
      zIndexClass="z-[80]"
      panelClassName="max-w-3xl border-zinc-800 bg-zinc-900"
    >
        <ModalHeader className="border-zinc-800 bg-zinc-950/60 px-6 py-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400">
              <FileText className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="truncate font-bold text-lg text-white" title={ocrResult?.vendorName}>
                {ocrResult?.source === 'sample' ? 'Sample invoice' : ocrResult ? ocrResult.vendorName : 'Scan the invoice'}
              </h3>
              <p className="text-xs text-zinc-400">
                {ocrResult?.source === 'sample'
                  ? 'Practice invoice only. These lines cannot be added to inventory.'
                  : ocrResult
                    ? `Invoice #${ocrResult.invoiceNumber}`
                    : 'Take a photo of the vendor invoice.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="min-h-11 min-w-11 rounded-xl p-2 text-zinc-400 transition-all hover:bg-zinc-800 hover:text-zinc-200"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        </ModalHeader>

        <ModalBody className="space-y-6 p-6 text-xs text-zinc-200">
          {!ocrResult ? (
            <div className="space-y-5">
              {/* Dropzone */}
              <div className="border-2 border-dashed border-zinc-700 hover:border-emerald-500/50 rounded-2xl p-8 text-center transition-all bg-zinc-950/40 flex flex-col items-center justify-center gap-3">
                {previewUrl || rawPreviewUrl ? (
                  <div className="relative max-h-48 w-full overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={previewUrl ?? rawPreviewUrl ?? ''}
                      alt="Invoice preview"
                      className="mx-auto max-h-48 w-full object-contain"
                    />
                    {busyWithImage ? (
                      <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-zinc-950/80 backdrop-blur-[2px]">
                        <Loader2 className="h-6 w-6 animate-spin text-emerald-400" />
                        <p className="text-[11px] font-bold text-emerald-200">
                          {compressingImage || loadingPhase === 'prepare'
                            ? 'Compressing image…'
                            : 'Reading line items…'}
                        </p>
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <>
                    <div className="p-4 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-400">
                      <Upload className="w-6 h-6" />
                    </div>
                    <div>
                      <p className="font-bold text-sm text-zinc-200">Upload Vendor Delivery Invoice</p>
                      <p className="text-zinc-500 text-xs mt-1">Supports JPEG, PNG, WEBP delivery receipts & packing slips</p>
                    </div>
                  </>
                )}

                <input
                  type="file"
                  accept="image/*,application/pdf"
                  capture="environment"
                  onChange={handleFileChange}
                  className="hidden"
                  id="invoice-camera-input"
                />
                <input
                  type="file"
                  accept="image/*,application/pdf"
                  onChange={handleFileChange}
                  className="hidden"
                  id="invoice-file-input"
                />

                <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
                  <label
                    htmlFor="invoice-camera-input"
                    aria-disabled={busyWithImage}
                    className={`inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-400 px-4 py-3 text-xs font-black text-zinc-950 ${
                      busyWithImage ? 'pointer-events-none cursor-not-allowed opacity-50' : 'cursor-pointer'
                    }`}
                  >
                    <Camera className="h-4 w-4" />
                    {previewUrl ? 'Retake photo' : 'Take photo'}
                  </label>
                  <label
                    htmlFor="invoice-file-input"
                    aria-disabled={busyWithImage}
                    className={`inline-flex items-center justify-center gap-2 rounded-xl border border-zinc-700 bg-zinc-800 px-4 py-3 text-xs font-bold text-zinc-100 ${
                      busyWithImage ? 'pointer-events-none cursor-not-allowed opacity-50' : 'cursor-pointer'
                    }`}
                  >
                    <ImagePlus className="h-4 w-4" />
                    {previewUrl ? 'Choose another photo' : 'Choose photo'}
                  </label>
                </div>
              </div>

              {scanError ? (
                <div className="flex items-start gap-2 rounded-2xl border border-amber-500/40 bg-amber-950/50 p-3 text-xs text-amber-100">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                  <p>{scanError}</p>
                </div>
              ) : null}

              <div className="flex items-center justify-between gap-3 rounded-2xl border border-zinc-800/80 bg-zinc-950/80 p-4">
                <p className="text-xs text-zinc-400">
                  Scan starts automatically when you pick a photo. Use Read this invoice to retry.
                </p>
                <button
                  type="button"
                  onClick={() => void handleScanInvoice(true)}
                  disabled={loading}
                  className="shrink-0 text-xs font-semibold text-emerald-400 underline hover:text-emerald-300"
                >
                  Use a sample invoice
                </button>
              </div>
            </div>
          ) : (
            /* OCR Extraction Results View */
            <div className="space-y-5">
              {onSupplierChange ? (
                <label className="block min-w-0">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Saved supplier for this invoice
                  </span>
                  <select
                    value={supplierPick}
                    disabled={creatingSupplier}
                    onChange={(event) => setSupplierChoice(event.target.value)}
                    className="mt-2 w-full min-h-11 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-slate-100"
                  >
                    <option value="">{supplierMatch?.status === 'none' ? 'No match' : 'Select a supplier…'}</option>
                    {suppliers.map((supplier) => (
                      <option key={supplier.id} value={supplier.id}>
                        {supplier.name}
                      </option>
                    ))}
                    {addSupplierLabel ? (
                      <option value={ADD_OCR_SUPPLIER_VALUE}>{addSupplierLabel}</option>
                    ) : null}
                  </select>
                </label>
              ) : null}
              {scanError ? (
                <div className="flex items-start gap-2 rounded-2xl border border-amber-500/40 bg-amber-950/50 p-3 text-xs text-amber-100">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                  <p>{scanError}</p>
                </div>
              ) : null}
              {supplierBlocked ? (
                <p className="rounded-2xl border border-amber-500/40 bg-amber-950/50 px-4 py-3 text-xs text-amber-100">
                  Select a saved supplier before this invoice can be received. The vendor name printed on the scan is not a supplier id.
                </p>
              ) : null}
              {ocrResult.source === 'sample' ? (
                <div className="rounded-2xl border border-zinc-700 bg-zinc-950 px-4 py-3 text-xs text-zinc-300">
                  This list does not change until you photograph a different invoice. Use Take photo, then Read this invoice.
                </div>
              ) : null}

              {needsManualReviewInvoice ? (
                <div className="flex items-start gap-2.5 rounded-2xl border border-rose-500/40 bg-rose-950/50 p-3.5 text-xs text-rose-100">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
                  <p>
                    <span className="font-bold text-rose-200">Low OCR confidence: </span>
                    {ocrResult.lowConfidenceItemsCount ?? 0} line(s) are below {ocrThresholdPct}%
                    extraction/match certainty. Confirm line names and catalog matches before receiving.
                  </p>
                </div>
              ) : null}

              {ocrResult.rawSummary ? (
                <div className="flex items-start gap-2.5 rounded-2xl border border-amber-500/40 bg-amber-950/60 p-3.5 text-xs text-amber-100">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                  <div>
                    <span className="font-bold text-amber-200">
                      {ocrResult.rawSummary.includes('Cost Guardrail') ? 'Cost check: ' : 'Scan note: '}
                    </span>
                    <span>{ocrResult.rawSummary.replace(/^⚠️\s*/, '')}</span>
                  </div>
                </div>
              ) : null}

              <div className="flex items-center justify-between p-4 rounded-2xl bg-emerald-950/40 border border-emerald-500/40 text-emerald-300">
                <div className="flex items-center gap-2.5">
                  <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
                  <div>
                    <h4 className="font-bold text-sm text-white">{ocrResult.vendorName}</h4>
                    <p className="text-xs text-emerald-300/80">
                      Invoice #{ocrResult.invoiceNumber} • Date: {ocrResult.invoiceDate}
                    </p>
                  </div>
                </div>

                <div className="shrink-0 text-right">
                  <span className="font-mono text-lg font-extrabold tabular-nums text-white">
                    ${ocrResult.totalAmount.toFixed(2)}
                  </span>
                  <p className="text-[10px] text-emerald-400/80 font-mono">Total Verified</p>
                </div>
              </div>

              {/* Department Breakdown Pills */}
              <div>
                <h5 className="font-bold text-zinc-400 uppercase text-[10px] tracking-wider mb-2">Department Distribution</h5>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div className="p-3 rounded-xl bg-zinc-950 border border-emerald-500/30">
                    <span className="text-emerald-400 font-bold">Produce</span>
                    <p className="mt-1 font-mono text-sm font-extrabold tabular-nums text-white">
                      ${ocrResult.departmentBreakdown.PRODUCE.toFixed(2)}
                    </p>
                  </div>
                  <div className="p-3 rounded-xl bg-zinc-950 border border-cyan-500/30">
                    <span className="text-cyan-400 font-bold">Dairy</span>
                    <p className="mt-1 font-mono text-sm font-extrabold tabular-nums text-white">
                      ${ocrResult.departmentBreakdown.DAIRY.toFixed(2)}
                    </p>
                  </div>
                  <div className="p-3 rounded-xl bg-zinc-950 border border-amber-500/30">
                    <span className="text-amber-400 font-bold">Bakery</span>
                    <p className="mt-1 font-mono text-sm font-extrabold tabular-nums text-white">
                      ${ocrResult.departmentBreakdown.BAKERY.toFixed(2)}
                    </p>
                  </div>
                  <div className="p-3 rounded-xl bg-zinc-950 border border-purple-500/30">
                    <span className="text-purple-400 font-bold">Pantry</span>
                    <p className="mt-1 font-mono text-sm font-extrabold tabular-nums text-white">
                      ${ocrResult.departmentBreakdown.PANTRY.toFixed(2)}
                    </p>
                  </div>
                  <div className="p-3 rounded-xl bg-zinc-950 border border-sky-500/30">
                    <span className="text-sky-300 font-bold">Grocery</span>
                    <p className="mt-1 font-mono text-sm font-extrabold tabular-nums text-white">
                      ${(ocrResult.departmentBreakdown.GROCERY ?? 0).toFixed(2)}
                    </p>
                  </div>
                </div>
              </div>

              {/* Line Items Table */}
              <div>
                <h5 className="font-bold text-zinc-400 uppercase text-[10px] tracking-wider mb-2">Extracted Line Items ({ocrResult.lineItems.length})</h5>
                <ScrollTable className="rounded-xl border border-zinc-800">
                  <table className="w-full min-w-[340px] text-left">
                    <thead className="bg-zinc-950 text-zinc-400 font-semibold border-b border-zinc-800 text-[11px]">
                      <tr>
                        <th className="p-2 sm:p-2.5">Item Name</th>
                        <th className="p-2 sm:p-2.5">Dept</th>
                        <th className="p-2 sm:p-2.5">Qty</th>
                        <th className="p-2 sm:p-2.5">Cost</th>
                        <th className="p-2 sm:p-2.5">Vs avg</th>
                        <th className="p-2 sm:p-2.5">OCR</th>
                        <th className="p-2 sm:p-2.5 text-right">Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-800 text-zinc-300 text-xs">
                      {ocrResult.lineItems.map((item, idx) => (
                        <tr
                          key={idx}
                          className={
                            item.needsManualReview
                              ? 'bg-rose-950/30 hover:bg-rose-950/40'
                              : item.requires_approval
                                ? (item.costVariancePct ?? 0) > 0
                                  ? 'bg-rose-950/25 hover:bg-rose-950/35'
                                  : 'bg-amber-950/30 hover:bg-amber-950/40'
                                : 'hover:bg-zinc-800/40'
                          }
                        >
                          <td className="p-2 sm:p-2.5 font-semibold text-white">
                            {item.name}
                            {item.matchSource === 'code' || item.matchSource === 'learned_name' ? (
                              <p className="mt-1 text-[10px] font-semibold text-emerald-300/90">
                                {item.matchSource === 'code'
                                  ? `Matched by code${item.matchPrintedValue ? ` · ${item.matchPrintedValue}` : ''}`
                                  : 'Matched by saved name'}
                              </p>
                            ) : null}
                            {item.matchedProductName && item.productId ? (
                              <p className="mt-1 text-[10px] font-normal text-emerald-300/90">
                                Catalog: {item.matchedProductName}
                                {item.matchedProductName !== item.name
                                  ? ' · pack size from receiving controls'
                                  : null}
                              </p>
                            ) : (
                              <p className="mt-1 text-[10px] font-normal text-amber-200/80">
                                No catalog match — confirm name or add SKU in Admin catalog first.
                              </p>
                            )}
                            {item.needsManualReview ? (
                              <p className="mt-1 inline-flex items-center gap-1 text-[10px] font-semibold text-rose-300">
                                Review OCR ·{' '}
                                {item.lineConfidence != null
                                  ? `${Math.round(item.lineConfidence * 100)}%`
                                  : 'low confidence'}
                              </p>
                            ) : null}
                            {item.requires_approval ? (
                              <p className="mt-1 text-[10px] font-normal text-amber-200/90">
                                {item.guardrailReason || 'Cost varies from historical average.'}
                              </p>
                            ) : null}
                          </td>
                          <td className="p-2 sm:p-2.5"><DepartmentBadge department={item.department} size="sm" /></td>
                          <td className="p-2 sm:p-2.5 whitespace-nowrap font-mono tabular-nums">
                            {item.quantity} {item.unit}
                          </td>
                          <td className="p-2 sm:p-2.5 font-mono tabular-nums">
                            ${item.unitCost.toFixed(2)}
                          </td>
                          <td className="p-2 sm:p-2.5 whitespace-nowrap">
                            {item.costVariancePct != null ? (
                              <span
                                className={`font-mono tabular-nums ${
                                  item.requires_approval
                                    ? (item.costVariancePct ?? 0) > 0
                                      ? 'font-bold text-rose-400'
                                      : 'font-bold text-amber-300'
                                    : 'text-slate-400'
                                }`}
                              >
                                {item.costVariancePct > 0 ? '+' : ''}
                                {item.costVariancePct.toFixed(1)}%
                              </span>
                            ) : (
                              <span className="text-zinc-600">—</span>
                            )}
                          </td>
                          <td className="p-2 sm:p-2.5 whitespace-nowrap">
                            {item.lineConfidence != null ? (
                              <span
                                className={`inline-flex min-h-8 items-center rounded-lg px-2 font-mono text-[11px] font-bold tabular-nums ${
                                  item.needsManualReview
                                    ? 'border border-rose-500/40 bg-rose-950/50 text-rose-200'
                                    : 'border border-emerald-500/30 bg-emerald-950/40 text-emerald-200'
                                }`}
                              >
                                {Math.round(item.lineConfidence * 100)}%
                              </span>
                            ) : (
                              <span className="text-zinc-600">—</span>
                            )}
                          </td>
                          <td className="p-2 sm:p-2.5 text-right font-mono font-bold tabular-nums text-white">
                            ${item.totalCost.toFixed(2)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </ScrollTable>
              </div>

              {flaggedInvoice ? (
                managerCanApprove ? (
                  <label className="flex min-h-12 cursor-pointer items-start gap-3 rounded-2xl border border-amber-500/40 bg-amber-950/40 p-4 text-xs text-amber-100">
                    <input
                      type="checkbox"
                      checked={managerApprovedCosts}
                      onChange={(e) => setManagerApprovedCosts(e.target.checked)}
                      className="mt-1 h-5 w-5 rounded border-amber-400 text-emerald-500 focus:ring-emerald-500"
                    />
                    <span>
                      <span className="font-bold text-amber-200">Manager approval: </span>
                      {(ocrResult.flaggedItemsCount ?? 0) > 0 ? (
                        <>
                          {ocrResult.flaggedItemsCount} line(s) exceed ±
                          {ocrResult.guardrailThresholdPct ?? 20}% vs moving average cost.
                        </>
                      ) : null}
                      {(ocrResult.flaggedItemsCount ?? 0) > 0 && needsManualReviewInvoice
                        ? ' '
                        : null}
                      {needsManualReviewInvoice ? (
                        <>
                          {ocrResult.lowConfidenceItemsCount ?? 0} line(s) below {ocrThresholdPct}%
                          OCR confidence.
                        </>
                      ) : null}{' '}
                      I confirm these lines before adding to receiving.
                    </span>
                  </label>
                ) : (
                  <p className="rounded-2xl border border-rose-900/50 bg-rose-950/30 px-4 py-3 text-xs text-rose-200">
                    This invoice needs store manager review
                    {(ocrResult.flaggedItemsCount ?? 0) > 0 ? ' (cost guardrail)' : ''}
                    {needsManualReviewInvoice ? ' (low OCR confidence)' : ''} before receiving.
                  </p>
                )
              ) : null}
            </div>
          )}
        </ModalBody>

        <ModalFooter className="flex items-center justify-between gap-2 border-zinc-800 bg-zinc-950/80 p-3 sm:p-4">
          <button
            type="button"
            onClick={handleResetScanner}
            className="inline-flex min-h-11 items-center rounded-xl px-3 py-2 text-xs font-semibold text-zinc-400 hover:text-zinc-200 sm:min-h-12 sm:px-4"
          >
            {ocrResult ? 'Scan Again' : 'Reset'}
          </button>

          {!ocrResult ? (
            <button
              type="button"
              onClick={() => void handleScanInvoice(false)}
              disabled={loading || !previewUrl}
              className="flex min-h-12 items-center gap-2 rounded-xl bg-emerald-400 px-5 py-3 text-xs font-black text-zinc-950 disabled:cursor-not-allowed disabled:bg-zinc-700 disabled:text-zinc-400"
            >
              {loading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>
                    {loadingPhase === 'prepare' ? 'Preparing photo…' : 'Reading the invoice…'}
                  </span>
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4" />
                  <span>Read this invoice</span>
                </>
              )}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleAddToReceiving()}
              disabled={needsManagerGate || ocrResult.source === 'sample' || supplierBlocked || creatingSupplier}
              title={
                ocrResult.source === 'sample'
                  ? 'Sample invoice lines are not posted to inventory'
                  : supplierBlocked
                    ? 'Select a saved supplier before this invoice can be received.'
                    : needsManagerGate
                      ? 'Manager must confirm flagged costs and low-confidence OCR lines'
                      : undefined
              }
              className="flex min-h-12 items-center gap-2 rounded-xl bg-emerald-400 px-5 py-3 text-xs font-black text-zinc-950 disabled:cursor-not-allowed disabled:bg-zinc-700 disabled:text-zinc-400"
            >
              <span>
                {creatingSupplier
                  ? 'Adding supplier…'
                  : ocrResult.source === 'sample'
                    ? 'Sample invoice is not received'
                    : `Add ${ocrResult.lineItems.length} cases to receiving`}
              </span>
              <ArrowRight className="h-4 w-4" />
            </button>
          )}
        </ModalFooter>
    </ModalShell>
  );
};
