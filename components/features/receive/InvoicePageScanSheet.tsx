'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { Camera, Check, GripVertical, ImagePlus, Loader2, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { formatCad } from '@/lib/utils/money';
import { useRole } from '@/components/auth/RoleProvider';
import { InvoiceDateField } from '@/components/features/receive/InvoiceDateField';
import { OcrSupplierCreateButton } from '@/components/features/receive/OcrSupplierCreateButton';
import { SupplierSelect } from '@/components/features/suppliers/SupplierSelect';
import { Button } from '@/components/ui/Button';
import type { RestoredInvoiceScan } from '@/lib/domains/receiving/openInvoiceScan';
import { isDiscardedDraftResult } from '@/lib/domains/receiving/pendingInvoiceQueue';
import { INVOICE_DATE_WARNING } from '@/lib/domains/receiving/invoiceDatePicker';
import { formatInvoiceDeliveryDay } from '@/lib/domains/receiving/invoiceDatePicker';
import {
  acceptShownInvoiceDate,
  confirmInvoiceDateResolution,
  continuablePendingIndexes,
  duplicateRemovalNote,
  INVOICE_PAGE_BATCH_SIZE,
  INVOICE_PAGE_MAX,
  InvoiceScanRequestError,
  invoiceDateConfirmLabel,
  invoiceReviewHardBlocked,
  nextRemainingIndexes,
  PAGE_CAP_MESSAGE,
  PICK_INVOICE_DATE_TO_CONFIRM,
  prefilledInvoiceDate,
  readPostedInvoiceDate,
  retryAfterPlan,
  scanStepAfterClientFailure,
  type InvoicePageStatus,
} from '@/lib/domains/receiving/invoicePageScan';
import { selectInvoiceHeaderTotal } from '@/lib/domains/receiving/invoiceHeaderTotal';
import { matchSupplierByName, printedSupplierName } from '@/lib/domains/suppliers/supplierInvoiceMatch';
import {
  clerkCannotConfirm,
  clerkManagerReviewCopy,
  CLERK_MANAGER_REASON,
  invoicePriceOverrideCommitFields,
  invoiceRequestErrorMessage,
  lineBlockerNeedsManager,
  managerApprovalLabel,
  needsManagerSignoff,
  reviewBlockersAfterApproval,
  showManagerOverride,
} from '@/lib/domains/receiving/receiveReviewGate';
import type { SupplierRecord } from '@/lib/domains/suppliers/suppliers';
import type { InvoiceLineItemExtract } from '@/lib/types';
import {
  invoiceMatchResolutions,
  lineUnresolvedForReceive,
  type InvoiceMatchChoice,
} from '@/lib/domains/receiving/invoiceMatchChoice';
import { ReceiveLineProductMatch } from '@/components/features/receive/ReceiveLineProductMatch';
import { receivingDepartmentCode } from '@/lib/domains/inventory/receivingDepartment';
import { useDepartmentOptions } from '@/hooks/use-department-options';
import {
  applyNewSupplierPreset,
  type NewSupplierMatchCheck,
  type NewSupplierPresetLine,
} from '@/lib/domains/receiving/newSupplierLines';
import {
  addedSupplierPill,
  planAfterSupplierCreated,
  showNewSupplierBanner,
} from '@/lib/domains/receiving/oneStepNewSupplier';
import {
  NEW_ITEM_PACK_UNITS,
  clerkDepartmentForCreateNew,
  newItemMarginHint,
  newItemMissingFields,
  packUnitChoiceFromMeasure,
  reviewBlockedStatus,
  reviewReadyStatus,
} from '@/lib/domains/receiving/invoiceNewItemFields';
import { useReceivingUnitPickerOptions } from '@/components/hooks/useReceivingUnitPickerOptions';
import {
  isInvoiceLevelBlocker,
  isNonStockCreditLine,
  isZeroCostMisread,
  lineNeedsCheck,
  lineSkipsCatalogResolution,
  receiveLinePill,
  reviewCounts,
  type ReceiveLineFacts,
} from '@/lib/domains/receiving/invoiceLineReview';
import {
  limitInvoiceOcrUpload,
  prepareImageFileForOcr,
  type OcrPageImage,
} from '@/lib/utils/prepareImageForOcr';
import { mapWithConcurrency } from '@/lib/utils/ocrConcurrency';
import { canPostReceiving } from '@/lib/utils/roles';
import { hasAnyRole } from '@/lib/auth/effectiveRoles';
import {
  attentionCountForLines,
  attentionLineIndexes,
  defaultLineFilter,
  visibleLineIndexes,
  type LineAttentionFacts,
  type ReceiveLineFilter,
} from '@/lib/domains/receiving/receiveAttentionFilter';

type Step = 'choose' | 'pages' | 'scanning' | 'review';

interface LocalPage {
  id: string;
  previewUrl: string;
  dataUrl: string;
  mimeType: string;
}

interface PageChip {
  index: number;
  status: InvoicePageStatus;
  error?: string;
}

interface ReviewLine {
  name: string;
  page?: number;
  quantity?: number;
  unit: string;
  unitCost?: number;
  totalCost?: number;
  productId?: string | null;
  productName?: string | null;
  supplierCode?: string | null;
  matchSource?: 'code' | 'learned_name' | 'name' | null;
  matchPrintedValue?: string | null;
  quantityUnreadable?: boolean;
  costUnreadable?: boolean;
  nameUnreadable?: boolean;
  unitInvalid?: boolean;
  lineTotalMismatch?: boolean;
  departmentAssumed?: boolean;
  department?: string;
  casePackSize?: number;
  savedPackSize?: number | null;
  requiresApproval?: boolean;
  fuzzyAmbiguous?: boolean;
  createNew?: boolean;
  retailPrice?: number;
  packUnit?: string;
  shelfLifeDays?: number;
  /** Unit cost was $0 or less while the printed total was above zero. */
  suspectedPrice?: boolean;
  printedTotal?: number;
  /** Dock Credit saved on the draft. */
  not_received?: boolean;
}

interface ScanView {
  draftId: string;
  status: 'scanning' | 'ready' | 'failed';
  pageCount: number;
  pages: PageChip[];
  dedupedCount: number;
  dedupedFrom: number[];
  duplicateNote: string;
  totalsFromPage: number | null;
  printedSubtotal?: number;
  printedHst?: number;
  printedPst?: number;
  blockers: string[];
  reviewFlags: string[];
  vendorName: string;
  invoiceNumber: string;
  invoiceDate: string;
  invoiceDateNeedsConfirm: boolean;
  invoiceDateConfirmReason?: string;
  lines: ReviewLine[];
}

export function InvoicePageScanSheet({
  open,
  onClose,
  suppliers,
  resume,
  onDiscarded,
  onReceived,
  onSupplierCreated,
  onSaveForLater,
  onScanAnother,
}: {
  open: boolean;
  onClose: () => void;
  suppliers: SupplierRecord[];
  resume?: RestoredInvoiceScan | null;
  onDiscarded?: (draftId: string) => void;
  onReceived?: (
    vendorName: string,
    result?: { transactionsCreated?: number; invoiceId?: string }
  ) => void;
  onSupplierCreated?: (supplier: SupplierRecord) => void;
  onSaveForLater?: (draftId: string) => void;
  onScanAnother?: (draftId: string) => void;
}) {
  const router = useRouter();
  const titleId = useId();
  const { activeUser } = useRole();
  const canPost = Boolean(
    activeUser &&
      (canPostReceiving(activeUser.role) ||
        hasAnyRole(activeUser, ['ADMIN', 'STORE_MANAGER', 'INVENTORY_MANAGER']))
  );
  const manager = canPost;
  const departmentOptions = useDepartmentOptions();
  const knownDepartmentCodes = React.useMemo(
    () => new Set(departmentOptions.map((row) => row.code)),
    [departmentOptions]
  );
  const cameraRef = useRef<HTMLInputElement>(null);
  const libraryRef = useRef<HTMLInputElement>(null);
  const addRef = useRef<HTMLInputElement>(null);
  const retakeRef = useRef<HTMLInputElement>(null);
  const retakeLibraryRef = useRef<HTMLInputElement>(null);
  const retakeIndex = useRef<number | null>(null);
  const dragIndex = useRef<number | null>(null);
  const clientScanId = useRef('');
  const resumedId = useRef<string | null>(null);
  const localImages = useRef<Map<number, OcrPageImage>>(new Map());
  const viewRef = useRef<ScanView | null>(null);

  const [step, setStep] = useState<Step>('choose');
  const [pages, setPages] = useState<LocalPage[]>([]);
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<ScanView | null>(null);
  const [supplierId, setSupplierId] = useState('');
  const [dateDraft, setDateDraft] = useState('');
  const [dateConfirmed, setDateConfirmed] = useState(false);
  const [showAllLines, setShowAllLines] = useState(false);
  const [managerApproved, setManagerApproved] = useState(false);
  const [priceOverrideAuditNote, setPriceOverrideAuditNote] = useState('');
  const [creatingSupplier, setCreatingSupplier] = useState(false);
  const [working, setWorking] = useState(false);
  const [lineEdits, setLineEdits] = useState<Record<number, InvoiceMatchChoice>>({});
  const [dockCredit, setDockCredit] = useState<Record<number, boolean>>({});
  const [packChangeChoices, setPackChangeChoices] = useState<
    Record<number, 'keep_saved' | 'update_pack'>
  >({});
  const [packChangeFlags, setPackChangeFlags] = useState<
    Record<number, { savedPackSize: number; incomingPackSize: number }>
  >({});
  const [lineFilter, setLineFilter] = useState<ReceiveLineFilter | null>(null);
  const [priceJumpByReviewIndex, setPriceJumpByReviewIndex] = useState<
    Record<
      number,
      {
        lineIndex: number;
        productId: string;
        productName: string;
        priorReceiveCaseCost: number;
        invoiceCost: number;
        changePct: number;
      }
    >
  >({});
  const [priceJumpThresholdPct, setPriceJumpThresholdPct] = useState(8);
  const [unusualPriceByReviewIndex, setUnusualPriceByReviewIndex] = useState<
    Record<
      number,
      {
        lineIndex: number;
        usual: number;
        invoice: number;
        pctChange: number;
        basis: 'case' | 'per lb';
        source: string;
      }
    >
  >({});
  const [unusualPriceCheckedKey, setUnusualPriceCheckedKey] = useState<Record<number, string>>({});
  const [unusualPriceCheckStatus, setUnusualPriceCheckStatus] = useState<'idle' | 'pending' | 'ok' | 'error'>(
    'idle'
  );
  const [unusualPriceRetryNonce, setUnusualPriceRetryNonce] = useState(0);
  const [aboveListAlerts, setAboveListAlerts] = useState<
    Array<{
      productId: string;
      productName: string;
      listUnitCost: number;
      invoiceUnitCost: number;
      quantity: number;
      overcharge: number;
    }>
  >([]);
  const [creditPendingId, setCreditPendingId] = useState<string | null>(null);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [newSupplier, setNewSupplier] = useState(false);
  const [addedSupplierName, setAddedSupplierName] = useState('');
  const [supplierBaseline, setSupplierBaseline] = useState<{
    lines: ReviewLine[];
    edits: Record<number, InvoiceMatchChoice>;
  } | null>(null);
  const [matchCheck, setMatchCheck] = useState<Record<number, NewSupplierMatchCheck>>({});
  const [sheet, setSheet] = useState<{ index: number; fromCheck: boolean } | null>(null);
  const lineRefs = useRef<Map<number, HTMLLIElement>>(new Map());
  const [continueAt, setContinueAt] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const unitOptions = useReceivingUnitPickerOptions();

  const rememberView = (next: ScanView | null) => {
    viewRef.current = next;
    setView(next);
  };

  const resetLocal = () => {
    setStep('choose');
    setPages([]);
    setError(null);
    rememberView(null);
    setSupplierId('');
    setDateDraft('');
    setDateConfirmed(false);
    setShowAllLines(false);
    setManagerApproved(false);
    setPriceOverrideAuditNote('');
    setCreatingSupplier(false);
    setLineEdits({});
    setDockCredit({});
    setPackChangeChoices({});
    setPackChangeFlags({});
    setLineFilter(null);
    setPriceJumpByReviewIndex({});
    setUnusualPriceByReviewIndex({});
    setUnusualPriceCheckedKey({});
    setUnusualPriceCheckStatus('idle');
    setAboveListAlerts([]);
    setNewSupplier(false);
    setAddedSupplierName('');
    setSupplierBaseline(null);
    setMatchCheck({});
    setSheet(null);
    setContinueAt(null);
    setSaveNotice(null);
    localImages.current = new Map();
    clientScanId.current = '';
  };

  useEffect(() => {
    if (!open) return;
    const id = resume?.draftId?.trim() ?? '';
    if (!resume?.pageScan || !id || resumedId.current === id) return;
    resumedId.current = id;
    clientScanId.current = resume.pageScan.clientScanId ?? '';
    const next = viewFromRestored(resume);
    rememberView(next);
    setLineEdits(seedCreateNewEdits(next.lines));
    if (next.lines.some((line) => line.createNew === true)) setNewSupplier(true);
    const seeded = prefilledInvoiceDate(next.invoiceDate);
    setDateDraft(seeded.dateDraft);
    setDateConfirmed(seeded.dateConfirmed);
    setStep(next.status === 'ready' ? 'review' : 'scanning');
    setError(null);
  }, [open, resume]);

  useEffect(() => {
    if (!sheet) return;
    lineRefs.current.get(sheet.index)?.scrollIntoView({ block: 'center' });
  }, [sheet, showAllLines]);

  useEffect(() => {
    if (!open || step !== 'review' || !view || supplierId) return;
    const match = matchSupplierByName(view.vendorName, suppliers);
    if (match.status === 'matched') setSupplierId(match.supplier.id);
  }, [open, step, view, supplierId, suppliers]);

  const supplierNameForPreset = () =>
    suppliers.find((row) => row.id === supplierId)?.name ?? view?.vendorName ?? '';

  const applyPresetToView = (
    current: ScanView,
    checks: ReadonlyArray<NewSupplierMatchCheck | boolean>,
    baselineLines?: ReviewLine[],
    supplierName?: string
  ) => {
    const source = baselineLines ?? current.lines;
    const preset = applyNewSupplierPreset(
      source.map((line) => reviewToPreset(line, supplierName ?? supplierNameForPreset())),
      checks,
      true
    );
    rememberView({
      ...current,
      lines: preset.map((line, index) => presetToReview(source[index] ?? current.lines[index]!, line)),
    });
    setLineEdits((edits) => {
      const next = { ...edits };
      preset.forEach((line, index) => {
        next[index] = {
          ...next[index],
          createNew: line.create_new === true,
          remember: line.create_new === true ? true : next[index]?.remember,
          ...(line.create_new === true ? { productPicked: false, productId: undefined } : {}),
        };
      });
      return next;
    });
  };

  const setNewSupplierMode = (enabled: boolean, supplierName?: string) => {
    if (!view) {
      setNewSupplier(enabled);
      return;
    }
    if (enabled) {
      setSupplierBaseline({ lines: view.lines, edits: lineEdits });
      applyPresetToView(
        view,
        view.lines.map((_, index) => matchCheck[index] ?? 'pending'),
        view.lines,
        supplierName
      );
    } else if (supplierBaseline) {
      rememberView({ ...view, lines: supplierBaseline.lines });
      setLineEdits(supplierBaseline.edits);
      setSupplierBaseline(null);
    }
    setNewSupplier(enabled);
  };

  const noteMatchCheck = (index: number, status: NewSupplierMatchCheck) => {
    setMatchCheck((current) => {
      if (
        status === 'pending' &&
        (current[index] === 'none' || current[index] === 'strong' || current[index] === 'failed')
      ) {
        return current;
      }
      if (current[index] === status) return current;
      return { ...current, [index]: status };
    });
    if (!newSupplier || status === 'pending') return;
    const currentView = viewRef.current;
    const baseline = supplierBaseline;
    if (!currentView) return;
    if (currentView.lines[index]?.createNew === true) return;
    if (lineEdits[index]?.createNew === false || lineEdits[index]?.productPicked === true) return;
    if (status === 'strong' || status === 'failed') {
      const source = baseline?.lines[index] ?? currentView.lines[index];
      if (!source) return;
      if (source.createNew === true) return;
      rememberView({
        ...currentView,
        lines: currentView.lines.map((row, rowIndex) => (rowIndex === index ? source : row)),
      });
      setLineEdits((edits) => ({
        ...edits,
        [index]: {
          ...(baseline?.edits[index] ?? edits[index]),
          createNew: false,
          productPicked: false,
        },
      }));
      return;
    }
    const source = baseline?.lines[index] ?? currentView.lines[index];
    if (!source) return;
    const [preset] = applyNewSupplierPreset(
      [reviewToPreset(source, supplierNameForPreset())],
      ['none'],
      true
    );
    if (!preset) return;
    rememberView({
      ...currentView,
      lines: currentView.lines.map((row, rowIndex) =>
        rowIndex === index ? presetToReview(source, preset) : row
      ),
    });
    setLineEdits((edits) => ({
      ...edits,
      [index]: { ...edits[index], createNew: true, remember: true, productPicked: false, productId: undefined },
    }));
  };

  useEffect(() => {
    if (!open || step !== 'scanning' || !view?.draftId) return;
    let stopped = false;
    const tick = async () => {
      try {
        const response = await fetch(
          `/api/receiving-invoices/pending-drafts?draftId=${encodeURIComponent(view.draftId)}`,
          { cache: 'no-store' }
        );
        const json = (await response.json()) as { success?: boolean; draft?: RestoredInvoiceScan | null };
        if (stopped || !response.ok || !json.draft?.pageScan) return;
        if (json.draft.draftId !== view.draftId) return;
        const next = viewFromRestored(json.draft);
        viewRef.current = next;
        setView(next);
        if (next.status === 'ready') {
          setDateDraft((current) => current || next.invoiceDate);
          setLineEdits((current) => (Object.keys(current).length > 0 ? current : seedCreateNewEdits(next.lines)));
          setStep('review');
        }
      } catch {
        // The next poll retries. The scan stays on the server.
      }
    };
    const timer = setInterval(() => void tick(), 3000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [open, step, view?.draftId]);

  useEffect(() => {
    if (continueAt == null) return;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [continueAt]);

  const appendPrepared = (incoming: OcrPageImage[], previews: string[]) => {
    setPages((current) => {
      const room = INVOICE_PAGE_MAX - current.length;
      if (room <= 0) return current;
      return [
        ...current,
        ...incoming.slice(0, room).map((page, index) => ({
          id: `${Date.now()}-${current.length + index}-${page.mimeType}`,
          previewUrl: previews[index] || page.dataUrl,
          dataUrl: page.dataUrl,
          mimeType: page.mimeType,
        })),
      ];
    });
    setStep('pages');
  };

  const ingestFiles = async (list: FileList | File[]) => {
      const files = [...list];
      if (files.length === 0) return;
      setPreparing(true);
      setError(null);
      try {
        const preparedFiles = await mapWithConcurrency(files, 3, (file) => prepareImageFileForOcr(file));
        const gathered: OcrPageImage[] = [];
        const previews: string[] = [];
        for (const prepared of preparedFiles) {
          for (const page of prepared.pages) {
            gathered.push(page);
            previews.push(page.dataUrl);
          }
        }
        if (pages.length + gathered.length > INVOICE_PAGE_MAX) setError(PAGE_CAP_MESSAGE);
        appendPrepared(gathered, previews);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Could not prepare the photo. Try another image.';
        setError(/too many pages/i.test(message) ? PAGE_CAP_MESSAGE : message);
      } finally {
        setPreparing(false);
      }
  };

  const applyPost = (json: Record<string, unknown>) => {
    const next = viewFromPost(json);
    if (!next) return;
    rememberView(next);
    setLineEdits(seedCreateNewEdits(next.lines));
    setDockCredit({});
    setLineFilter(null);
    setPriceJumpByReviewIndex({});
    if (next.status === 'ready') {
      setDateDraft((current) => current || next.invoiceDate);
      setStep('review');
    } else {
      setStep('scanning');
    }
  };

  const noteScanFailure = (err: unknown) => {
    setContinueAt(err instanceof InvoiceScanRequestError ? err.continueAtMs : null);
    setError(err instanceof Error ? err.message : 'The scan did not reach the server. Check the connection and try again.');
    const current = viewRef.current;
    const continuable = continuablePendingIndexes(current?.pages ?? [], localImages.current.keys());
    setStep(scanStepAfterClientFailure({ hasDraft: Boolean(current?.draftId), continuableIndexes: continuable }));
  };

  const postJson = async (body: unknown) => {
    const send = async () => {
      const response = await fetch('/api/invoice-ocr', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      let json: Record<string, unknown> = {};
      try {
        json = (await response.json()) as Record<string, unknown>;
      } catch {
        json = {};
      }
      return { response, json };
    };
    let { response, json } = await send();
    if (response.status === 429) {
      const plan = retryAfterPlan(response.headers.get('Retry-After'));
      if (plan.waitNow && plan.waitMs != null) {
        setError(plan.message);
        await new Promise((resolve) => setTimeout(resolve, plan.waitMs ?? 0));
        ({ response, json } = await send());
      }
      if (response.status === 429) {
        const again = retryAfterPlan(response.headers.get('Retry-After'));
        throw new InvoiceScanRequestError(again.message, again.waitMs);
      }
    }
    if (!response.ok || json.success === false) {
      throw new Error(invoiceRequestErrorMessage(response.status, json));
    }
    setContinueAt(null);
    setError(null);
    return json;
  };

  const postResolveDraft = async (body: unknown): Promise<{ ok: true } | { ok: false; error: string }> => {
    const response = await fetch('/api/invoice-ocr', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    let json: Record<string, unknown> = {};
    try {
      json = (await response.json()) as Record<string, unknown>;
    } catch {
      json = {};
    }
    if (response.status === 409 && json.saved === true) {
      return { ok: true };
    }
    if (!response.ok || json.success === false) {
      return { ok: false, error: invoiceRequestErrorMessage(response.status, json) };
    }
    return { ok: true };
  };

  const runWaves = async (pageCount: number, startIndexes: number[]) => {
    let remaining = startIndexes;
    let previous = '';
    for (let guard = 0; guard < INVOICE_PAGE_MAX && remaining.length > 0; guard += 1) {
      const signature = remaining.join(',');
      if (signature === previous) break;
      previous = signature;
      const wave = remaining.slice(0, INVOICE_PAGE_BATCH_SIZE);
      const json = await postJson({
        clientScanId: clientScanId.current,
        pageCount,
        pages: wave.map((index) => ({
          index,
          imageBase64: localImages.current.get(index)?.dataUrl ?? '',
          mimeType: localImages.current.get(index)?.mimeType || 'image/jpeg',
        })),
        ...(supplierId ? { supplierId } : {}),
      });
      applyPost(json);
      const status = typeof json.status === 'string' ? json.status : 'scanning';
      const pending = Array.isArray(json.pendingIndexes)
        ? json.pendingIndexes.filter((index): index is number => typeof index === 'number')
        : [];
      const next = nextRemainingIndexes(status, pending, (index) => localImages.current.has(index));
      if (!next) break;
      remaining = next;
    }
  };

  const startScan = async () => {
    if (pages.length === 0 || preparing) return;
    setWorking(true);
    setError(null);
    setContinueAt(null);
    setStep('scanning');
    try {
      const packed = await limitInvoiceOcrUpload(pages.map((page) => ({ dataUrl: page.dataUrl, mimeType: page.mimeType })));
      const ready = packed.map((page, index) => ({
        ...pages[index],
        dataUrl: page.dataUrl,
        mimeType: page.mimeType,
        previewUrl: pages[index]?.previewUrl || page.dataUrl,
      }));
      setPages(ready);
      localImages.current = new Map(ready.map((page, index) => [index + 1, { dataUrl: page.dataUrl, mimeType: page.mimeType }]));
      if (!clientScanId.current) clientScanId.current = crypto.randomUUID();
      await runWaves(ready.length, ready.map((_, index) => index + 1));
    } catch (err) {
      noteScanFailure(err);
    } finally {
      setWorking(false);
    }
  };

  const continueScan = async () => {
    const current = viewRef.current;
    const pending = continuablePendingIndexes(current?.pages ?? [], localImages.current.keys());
    if (!current?.draftId || pending.length === 0 || !clientScanId.current) return;
    setWorking(true);
    setError(null);
    setContinueAt(null);
    setStep('scanning');
    try {
      await runWaves(current.pageCount, pending);
    } catch (err) {
      noteScanFailure(err);
    } finally {
      setWorking(false);
    }
  };

  const reread = async (index: number, image: OcrPageImage | undefined) => {
    if (!view?.draftId || !image) return;
    setWorking(true);
    setError(null);
    setStep('scanning');
    try {
      const [packed] = await limitInvoiceOcrUpload([image]);
      if (!packed) throw new Error('Could not prepare the photo. Try another image.');
      localImages.current.set(index, packed);
      const json = await postJson({
        retryPage: true,
        draftId: view.draftId,
        page: { index, imageBase64: packed.dataUrl, mimeType: packed.mimeType },
      });
      applyPost(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That page could not be read.');
      setStep('scanning');
    } finally {
      setWorking(false);
    }
  };

  const onReplaceFailedPage = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    const index = retakeIndex.current;
    event.target.value = '';
    if (!file || index == null) return;
    setPreparing(true);
    void prepareImageFileForOcr(file)
      .then((prepared) => {
        const page = prepared.pages[0];
        if (!page) throw new Error(PAGE_CAP_MESSAGE);
        return reread(index, page);
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Could not prepare the photo. Try another image.');
      })
      .finally(() => setPreparing(false));
  };

  const undo = async () => {
    if (!view?.draftId) return;
    setWorking(true);
    setError(null);
    try {
      const json = await postJson({ undoDedupe: true, draftId: view.draftId });
      applyPost(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The duplicates could not be restored.');
    } finally {
      setWorking(false);
    }
  };

  const draftResolutionsPayload = () => {
    if (!view?.lines) return undefined;
    const dateResolution = confirmInvoiceDateResolution({ dateConfirmed, dateDraft });
    const lineResolution = invoiceMatchResolutions(
      view.lines.map((line, index) => ({ id: String(index), draftLineIndex: index })),
      Object.fromEntries(Object.entries(lineEdits).map(([index, choice]) => [index, choice])),
      Boolean(supplierId)
    );
    const presetResolutions = newSupplierLineResolutions(view.lines, lineEdits, knownDepartmentCodes);
    const mergedLines = mergeDockCreditIntoLines(
      mergeLineResolutions(lineResolution?.lines ?? [], presetResolutions),
      view.lines,
      dockCredit
    );
    if (!dateResolution && mergedLines.length === 0) return undefined;
    return {
      ...(dateResolution ? { invoiceDate: dateResolution.invoiceDate } : {}),
      ...(mergedLines.length > 0 ? { lines: mergedLines } : {}),
    };
  };

  const persistDraftThen = async (done: () => void) => {
    if (!view?.draftId) return;
    setWorking(true);
    setError(null);
    setSaveNotice(null);
    let deferDone = false;
    try {
      const resolutions = draftResolutionsPayload();
      if (resolutions) {
        const result = await postResolveDraft({
          resolveDraft: true,
          draftId: view.draftId,
          resolutions,
        });
        if (!result.ok) {
          throw new Error(result.error);
        }
      }
      const creditCount = view.lines.filter((line, index) =>
        effectiveDockCredit(line, dockCredit, index)
      ).length;
      if (!manager && creditCount > 0) {
        setSaveNotice(
          `Saved for manager review. ${creditCount} line${creditCount === 1 ? '' : 's'} marked Credit.`
        );
        deferDone = true;
        window.setTimeout(() => {
          setSaveNotice(null);
          done();
          setWorking(false);
        }, 2000);
      } else {
        done();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Credit could not be saved. Try again.');
    } finally {
      if (!deferDone) setWorking(false);
    }
  };

  const discardScan = async () => {
    const draftId = view?.draftId ?? '';
    if (!draftId) {
      resetLocal();
      onClose();
      return;
    }
    setWorking(true);
    try {
      const response = await fetch('/api/receiving-invoices/pending-drafts', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ draftId }),
      });
      if (!response.ok && response.status !== 404 && response.status !== 409) {
        setError('The scan could not be discarded. It may still be here after a refresh.');
        return;
      }
      onDiscarded?.(draftId);
      resetLocal();
      onClose();
    } catch {
      setError('The scan could not be discarded. It may still be here after a refresh.');
    } finally {
      setWorking(false);
    }
  };

  const confirm = async () => {
    if (!view?.draftId || !supplierId) return;
    if (
      view.lines.some((line, index) => {
        if (effectiveDockCredit(line, dockCredit, index)) return false;
        if (lineSkipsCatalogResolution(factsForLine(line, lineEdits[index]))) return false;
        return lineUnresolvedForReceive(line.productId, lineEdits[index]);
      })
    ) {
      setError(
        'Some lines are not matched to the catalog. Search for an existing product or choose Create new item on each line before confirming.'
      );
      return;
    }
    if (
      view.lines.some((line, index) => {
        if (effectiveDockCredit(line, dockCredit, index)) return false;
        const mismatch = linePackSizeMismatch(line, lineEdits[index], packChangeFlags[index]);
        return mismatch != null && packChangeChoices[index] == null;
      })
    ) {
      setError('Choose Keep saved pack or Update pack on every line whose pack size changed.');
      return;
    }
    setWorking(true);
    setError(null);
    try {
      const dateResolution = confirmInvoiceDateResolution({ dateConfirmed, dateDraft });
      const lineResolution = invoiceMatchResolutions(
        view.lines.map((line, index) => ({ id: String(index), draftLineIndex: index })),
        Object.fromEntries(Object.entries(lineEdits).map(([index, choice]) => [index, choice])),
        Boolean(supplierId)
      );
      const presetResolutions = newSupplierLineResolutions(view.lines, lineEdits, knownDepartmentCodes);
      const mergedLines = mergeDockCreditIntoLines(
        mergeLineResolutions(lineResolution?.lines ?? [], presetResolutions),
        view.lines,
        dockCredit
      );
      const resolutions =
        dateResolution || mergedLines.length > 0
          ? {
              ...(dateResolution ? { invoiceDate: dateResolution.invoiceDate } : {}),
              ...(mergedLines.length > 0 ? { lines: mergedLines } : {}),
            }
          : undefined;
      const priceOverride = invoicePriceOverrideCommitFields({
        manager,
        optedIn: managerApproved,
        lines: view.lines,
        blockers: view.blockers,
        auditNote: priceOverrideAuditNote,
      });
      if (resolutions) {
        const resolveResult = await postResolveDraft({
          resolveDraft: true,
          draftId: view.draftId,
          resolutions,
          ...(priceOverride ? { manualReviewOverride: true } : {}),
        });
        if (!resolveResult.ok) {
          throw new Error(resolveResult.error);
        }
      }
      const json = await postJson({
        confirmCommit: true,
        draftId: view.draftId,
        supplierId,
        pack_change_choices: Object.entries(packChangeChoices).map(([index, choice]) => ({
          index: Number(index),
          pack_change_choice: choice,
        })),
        ...(priceOverride
          ? { manualReviewOverride: true, priceOverrideAuditNote: priceOverride.priceOverrideAuditNote }
          : {}),
      });
      if (isDiscardedDraftResult(json.result)) {
        throw new Error(
          'This invoice was discarded from the queue. Scan it again if it still needs to be received.'
        );
      }
      if (json.code === 'PACK_CHANGE_CONFIRMATION_REQUIRED') {
        const flags = packChangeFlagsFromResponse(json, view.lines);
        setPackChangeFlags((current) => ({ ...current, ...flags }));
        throw new Error(
          typeof json.error === 'string'
            ? json.error
            : 'Invoice pack differs from the saved pack. Choose Keep saved pack or Update pack.'
        );
      }
      if (json.committed !== true && json.success !== true) {
        throw new Error(typeof json.error === 'string' ? json.error : 'The invoice was not received.');
      }
      window.dispatchEvent(new Event('freshloop-inventory-updated'));
      onReceived?.(view.vendorName, {
        transactionsCreated:
          typeof json.transactionsCreated === 'number' ? json.transactionsCreated : undefined,
        invoiceId: typeof json.invoiceId === 'string' ? json.invoiceId : undefined,
      });
      router.refresh();
      resetLocal();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The invoice was not received.');
    } finally {
      setWorking(false);
    }
  };

  const addPrintedSupplier = async () => {
    if (!view || creatingSupplier) return;
    const name = printedSupplierName(view.vendorName);
    if (!name) return;
    setCreatingSupplier(true);
    setError(null);
    try {
      const res = await fetch('/api/receiving-suppliers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: printedSupplierName(view.vendorName) }),
      });
      const json = (await res.json()) as {
        success?: boolean;
        supplier?: SupplierRecord;
        error?: string;
      };
      if (!res.ok || !json.success || !json.supplier?.id) {
        setError(json.error || 'Could not add that supplier.');
        return;
      }
      const createdSupplier = json.supplier;
      setSupplierId(createdSupplier.id);
      setAddedSupplierName(createdSupplier.name);
      onSupplierCreated?.(createdSupplier);
      if (planAfterSupplierCreated({ newSupplier }).enablePreset) {
        setNewSupplierMode(true, createdSupplier.name);
        setLineFilter('all');
        const current = viewRef.current;
        if (current?.draftId) {
          const preset = applyNewSupplierPreset(
            current.lines.map((line) => reviewToPreset(line, createdSupplier.name)),
            current.lines.map((_, index) => matchCheck[index] ?? 'pending'),
            true
          );
          const lines = preset.flatMap((line, index) => {
            if (line.create_new !== true) return [];
            return [
              {
                index,
                line_name: line.line_name ?? line.name ?? current.lines[index]?.name,
                create_new: true as const,
                remember: true,
                ...(typeof line.unit_cost === 'number' ? { unit_cost: line.unit_cost } : {}),
                ...(typeof line.case_pack_size === 'number' && line.case_pack_size > 0
                  ? { case_pack_size: line.case_pack_size }
                  : {}),
              },
            ];
          });
          if (lines.length > 0) {
            await postResolveDraft({
              resolveDraft: true,
              draftId: current.draftId,
              resolutions: { lines },
            });
          }
        }
      }
    } catch {
      setError('Could not add that supplier. Check the connection and try again.');
    } finally {
      setCreatingSupplier(false);
    }
  };

  const movePage = (from: number, to: number) => {
    setPages((current) => {
      if (to < 0 || to >= current.length || from === to) return current;
      const next = [...current];
      const [item] = next.splice(from, 1);
      if (!item) return current;
      next.splice(to, 0, item);
      return next;
    });
  };

  useEffect(() => {
    if (!open || step !== 'review' || !supplierId || !view?.lines.length) {
      setAboveListAlerts([]);
      setPriceJumpByReviewIndex({});
      setUnusualPriceByReviewIndex({});
      setUnusualPriceCheckStatus('idle');
      return;
    }
    let cancelled = false;
    const requestLines = view.lines.flatMap((line, reviewIndex) => {
      const facts = factsForLine(line, lineEdits[reviewIndex]);
      const productId = lineEdits[reviewIndex]?.productId ?? line.productId ?? undefined;
      const unitCost =
        typeof lineEdits[reviewIndex]?.unitCost === 'number'
          ? lineEdits[reviewIndex].unitCost
          : line.unitCost;
      if (!productId || unitCost == null || unitCost <= 0) return [];
      return [
        {
          reviewIndex,
          productId: String(productId),
          supplierCode: line.supplierCode ?? undefined,
          lineName: line.name,
          quantity: facts.quantity ?? line.quantity ?? 0,
          invoiceUnitCost: unitCost,
        },
      ];
    });
    const unusualRequestLines = view.lines.flatMap((line, reviewIndex) => {
      const facts = factsForLine(line, lineEdits[reviewIndex]);
      const choice = lineEdits[reviewIndex];
      const productId = choice?.productId ?? line.productId ?? undefined;
      const unitCost =
        typeof choice?.unitCost === 'number' ? choice.unitCost : line.unitCost;
      if (unitCost == null || unitCost <= 0) return [];
      const invoiceUnit = (choice?.lineQuantityUnit ?? line.unit)?.trim();
      const createNew =
        choice?.productPicked !== true &&
        (choice?.createNew === true || (choice?.createNew !== false && line.createNew === true));
      return [
        {
          reviewIndex,
          ...(productId && !createNew ? { productId: String(productId) } : {}),
          supplierCode: line.supplierCode ?? undefined,
          lineName: line.name,
          quantity: facts.quantity ?? line.quantity ?? 0,
          invoiceUnitCost: unitCost,
          ...(invoiceUnit ? { invoiceUnit: invoiceUnit.slice(0, 32) } : {}),
          createNew,
        },
      ];
    });
    if (requestLines.length === 0 && unusualRequestLines.length === 0) {
      setAboveListAlerts([]);
      setPriceJumpByReviewIndex({});
      setUnusualPriceByReviewIndex({});
      setUnusualPriceCheckStatus('idle');
      return;
    }
    const payload = {
      lines: requestLines.map(({ reviewIndex: _reviewIndex, ...row }) => row),
      unusualLines: unusualRequestLines.map(({ reviewIndex: _reviewIndex, ...row }) => row),
    };
    setUnusualPriceCheckStatus('pending');
    void fetch(`/api/admin/suppliers/${supplierId}/price-lists/check-invoice`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
      .then(async (response) => {
        const json = (await response.json()) as {
          success?: boolean;
          alerts?: typeof aboveListAlerts;
          priceJumps?: Array<{
            lineIndex: number;
            productId: string;
            productName: string;
            priorReceiveCaseCost: number;
            invoiceCost: number;
            changePct: number;
          }>;
          priceJumpThresholdPct?: number;
          unusualPriceCheck?: 'ok' | 'error';
          unusualPrices?: Array<{
            lineIndex: number;
            usual: number;
            invoice: number;
            pctChange: number;
            basis: 'case' | 'per lb';
            source: string;
          }>;
        };
        if (cancelled) return;
        if (!response.ok || !json.success) {
          setAboveListAlerts([]);
          setPriceJumpByReviewIndex({});
          setUnusualPriceByReviewIndex({});
          setUnusualPriceCheckStatus('error');
          return;
        }
        setAboveListAlerts(json.alerts ?? []);
        const byReview: typeof priceJumpByReviewIndex = {};
        for (const jump of json.priceJumps ?? []) {
          const mapped = requestLines[jump.lineIndex];
          if (!mapped) continue;
          byReview[mapped.reviewIndex] = { ...jump, lineIndex: mapped.reviewIndex };
        }
        setPriceJumpByReviewIndex(byReview);
        if (json.unusualPriceCheck === 'error') {
          setUnusualPriceByReviewIndex({});
          setUnusualPriceCheckStatus('error');
        } else {
          const unusualByReview: typeof unusualPriceByReviewIndex = {};
          for (const row of json.unusualPrices ?? []) {
            const mapped = unusualRequestLines[row.lineIndex];
            if (!mapped) continue;
            unusualByReview[mapped.reviewIndex] = { ...row, lineIndex: mapped.reviewIndex };
          }
          setUnusualPriceByReviewIndex(unusualByReview);
          setUnusualPriceCheckStatus('ok');
        }
        if (typeof json.priceJumpThresholdPct === 'number') {
          setPriceJumpThresholdPct(json.priceJumpThresholdPct);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setAboveListAlerts([]);
          setPriceJumpByReviewIndex({});
          setUnusualPriceByReviewIndex({});
          setUnusualPriceCheckStatus('error');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open, step, supplierId, view, lineEdits, unusualPriceRetryNonce]);

  if (!open) return null;

  const chips = view?.pages ?? [];
  const readCount = chips.filter((chip) => chip.status === 'read').length;
  const continuable = continuablePendingIndexes(chips, localImages.current.keys());
  const continueWaitMs = continueAt == null ? 0 : Math.max(0, continueAt - nowMs);
  const shownBlockers = view
    ? reviewBlockersAfterApproval({
        manager,
        approved: managerApproved,
        blockers: view.blockers,
      })
    : [];
  const dateBlocksConfirm = view?.invoiceDateNeedsConfirm === true && !dateConfirmed;
  const useThisDateLabel = invoiceDateConfirmLabel(formatInvoiceDeliveryDay(dateDraft) || dateDraft.trim());
  const hardBlock = invoiceReviewHardBlocked({
    blockers: shownBlockers,
    invoiceDateNeedsConfirm: view?.invoiceDateNeedsConfirm === true,
    dateConfirmed,
  });

  const createAboveListCredit = async (alert: (typeof aboveListAlerts)[number]) => {
    if (!supplierId || !manager) return;
    setCreditPendingId(alert.productId);
    setError(null);
    try {
      const response = await fetch(`/api/admin/suppliers/${supplierId}/activity`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'CREDIT',
          amount: alert.overcharge,
          invoiceRef: view?.invoiceNumber?.trim() || 'Invoice',
          reason: 'PRICING',
          note: `Above price list — ${alert.productName}`,
        }),
      });
      const json = (await response.json()) as { success?: boolean; error?: string };
      if (!response.ok || !json.success) {
        setError(json.error || 'Credit could not be created.');
        return;
      }
      setAboveListAlerts((current) => current.filter((row) => row.productId !== alert.productId));
    } catch {
      setError('Credit could not be created.');
    } finally {
      setCreditPendingId(null);
    }
  };

  const signoff = view ? needsManagerSignoff(view) : false;
  const showOverride = view
    ? showManagerOverride({
        manager,
        reviewFlags: view.reviewFlags,
        lines: view.lines,
        blockers: view.blockers,
      })
    : false;
  const clerkBlocked = view
    ? clerkCannotConfirm({
        manager,
        lines: view.lines,
        blockers: view.blockers,
      })
    : false;
  const unresolvedCatalog =
    view?.lines.some((line, index) => {
      if (effectiveDockCredit(line, dockCredit, index)) return false;
      return lineStillNeedsCatalog(line, lineEdits[index]);
    }) ?? false;
  const priceJumpList = Object.values(priceJumpByReviewIndex);
  const lineAttentionFacts: LineAttentionFacts[] =
    view?.lines.map((line, index) => {
      const choice = lineEdits[index];
      const facts = factsForLine(line, choice);
      const pill = receiveLinePill(facts);
      const productId = String(choice?.productId ?? line.productId ?? '');
      const unitCost = choice?.unitCost ?? line.unitCost ?? 0;
      const credited = effectiveDockCredit(line, dockCredit, index);
      const missingNewItem = newItemMissingFields(
        {
          name: line.name,
          department: line.department,
          departmentAssumed: line.departmentAssumed,
          unitCost,
          createNew: choice?.createNew === true || line.createNew === true,
          credited,
          notStocked: choice?.notStocked === true,
        },
        knownDepartmentCodes
      );
      return {
        needsCatalog:
          lineStillNeedsCatalog(line, choice) ||
          pill === 'Check match' ||
          pill.startsWith('Check') ||
          pill === 'Name not read' ||
          pill === 'Pick department' ||
          missingNewItem.length > 0,
        requiresApproval: line.requiresApproval === true,
        priceJump: priceJumpByReviewIndex[index] != null,
        unusualPrice: unusualPriceByReviewIndex[index] != null,
        abovePriceList: aboveListAlerts.some((alert) => alert.productId === productId),
        dockCredit: effectiveDockCredit(line, dockCredit, index),
        zeroMisreadNeedsPrice:
          line.suspectedPrice === true &&
          choice?.notStocked !== true &&
          !(unitCost > 0),
      };
    }) ?? [];
  const attentionCount = attentionCountForLines(lineAttentionFacts);
  const effectiveLineFilter = lineFilter ?? defaultLineFilter(attentionCount);
  const attentionIndexes = attentionLineIndexes(lineAttentionFacts);
  const previewLineIndexes =
    effectiveLineFilter === 'all' && showAllLines
      ? view?.lines.map((_, index) => index) ?? []
      : visibleLineIndexes({
          filter: effectiveLineFilter,
          totalLineCount: view?.lines.length ?? 0,
          attentionIndexes,
        });
  const visibleLineIndexSet = new Set(previewLineIndexes);
  const priceBlocked =
    view?.lines.some((line, index) => isZeroCostMisread(factsForLine(line, lineEdits[index]))) ?? false;
  const newItemBlocked =
    view?.lines.some((line, index) => {
      const credited = effectiveDockCredit(line, dockCredit, index);
      return (
        newItemMissingFields(
          {
            name: line.name,
            department: line.department,
            departmentAssumed: line.departmentAssumed,
            unitCost: lineEdits[index]?.unitCost ?? line.unitCost,
            createNew: lineEdits[index]?.createNew === true || line.createNew === true,
            credited,
            notStocked: lineEdits[index]?.notStocked === true,
          },
          knownDepartmentCodes
        ).length > 0
      );
    }) ?? false;
  const auditNote = priceOverrideAuditNote.trim();
  const auditNoteReady = auditNote.length >= 3 && auditNote.length <= 500;
  const unusualPriceAckKey = (index: number): string => {
    const line = view?.lines[index];
    const choice = lineEdits[index];
    const productId = String(choice?.productId ?? line?.productId ?? '');
    const unitCost = choice?.unitCost ?? line?.unitCost ?? '';
    const unit = choice?.lineQuantityUnit ?? line?.unit ?? '';
    const createNew =
      choice?.createNew === true || (choice?.createNew !== false && line?.createNew === true);
    return `${view?.draftId ?? ''}|${supplierId}|${productId}|${unitCost}|${unit}|${createNew ? '1' : '0'}`;
  };
  const unusualPriceUnackedCount =
    view?.lines.filter((_, index) => {
      if (unusualPriceByReviewIndex[index] == null) return false;
      if (effectiveDockCredit(view.lines[index]!, dockCredit, index)) return false;
      return unusualPriceCheckedKey[index] !== unusualPriceAckKey(index);
    }).length ?? 0;
  const unusualPriceBlocked = unusualPriceUnackedCount > 0;
  const unusualPriceCheckBlocked =
    unusualPriceCheckStatus === 'pending' || unusualPriceCheckStatus === 'error';
  const packChangeBlocked =
    view?.lines.some((line, index) => {
      if (effectiveDockCredit(line, dockCredit, index)) return false;
      const mismatch = linePackSizeMismatch(line, lineEdits[index], packChangeFlags[index]);
      return mismatch != null && packChangeChoices[index] == null;
    }) ?? false;
  const confirmBlocked =
    clerkBlocked ||
    (showOverride && signoff && !managerApproved) ||
    (signoff && manager && !auditNoteReady) ||
    unresolvedCatalog ||
    priceBlocked ||
    newItemBlocked ||
    unusualPriceBlocked ||
    unusualPriceCheckBlocked ||
    packChangeBlocked;
  const reviewWarnings = (view?.reviewFlags ?? []).filter(
    (flag) => flag.trim().length > 0 && !shownBlockers.includes(flag)
  );
  const invoiceWarnings = [
    ...shownBlockers.filter((blocker) => isInvoiceLevelBlocker(blocker) || lineBlockerNeedsManager(blocker)),
    ...reviewWarnings,
  ];

  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-slate-950/80 md:items-center" role="presentation">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={`flex max-h-[92vh] w-full flex-col overflow-hidden border border-slate-800 bg-slate-950 text-slate-100 shadow-2xl ${
          step === 'choose' ? 'max-w-md rounded-t-3xl md:rounded-3xl' : 'h-full max-w-md md:h-auto md:max-h-[92vh] md:rounded-3xl'
        }`}
      >
        <header className="flex items-center gap-3 border-b border-slate-800 px-4 py-3">
          {step !== 'choose' ? (
            <button
              type="button"
              className="min-h-11 min-w-11 rounded-xl text-sm text-slate-300"
              onClick={() => {
                if (step === 'pages' && !view?.draftId) {
                  resetLocal();
                  return;
                }
                onClose();
              }}
            >
              Receive
            </button>
          ) : (
            <span className="w-11" />
          )}
          <h2 id={titleId} className="min-w-0 flex-1 truncate text-center text-base font-bold">
            {step === 'choose' ? 'Scan invoice' : step === 'pages' ? 'Invoice pages' : step === 'scanning' ? 'Scanning invoice' : 'Review invoice'}
          </h2>
          {step === 'review' && view ? (
            <span className="rounded-full bg-emerald-400/15 px-2 py-1 text-xs font-bold text-emerald-300">
              {view.pageCount} {view.pageCount === 1 ? 'page' : 'pages'}
            </span>
          ) : (
            <span className="w-11" />
          )}
        </header>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
          {saveNotice ? (
            <p className="mb-2 w-full rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-100">
              {saveNotice}
            </p>
          ) : null}
          {error ? (
            <p className="rounded-xl border border-amber-800/60 bg-amber-950/40 px-3 py-2 text-sm text-amber-100">{error}</p>
          ) : null}

          {step === 'choose' ? (
            <div className="space-y-3">
              <p className="text-sm text-slate-300">One invoice, up to 8 pages.</p>
              <button
                type="button"
                className="flex min-h-11 w-full items-center gap-3 rounded-2xl border border-slate-800 bg-slate-900 px-3 py-3 text-left"
                onClick={() => cameraRef.current?.click()}
                disabled={preparing}
              >
                <Camera className="h-5 w-5 text-emerald-300" />
                <span>
                  <span className="block text-sm font-bold">Take photo</span>
                  <span className="block text-xs text-slate-400">Shoot page 1, then add the next page</span>
                </span>
              </button>
              <button
                type="button"
                className="flex min-h-11 w-full items-center gap-3 rounded-2xl border border-slate-800 bg-slate-900 px-3 py-3 text-left"
                onClick={() => libraryRef.current?.click()}
                disabled={preparing}
              >
                <ImagePlus className="h-5 w-5 text-emerald-300" />
                <span>
                  <span className="block text-sm font-bold">Choose photos or PDF</span>
                  <span className="block text-xs text-slate-400">Select several pages at once</span>
                </span>
              </button>
              {preparing ? (
                <p className="flex items-center gap-2 text-sm text-emerald-200">
                  <Loader2 className="h-4 w-4 animate-spin" /> Preparing pages…
                </p>
              ) : null}
            </div>
          ) : null}

          {step === 'pages' ? (
            <div className="space-y-3">
              <p className="text-sm text-slate-300">Put pages in paper order. Last page has the totals.</p>
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span className="rounded-full border border-slate-700 px-2 py-1 font-bold text-slate-200">
                  Page {pages.length} of {INVOICE_PAGE_MAX} max
                </span>
                <span>Hold the grip to move</span>
              </div>
              <div className="grid grid-cols-2 gap-3">
                {pages.map((page, index) => (
                  <div
                    key={page.id}
                    className="relative rounded-2xl border border-slate-800 bg-slate-900 p-2"
                    onDragOver={(event) => event.preventDefault()}
                    onDrop={(event) => {
                      event.preventDefault();
                      const from = dragIndex.current;
                      dragIndex.current = null;
                      if (from == null) return;
                      movePage(from, index);
                    }}
                  >
                    {/* Local page previews are data URLs from the phone, not remote images. */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={page.previewUrl} alt={`Page ${index + 1}`} className="h-28 w-full rounded-xl object-cover" />
                    <span className="absolute left-3 top-3 rounded-full bg-slate-950/80 px-2 py-0.5 text-xs font-bold">{index + 1}</span>
                    <button
                      type="button"
                      className="absolute right-3 top-3 flex min-h-11 min-w-11 items-center justify-center rounded-full bg-slate-950/80"
                      aria-label={`Remove page ${index + 1}`}
                      onClick={() => setPages((current) => current.filter((item) => item.id !== page.id))}
                    >
                      <X className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      draggable
                      aria-label={`Move page ${index + 1}`}
                      className="mt-2 flex min-h-11 w-full items-center justify-center gap-1 rounded-xl text-xs text-slate-300"
                      onDragStart={() => {
                        dragIndex.current = index;
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') movePage(index, index - 1);
                        if (event.key === 'ArrowRight' || event.key === 'ArrowDown') movePage(index, index + 1);
                      }}
                    >
                      <GripVertical className="h-4 w-4" />
                      Page {index + 1}
                    </button>
                  </div>
                ))}
                {pages.length < INVOICE_PAGE_MAX ? (
                  <button
                    type="button"
                    className="flex min-h-36 flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-emerald-700/70 text-sm font-bold text-emerald-300"
                    onClick={() => addRef.current?.click()}
                  >
                    <span className="text-2xl leading-none">+</span>
                    Add page
                  </button>
                ) : null}
              </div>
              <p className="text-xs text-slate-500">
                Photos are shrunk on the phone before upload (same prep as single scans). PDFs become one image per page.
              </p>
            </div>
          ) : null}

          {step === 'scanning' ? (
            <div className="space-y-3">
              <div className="rounded-2xl border border-slate-800 bg-slate-900 px-3 py-3">
                <p className="text-[11px] font-bold tracking-wide text-slate-400">READING PAGES</p>
                <p className="text-sm font-bold text-slate-100">
                  {readCount} of {view?.pageCount || pages.length || chips.length} done
                </p>
                <p className="text-xs text-slate-400">About 20 seconds per page</p>
              </div>
              {(chips.length > 0
                ? chips
                : pages.map((_, index) => ({ index: index + 1, status: 'scanning' as const }))
              ).map((chip) => (
                  <div key={chip.index} className="space-y-2 rounded-2xl border border-slate-800 bg-slate-900 px-3 py-3">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-sm font-bold">Page {chip.index}</span>
                      <StatusChip status={chip.status} />
                    </div>
                    {'error' in chip && chip.error ? <p className="text-xs text-rose-200">{chip.error}</p> : null}
                    {chip.status === 'failed' || (chip.status === 'pending' && !localImages.current.has(chip.index)) ? (
                      <div className="flex flex-col gap-2 sm:flex-row">
                        {chip.status === 'failed' && localImages.current.has(chip.index) ? (
                          <Button
                            variant="secondary"
                            className="min-h-11 w-full sm:w-auto sm:flex-1"
                            disabled={working}
                            onClick={() => void reread(chip.index, localImages.current.get(chip.index))}
                          >
                            Retry page
                          </Button>
                        ) : null}
                        <Button
                          variant="secondary"
                          className="min-h-11 w-full sm:w-auto sm:flex-1"
                          disabled={working}
                          onClick={() => {
                            retakeIndex.current = chip.index;
                            retakeRef.current?.click();
                          }}
                        >
                          Take photo
                        </Button>
                        <Button
                          variant="secondary"
                          className="min-h-11 w-full sm:w-auto sm:flex-1"
                          disabled={working}
                          onClick={() => {
                            retakeIndex.current = chip.index;
                            retakeLibraryRef.current?.click();
                          }}
                        >
                          Choose photo
                        </Button>
                      </div>
                    ) : null}
                  </div>
                )
              )}
              {!localImages.current.size && chips.some((chip) => chip.status === 'failed' || chip.status === 'pending') ? (
                <p className="text-xs text-slate-400">The photos are not on this phone anymore. Retake the page that failed.</p>
              ) : null}
            </div>
          ) : null}

          {step === 'review' && view ? (
            <div className="space-y-4">
              {view.duplicateNote ? (
                <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-700/70 bg-emerald-950/40 px-3 py-3 text-sm font-semibold text-emerald-50">
                  <span>{view.duplicateNote}</span>
                  <button type="button" className="min-h-11 shrink-0 font-bold text-emerald-200 underline" disabled={working} onClick={() => void undo()}>
                    Undo
                  </button>
                </div>
              ) : null}
              <SupplierSelect suppliers={suppliers} value={supplierId} onChange={setSupplierId} label="Supplier" />
              {addedSupplierName && supplierId ? (
                <p className="inline-flex min-h-11 items-center rounded-full border border-emerald-500/40 bg-emerald-500/10 px-3 text-xs font-semibold text-emerald-200">
                  {addedSupplierPill(addedSupplierName)}
                </p>
              ) : null}
              {showNewSupplierBanner({ supplierId, vendorName: view.vendorName }) ? (
                <OcrSupplierCreateButton
                  vendorName={view.vendorName}
                  suppliers={suppliers}
                  creating={creatingSupplier}
                  disabled={working}
                  onCreate={() => void addPrintedSupplier()}
                />
              ) : null}
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Invoice # · date</p>
                <p className="mt-1 font-mono text-sm tabular-nums text-slate-100">
                  {view.invoiceNumber || 'Unread invoice #'}
                  {view.invoiceDate ? ` · ${formatInvoiceDeliveryDay(view.invoiceDate) || view.invoiceDate}` : ''}
                </p>
                <div className="mt-2">
                  <InvoiceDateField
                    value={dateDraft}
                    zIndexClass="z-[90]"
                    onChange={(ymd) => {
                      const next = acceptShownInvoiceDate({ dateDraft, dateConfirmed }, ymd);
                      setDateDraft(next.dateDraft);
                      setDateConfirmed(next.dateConfirmed);
                    }}
                  />
                </div>
                {view.invoiceDateNeedsConfirm && !dateConfirmed ? (
                  <div className="mt-2 space-y-2">
                    <p className="text-sm font-semibold text-amber-200">
                      {view.invoiceDateConfirmReason || INVOICE_DATE_WARNING}
                    </p>
                    {useThisDateLabel ? (
                      <button
                        type="button"
                        className="min-h-11 w-full rounded-xl border border-amber-400/60 bg-amber-950/50 px-3 py-2 text-left text-sm font-bold text-amber-50"
                        onClick={() => {
                          const next = acceptShownInvoiceDate({ dateDraft, dateConfirmed });
                          setDateDraft(next.dateDraft);
                          setDateConfirmed(next.dateConfirmed);
                        }}
                      >
                        {useThisDateLabel}
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
              <ReviewSummary
                lines={view.lines}
                edits={lineEdits}
                onOpenCheck={(index) => {
                  setShowAllLines(true);
                  setSheet({ index, fromCheck: true });
                }}
              />
              {(priceJumpList.length > 0 || aboveListAlerts.length > 0 || Object.keys(unusualPriceByReviewIndex).length > 0) ? (
                <div className="w-full space-y-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2">
                  <p className="text-xs font-bold text-amber-100">
                    {[
                      priceJumpList.length > 0
                        ? `⚠ ${priceJumpList.length} price jumps (>${priceJumpThresholdPct}%)`
                        : null,
                      Object.keys(unusualPriceByReviewIndex).length > 0
                        ? `⚠ ${Object.keys(unusualPriceByReviewIndex).length} unusual prices`
                        : null,
                      aboveListAlerts.length > 0 ? `${aboveListAlerts.length} above price list` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                  {priceJumpList.map((jump) => (
                    <p key={`jump-${jump.lineIndex}-${jump.productId}`} className="text-xs text-amber-50">
                      {jump.productName}{' '}
                      {formatCad(jump.priorReceiveCaseCost)} → {formatCad(jump.invoiceCost)} (
                      {jump.changePct >= 0 ? '+' : ''}
                      {jump.changePct.toFixed(1)}%)
                    </p>
                  ))}
                  {aboveListAlerts.map((alert) => (
                    <div
                      key={alert.productId}
                      className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <p className="break-words text-xs text-amber-50">
                        {alert.productName}: {formatCad(alert.invoiceUnitCost)} vs list{' '}
                        {formatCad(alert.listUnitCost)} · overcharge {formatCad(alert.overcharge)}
                      </p>
                      {manager ? (
                        <Button
                          type="button"
                          variant="secondary"
                          className="min-h-10 shrink-0"
                          disabled={creditPendingId === alert.productId}
                          onClick={() => void createAboveListCredit(alert)}
                        >
                          Create credit
                        </Button>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : null}
              {invoiceWarnings.length > 0 ? (
                <ul className="space-y-1 rounded-xl border border-amber-800/50 bg-amber-950/30 px-3 py-2 text-sm text-amber-100">
                  {invoiceWarnings.map((blocker) => (
                    <li key={blocker}>{blocker}</li>
                  ))}
                </ul>
              ) : null}
              <div className="flex gap-2" role="group" aria-label="Filter invoice lines">
                <button
                  type="button"
                  aria-pressed={effectiveLineFilter === 'attention'}
                  className={
                    effectiveLineFilter === 'attention'
                      ? 'min-h-11 rounded-full border border-emerald-400/60 bg-emerald-400/10 px-3 text-xs font-semibold text-emerald-200'
                      : 'min-h-11 rounded-full border border-slate-700 bg-slate-900 px-3 text-xs font-semibold text-slate-300'
                  }
                  onClick={() => setLineFilter('attention')}
                >
                  Needs attention · {attentionCount}
                </button>
                <button
                  type="button"
                  aria-pressed={effectiveLineFilter === 'all'}
                  className={
                    effectiveLineFilter === 'all'
                      ? 'min-h-11 rounded-full border border-emerald-400/60 bg-emerald-400/10 px-3 text-xs font-semibold text-emerald-200'
                      : 'min-h-11 rounded-full border border-slate-700 bg-slate-900 px-3 text-xs font-semibold text-slate-300'
                  }
                  onClick={() => setLineFilter('all')}
                >
                  All lines · {view.lines.length}
                </button>
              </div>
              {effectiveLineFilter === 'attention' && attentionCount === 0 ? (
                <div className="rounded-xl border border-slate-800 bg-slate-900/60 px-3 py-3 text-sm text-slate-200">
                  <p>Nothing needs attention. All lines are matched.</p>
                  <button
                    type="button"
                    className="mt-2 min-h-11 text-sm font-bold text-emerald-300"
                    onClick={() => setLineFilter('all')}
                  >
                    Show all lines
                  </button>
                </div>
              ) : null}
              <ul className="divide-y divide-slate-800 rounded-2xl border border-slate-800">
                {view.lines.map((line, index) => ({ line, index }))
                  .filter(({ index }) => visibleLineIndexSet.has(index))
                  .map(({ line, index }) => {
                    const choice = lineEdits[index];
                    const credited = effectiveDockCredit(line, dockCredit, index);
                    const lineJump = priceJumpByReviewIndex[index];
                    const lineUnusual = unusualPriceByReviewIndex[index];
                    const unusualAcked =
                      lineUnusual != null && unusualPriceCheckedKey[index] === unusualPriceAckKey(index);
                    const supplierLabel = suppliers.find((row) => row.id === supplierId)?.name ?? '';
                    const facts = factsForLine(line, choice);
                    const pill = receiveLinePill(facts);
                    const checkIndexes = reviewCheckIndexes(view.lines, lineEdits);
                    const checkAt = checkIndexes.indexOf(index);
                    const fromCheck = sheet?.fromCheck === true && sheet.index === index;
                    return (
                      <li
                        key={`${line.name}-${index}`}
                        ref={(node) => {
                          if (node) lineRefs.current.set(index, node);
                          else lineRefs.current.delete(index);
                        }}
                        className="px-3 py-2"
                      >
                        <div className="flex items-baseline justify-between gap-3">
                          <span className="min-w-0 truncate font-medium">{line.name}</span>
                          <span className="font-mono text-sm tabular-nums">{money(shownLineTotal(line))}</span>
                        </div>
                        <p className="text-xs text-slate-400">
                          {line.page ? `p${line.page}` : 'p?'}
                          {line.quantity != null && line.unitCost != null
                            ? ` · ${line.quantity} ${line.unit} × ${money(line.unitCost)}`
                            : ''}
                        </p>
                        <div className="flex flex-wrap items-center gap-2">
                          <ReceiveLineProductMatch
                          productName={
                            choice?.createNew
                              ? null
                              : choice?.productPicked
                                ? (choice.productName ?? null)
                                : (line.productName ?? null)
                          }
                          invoiceItemName={line.name}
                          supplierName={supplierLabel}
                          supplierSaved={Boolean(supplierId)}
                          pickerOpen={sheet?.index === index}
                          remember={choice?.remember !== false}
                          createNew={
                            choice?.productPicked !== true &&
                            (choice?.createNew === true ||
                              (choice?.createNew !== false && line.createNew === true))
                          }
                          showRemember={false}
                          presentation="sheet"
                          pill={pill}
                          onClose={() => setSheet(null)}
                          checkStep={
                            fromCheck
                              ? {
                                  label: `${checkAt + 1} of ${checkIndexes.length}`,
                                  prevDisabled: checkAt <= 0,
                                  nextDisabled: checkAt < 0 || checkAt >= checkIndexes.length - 1,
                                  onPrev: () => {
                                    const prev = checkIndexes[checkAt - 1];
                                    if (prev !== undefined) setSheet({ index: prev, fromCheck: true });
                                  },
                                  onNext: () => {
                                    const next = checkIndexes[checkAt + 1];
                                    if (next !== undefined) setSheet({ index: next, fromCheck: true });
                                  },
                                }
                              : null
                          }
                          onPick={(product) => {
                            setLineEdits((current) => ({
                              ...current,
                              [index]: {
                                productId: product.id,
                                productName: product.name,
                                productPicked: true,
                                remember: current[index]?.remember !== false,
                                unlink: false,
                                createNew: false,
                                pickerOpen: false,
                              },
                            }));
                            setSheet(null);
                          }}
                          onCreateNew={() => {
                            setLineEdits((current) => ({
                              ...current,
                              [index]: {
                                productPicked: false,
                                remember: true,
                                unlink: current[index]?.unlink === true,
                                createNew: true,
                                pickerOpen: false,
                              },
                            }));
                            setSheet(null);
                          }}
                          onChange={() => setSheet({ index, fromCheck: false })}
                          onMatchExisting={() => {
                            rememberView(
                              view
                                ? {
                                    ...view,
                                    lines: view.lines.map((row, rowIndex) =>
                                      rowIndex === index ? { ...row, createNew: false } : row
                                    ),
                                  }
                                : view
                            );
                            setLineEdits((current) => ({
                              ...current,
                              [index]: {
                                ...current[index],
                                createNew: false,
                                pickerOpen: true,
                              },
                            }));
                            setSheet({ index, fromCheck: false });
                          }}
                          onUnlink={() =>
                            setLineEdits((current) => ({
                              ...current,
                              [index]: {
                                unlink: true,
                                productPicked: false,
                                remember: false,
                                createNew: false,
                                pickerOpen: true,
                              },
                            }))
                          }
                          onRemember={(value) =>
                            setLineEdits((current) => ({
                              ...current,
                              [index]: { ...(current[index] ?? {}), remember: value },
                            }))
                          }
                          watchCatalog={choice?.createNew === true || line.createNew === true}
                          onMatchCheck={(status) => noteMatchCheck(index, status)}
                          lineQuantityUnit={choice?.lineQuantityUnit ?? line.unit}
                          lineQuantityUnitLowConfidence={
                            line.unitInvalid || choice?.lineQuantityUnitLowConfidence === true
                          }
                          unitOptions={unitOptions}
                          onLineQuantityUnit={(abbrev) =>
                            setLineEdits((current) => ({
                              ...current,
                              [index]: {
                                ...(current[index] ?? {}),
                                lineQuantityUnit: abbrev,
                                lineQuantityUnitLowConfidence: false,
                              },
                            }))
                          }
                        />
                          {lineJump ? (
                            <span
                              className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold tabular-nums ${
                                lineJump.changePct >= 0
                                  ? 'bg-rose-500/20 text-rose-200'
                                  : 'bg-emerald-500/20 text-emerald-200'
                              }`}
                            >
                              {lineJump.changePct >= 0 ? '+' : ''}
                              {lineJump.changePct.toFixed(1)}% (was{' '}
                              {formatCad(lineJump.priorReceiveCaseCost)})
                            </span>
                          ) : null}
                          {lineUnusual ? (
                            <span
                              className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold tabular-nums ${
                                lineUnusual.pctChange >= 0
                                  ? 'bg-rose-500/20 text-rose-200'
                                  : 'bg-emerald-500/20 text-emerald-200'
                              }`}
                            >
                              {lineUnusual.pctChange >= 0 ? '+' : ''}
                              {lineUnusual.pctChange.toFixed(1)}%
                            </span>
                          ) : null}
                        </div>
                        {(() => {
                          const mismatch = linePackSizeMismatch(line, choice, packChangeFlags[index]);
                          if (!mismatch) return null;
                          return (
                            <div className="mt-2 space-y-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2">
                              <p className="text-xs text-amber-50">
                                {`Invoice pack (${mismatch.incomingPackSize}) differs from saved pack (${mismatch.savedPackSize}). Choose how to receive:`}
                              </p>
                              <div className="flex flex-wrap gap-2">
                                <button
                                  type="button"
                                  className="min-h-11 rounded-xl border border-slate-600 bg-slate-950 px-3 text-xs font-semibold text-slate-100"
                                  onClick={() =>
                                    setPackChangeChoices((current) => ({ ...current, [index]: 'keep_saved' }))
                                  }
                                >
                                  Keep saved pack
                                </button>
                                <button
                                  type="button"
                                  className="min-h-11 rounded-xl border border-slate-600 bg-slate-950 px-3 text-xs font-semibold text-slate-100"
                                  onClick={() =>
                                    setPackChangeChoices((current) => ({ ...current, [index]: 'update_pack' }))
                                  }
                                >
                                  Update pack
                                </button>
                              </div>
                              {packChangeChoices[index] ? (
                                <p className="text-xs text-emerald-200">
                                  {packChangeChoices[index] === 'keep_saved'
                                    ? 'Keeping the saved pack.'
                                    : 'Updating the catalog pack.'}
                                </p>
                              ) : null}
                            </div>
                          );
                        })()}
                        {lineUnusual ? (
                          <div className="mt-2 space-y-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2">
                            <p className="text-xs text-amber-50">
                              Unusual price: usual {formatCad(lineUnusual.usual)} → invoice{' '}
                              {formatCad(lineUnusual.invoice)} ({lineUnusual.pctChange >= 0 ? '+' : ''}
                              {lineUnusual.pctChange.toFixed(1)}%)
                              {lineUnusual.basis === 'per lb' ? ' [per lb]' : ''}
                            </p>
                            <label className="flex min-h-11 items-center gap-2 text-sm font-semibold text-amber-50">
                              <input
                                type="checkbox"
                                checked={unusualAcked}
                                onChange={(event) => {
                                  const checked = event.target.checked;
                                  setUnusualPriceCheckedKey((current) => {
                                    const next = { ...current };
                                    if (checked) next[index] = unusualPriceAckKey(index);
                                    else delete next[index];
                                    return next;
                                  });
                                }}
                              />
                              Price checked
                            </label>
                          </div>
                        ) : null}
                        {line.suspectedPrice && choice?.notStocked !== true ? (
                          <label className="mt-2 block text-[11px] font-bold uppercase tracking-wider text-slate-400">
                            Unit price
                            <input
                              inputMode="decimal"
                              aria-label={`Unit price for ${line.name}`}
                              value={choice?.unitCost ?? line.unitCost ?? ''}
                              onChange={(event) => {
                                const cost = Number(event.target.value);
                                const priced = Number.isFinite(cost) && cost > 0 ? cost : undefined;
                                rememberView(
                                  view
                                    ? {
                                        ...view,
                                        lines: view.lines.map((row, rowIndex) =>
                                          rowIndex === index
                                            ? {
                                                ...row,
                                                unitCost: priced ?? row.unitCost,
                                                lineTotalMismatch: priced != null ? false : row.lineTotalMismatch,
                                              }
                                            : row
                                        ),
                                      }
                                    : view
                                );
                                setLineEdits((current) => ({
                                  ...current,
                                  [index]: {
                                    ...(current[index] ?? {}),
                                    unitCost: priced,
                                    notStocked: priced != null ? false : current[index]?.notStocked,
                                  },
                                }));
                              }}
                              className="mt-1 min-h-11 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-sm font-semibold normal-case tracking-normal text-slate-100"
                            />
                          </label>
                        ) : null}
                        {manager && line.suspectedPrice ? (
                          <div className="mt-2 space-y-2 rounded-xl border border-slate-800 bg-slate-900/60 p-3">
                            <label className="flex min-h-11 items-center gap-2 text-sm font-semibold text-slate-100">
                              <input
                                type="checkbox"
                                checked={choice?.notStocked === true}
                                onChange={(event) => {
                                  const checked = event.target.checked;
                                  setLineEdits((current) => ({
                                    ...current,
                                    [index]: {
                                      ...(current[index] ?? {}),
                                      notStocked: checked,
                                      createNew: checked ? false : current[index]?.createNew,
                                      productPicked: checked ? false : current[index]?.productPicked,
                                    },
                                  }));
                                }}
                              />
                              Not stocked
                            </label>
                            {choice?.notStocked === true ? (
                              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400">
                                Reason
                                <textarea
                                  aria-label={`Not stocked reason for ${line.name}`}
                                  value={choice.notStockedReason ?? ''}
                                  maxLength={500}
                                  rows={2}
                                  onChange={(event) => {
                                    const notStockedReason = event.target.value;
                                    setLineEdits((current) => ({
                                      ...current,
                                      [index]: { ...(current[index] ?? {}), notStocked: true, notStockedReason },
                                    }));
                                  }}
                                  className="mt-1 min-h-16 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-normal normal-case tracking-normal text-slate-100"
                                />
                                <span className="mt-1 block font-normal normal-case tracking-normal text-slate-500">
                                  3-500 characters
                                </span>
                              </label>
                            ) : null}
                          </div>
                        ) : null}
                        {choice?.createNew !== false &&
                        choice?.productPicked !== true &&
                        (choice?.createNew === true || line.createNew === true) &&
                        choice?.notStocked !== true &&
                        !credited ? (
                          <NewSupplierLineFields
                            line={line}
                            onChange={(next) => {
                              rememberView(
                                view
                                  ? {
                                      ...view,
                                      lines: view.lines.map((row, rowIndex) => (rowIndex === index ? next : row)),
                                    }
                                  : view
                              );
                              setLineEdits((current) => ({
                                ...current,
                                [index]: {
                                  ...(current[index] ?? {}),
                                  createNew: true,
                                  remember: current[index]?.remember !== false,
                                  retailPrice: next.retailPrice,
                                  packUnit: next.packUnit,
                                  shelfLifeDays: next.shelfLifeDays,
                                  department: clerkDepartmentForCreateNew(next.department, next.departmentAssumed),
                                  unitCost: next.unitCost,
                                },
                              }));
                            }}
                          />
                        ) : null}
                        <div className="mt-2 flex min-h-11 items-center justify-between gap-3 border-t border-slate-800/70 pt-1">
                          <button
                            type="button"
                            aria-pressed={credited}
                            disabled={working}
                            onClick={() => {
                              setDockCredit((current) => {
                                const next = { ...current };
                                if (effectiveDockCredit(line, current, index)) {
                                  if (line.not_received === true) {
                                    next[index] = false;
                                  } else {
                                    delete next[index];
                                  }
                                } else {
                                  next[index] = true;
                                }
                                return next;
                              });
                            }}
                            className={
                              credited
                                ? 'inline-flex min-h-11 min-w-[104px] items-center justify-center gap-1.5 rounded-full border border-amber-400 bg-amber-400 px-5 text-sm font-bold text-slate-950'
                                : 'inline-flex min-h-11 min-w-[104px] items-center justify-center gap-1.5 rounded-full border border-slate-700 bg-slate-800/70 px-5 text-sm font-semibold text-slate-300'
                            }
                          >
                            {credited ? <Check className="h-4 w-4 shrink-0" aria-hidden /> : null}
                            Credit
                          </button>
                        </div>
                        {credited ? (
                          <p className="mt-1 text-xs text-amber-200">
                            Skips stock ·{' '}
                            {formatCad(
                              (line.quantity ?? 0) *
                                (choice?.unitCost ?? line.unitCost ?? 0)
                            )}{' '}
                            vendor credit on confirm
                          </p>
                        ) : null}
                      </li>
                    );
                  })}
              </ul>
              {effectiveLineFilter === 'all' && view.lines.length > 3 && !showAllLines ? (
                <button type="button" className="min-h-11 text-sm font-bold text-slate-200" onClick={() => setShowAllLines(true)}>
                  + {view.lines.length - 3} more lines
                </button>
              ) : null}
              <div className="rounded-2xl border border-slate-800 bg-slate-900 px-3 py-3 text-sm">
                <p className="text-[11px] font-bold tracking-wide text-slate-400">
                  {view.totalsFromPage ? `TOTALS · FROM PAGE ${view.totalsFromPage}` : 'TOTALS'}
                </p>
                <TotalRow label="Subtotal (pre-tax)" value={view.printedSubtotal} />
                <TotalRow label="HST" value={view.printedHst} />
                <TotalRow label="PST" value={view.printedPst} />
                <div className="mt-1 flex justify-between font-bold">
                  <span>Invoice total</span>
                  <span className="font-mono tabular-nums">{money(invoiceTotal(view))}</span>
                </div>
              </div>
              {showOverride ? (
                <label className="flex min-h-12 cursor-pointer items-start gap-3 rounded-2xl border border-amber-500/40 bg-amber-950/40 p-4 text-xs text-amber-100">
                  <input
                    type="checkbox"
                    checked={managerApproved}
                    onChange={(event) => setManagerApproved(event.target.checked)}
                    className="mt-1 h-5 w-5 rounded border-amber-400"
                  />
                  <ManagerApprovalText lines={view.lines} />
                </label>
              ) : null}
              {clerkBlocked ? (
                <p className="rounded-2xl border border-rose-900/50 bg-rose-950/30 px-4 py-3 text-xs text-rose-200">
                  {clerkManagerReviewCopy({ lines: view.lines, blockers: view.blockers })}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>

        <footer className="border-t border-slate-800 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          {step === 'review' && dateBlocksConfirm ? (
            <p className="mb-2 text-sm font-semibold text-amber-200">{PICK_INVOICE_DATE_TO_CONFIRM}</p>
          ) : null}
          {step === 'review' && signoff && manager ? (
            <label className="mb-2 block text-xs font-semibold text-amber-100">
              Price override audit note
              <textarea
                value={priceOverrideAuditNote}
                onChange={(event) => setPriceOverrideAuditNote(event.target.value)}
                maxLength={500}
                rows={3}
                className="mt-1 min-h-20 w-full rounded-xl border border-amber-400/60 bg-slate-950 px-3 py-2 text-sm font-normal text-slate-100"
                aria-label="Price override audit note"
                placeholder="Why this cost is accepted"
              />
              <span className="mt-1 block font-normal text-amber-200/80">3-500 characters</span>
            </label>
          ) : null}
          {step === 'review' && unusualPriceCheckStatus === 'error' ? (
            <button
              type="button"
              className="mb-2 min-h-11 w-full rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-left text-xs font-semibold text-amber-100"
              onClick={() => setUnusualPriceRetryNonce((current) => current + 1)}
            >
              Price check unavailable — retry
            </button>
          ) : null}
          {step === 'review' ? (
            confirmBlocked || !supplierId ? (
              <button
                type="button"
                className="mb-2 min-h-11 w-full rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-left text-xs font-semibold text-amber-100"
                onClick={() => {
                  setLineFilter('attention');
                  const first = attentionIndexes[0];
                  if (first !== undefined) lineRefs.current.get(first)?.scrollIntoView({ block: 'center' });
                }}
              >
                {reviewBlockedStatus(
                  [
                    !supplierId ? 'Add or select a supplier to confirm' : '',
                    priceBlocked ? 'Enter a unit price on each Check line' : '',
                    unresolvedCatalog ? '1 Check line' : '',
                    unusualPriceCheckStatus === 'pending' ? 'Checking unusual prices' : '',
                    unusualPriceCheckStatus === 'error' ? 'Price check unavailable — retry' : '',
                    unusualPriceBlocked
                      ? `${unusualPriceUnackedCount} unusual price${unusualPriceUnackedCount === 1 ? '' : 's'} need Price checked`
                      : '',
                    attentionCount > 0 && !unresolvedCatalog && !priceBlocked
                      ? `${attentionCount} line${attentionCount === 1 ? '' : 's'} still need attention`
                      : '',
                  ].filter(Boolean)
                )}
              </button>
            ) : (
              <p className="mb-2 w-full rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-100">
                {reviewReadyStatus(reviewCounts(view?.lines.map((line, index) => factsForLine(line, lineEdits[index])) ?? []))}
              </p>
            )
          ) : null}
          {(step === 'review' || step === 'scanning') &&
          view?.draftId &&
          (onSaveForLater || onScanAnother) ? (
            <div className="mb-2 flex gap-2">
              {onSaveForLater ? (
                <Button
                  variant="secondary"
                  className="min-h-11 flex-1"
                  onClick={() => void persistDraftThen(() => onSaveForLater(view.draftId))}
                >
                  {manager ? 'Save for later' : 'Save for manager review'}
                </Button>
              ) : null}
              {onScanAnother ? (
                <Button
                  variant="secondary"
                  className="min-h-11 flex-1"
                  onClick={() => void persistDraftThen(() => onScanAnother(view.draftId))}
                >
                  Save & scan another
                </Button>
              ) : null}
            </div>
          ) : null}
          {step === 'review' && !canPost ? (
            <p className="mb-2 text-xs text-slate-300">
              Waiting for manager review — stock posts after a manager confirms.
            </p>
          ) : null}
          <div className="flex gap-2">
            {step === 'choose' ? (
              <Button variant="secondary" className="w-full" onClick={onClose}>
                Cancel
              </Button>
            ) : null}
            {step === 'pages' ? (
              <>
                <Button
                  className="flex-1 bg-emerald-400 text-slate-950 hover:bg-emerald-300"
                  disabled={pages.length === 0 || preparing || working}
                  onClick={() => void startScan()}
                >
                  {working ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                  Scan invoice · {pages.length} {pages.length === 1 ? 'page' : 'pages'}
                </Button>
                <Button variant="secondary" disabled={working} onClick={resetLocal}>
                  Discard pages
                </Button>
              </>
            ) : null}
            {step === 'scanning' ? (
              <>
                {continuable.length > 0 ? (
                  <Button
                    className="flex-1 bg-emerald-400 text-slate-950 hover:bg-emerald-300"
                    disabled={working || continueWaitMs > 0}
                    onClick={() => void continueScan()}
                  >
                    {continueWaitMs > 0
                      ? `Continue in ${Math.ceil(continueWaitMs / 1000)}s`
                      : `Continue scan · ${continuable.length} ${continuable.length === 1 ? 'page' : 'pages'}`}
                  </Button>
                ) : null}
                {canPost ? (
                  <Button
                    variant="secondary"
                    className={continuable.length > 0 ? '' : 'w-full'}
                    disabled={working}
                    onClick={() => void discardScan()}
                  >
                    Discard scan
                  </Button>
                ) : null}
              </>
            ) : null}
            {step === 'review' ? (
              <>
                {canPost ? (
                  <Button variant="secondary" className="min-h-11" disabled={working} onClick={() => void discardScan()}>
                    Discard scan
                  </Button>
                ) : null}
                {canPost ? (
                <Button
                  className="flex-1 min-h-11 bg-emerald-400 text-slate-950 hover:bg-emerald-300"
                  disabled={!supplierId || working || hardBlock || view?.status !== 'ready' || confirmBlocked}
                  title={
                    clerkBlocked
                      ? CLERK_MANAGER_REASON
                      : priceBlocked
                        ? 'Enter a unit price on each Check line'
                        : unresolvedCatalog
                          ? 'Match catalog items or choose Create new item on every line'
                          : undefined
                  }
                  onClick={() => void confirm()}
                >
                  {working ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  Confirm invoice
                </Button>
                ) : null}
              </>
            ) : null}
          </div>
        </footer>

        <input
          ref={cameraRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(event) => {
            const files = event.target.files;
            if (files) void ingestFiles(files);
            event.target.value = '';
          }}
        />
        <input
          ref={libraryRef}
          type="file"
          accept="image/*,application/pdf"
          multiple
          className="hidden"
          onChange={(event) => {
            const files = event.target.files;
            if (files) void ingestFiles(files);
            event.target.value = '';
          }}
        />
        <input
          ref={addRef}
          type="file"
          accept="image/*,application/pdf"
          className="hidden"
          onChange={(event) => {
            const files = event.target.files;
            if (files) void ingestFiles(files);
            event.target.value = '';
          }}
        />
        <input
          ref={retakeRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={onReplaceFailedPage}
        />
        <input
          ref={retakeLibraryRef}
          type="file"
          accept="image/*,application/pdf"
          className="hidden"
          onChange={onReplaceFailedPage}
        />
      </div>
    </div>
  );
}

function ManagerApprovalText({ lines }: { lines: ReviewLine[] }) {
  const text = managerApprovalLabel({ lines });
  if (!text.startsWith('Manager approval:')) return <span>{text}</span>;
  const detail = text.slice('Manager approval:'.length).trimStart();
  return (
    <span>
      <span className="font-bold text-amber-200">Manager approval: </span>
      {detail}
    </span>
  );
}

function StatusChip({ status }: { status: InvoicePageStatus }) {
  const tone =
    status === 'read'
      ? 'bg-emerald-400/15 text-emerald-300'
      : status === 'failed'
        ? 'bg-rose-500/15 text-rose-300'
        : status === 'scanning'
          ? 'bg-sky-500/15 text-sky-300'
          : 'bg-slate-800 text-slate-300';
  const label = status === 'read' ? 'Read' : status === 'failed' ? 'Failed' : status === 'scanning' ? 'Scanning…' : 'Waiting';
  return <span className={`rounded-full px-2 py-1 text-xs font-bold ${tone}`}>{label}</span>;
}

function TotalRow({ label, value }: { label: string; value: number | undefined }) {
  if (typeof value !== 'number') return null;
  return (
    <div className="flex justify-between text-slate-300">
      <span>{label}</span>
      <span className="font-mono tabular-nums">{money(value)}</span>
    </div>
  );
}

function flag(value: unknown): boolean {
  return value === true;
}

function factsForLine(line: ReviewLine, choice: InvoiceMatchChoice | undefined): ReceiveLineFacts {
  const createNew =
    choice?.notStocked !== true &&
    choice?.productPicked !== true &&
    (choice?.createNew === true || (choice?.createNew !== false && line.createNew === true));
  const picked = choice?.productPicked === true && Boolean(choice.productId?.trim());
  const productId = createNew ? '' : picked ? choice?.productId : line.productId;
  const unitCost = typeof choice?.unitCost === 'number' ? choice.unitCost : line.unitCost;
  return {
    name: line.name,
    quantity: line.quantity,
    unitCost,
    printedTotal: line.printedTotal,
    quantityUnreadable: line.quantityUnreadable,
    costUnreadable: line.costUnreadable,
    nameUnreadable: line.nameUnreadable,
    unitInvalid: line.unitInvalid,
    lineTotalMismatch: unitCost != null && unitCost > 0 ? false : line.lineTotalMismatch,
    departmentAssumed: line.departmentAssumed,
    requiresApproval: line.requiresApproval,
    fuzzyAmbiguous: picked || createNew ? false : line.fuzzyAmbiguous,
    matchSource: picked || createNew ? null : line.matchSource,
    matchPrintedValue: picked || createNew ? null : line.matchPrintedValue,
    productId,
    createNew,
    notStocked: choice?.notStocked === true,
    notStockedReason: choice?.notStockedReason,
  };
}

function lineStillNeedsCatalog(line: ReviewLine, choice: InvoiceMatchChoice | undefined): boolean {
  if (lineSkipsCatalogResolution(factsForLine(line, choice))) return false;
  return lineUnresolvedForReceive(line.productId, choice);
}

function reviewCheckIndexes(lines: ReviewLine[], edits: Record<number, InvoiceMatchChoice>): number[] {
  return lines.flatMap((line, index) => (lineNeedsCheck(factsForLine(line, edits[index])) ? [index] : []));
}

function ReviewSummary({
  lines,
  edits,
  onOpenCheck,
}: {
  lines: ReviewLine[];
  edits: Record<number, InvoiceMatchChoice>;
  onOpenCheck: (index: number) => void;
}) {
  const counts = reviewCounts(lines.map((line, index) => factsForLine(line, edits[index])));
  const firstCheck = reviewCheckIndexes(lines, edits)[0];
  const checkLabel = `Check ${counts.check}`;
  return (
    <p className="rounded-full border border-slate-700 bg-slate-900 px-3 py-2 text-sm font-semibold text-slate-100">
      {`Matched ${counts.matched} · `}
      {counts.check > 0 && firstCheck !== undefined ? (
        <button type="button" className="min-h-11 font-semibold underline" onClick={() => onOpenCheck(firstCheck)}>
          {checkLabel}
        </button>
      ) : (
        checkLabel
      )}
      {` · New ${counts.created}`}
      {counts.notStocked > 0 ? ` · Not stocked ${counts.notStocked}` : ''}
    </p>
  );
}

function reviewToPreset(line: ReviewLine, supplierName: string): NewSupplierPresetLine {
  return {
    product_id: line.productId,
    create_new: line.createNew,
    line_name: line.name,
    name: line.name,
    pack: line.casePackSize,
    case_pack_size: line.casePackSize,
    unit_cost: line.unitCost,
    department: line.department,
    department_assumed: line.departmentAssumed,
    supplier: supplierName,
  };
}

function presetToReview(line: ReviewLine, preset: NewSupplierPresetLine): ReviewLine {
  const name = preset.line_name?.trim() || line.name;
  return {
    ...line,
    name,
    unitCost: typeof preset.unit_cost === 'number' ? preset.unit_cost : line.unitCost,
    casePackSize: typeof preset.case_pack_size === 'number' ? preset.case_pack_size : line.casePackSize,
    department: preset.department ?? undefined,
    departmentAssumed: preset.create_new === true ? true : preset.department_assumed === true,
    createNew: preset.create_new === true,
    productId: preset.create_new === true ? null : line.productId,
    packUnit: line.packUnit ?? packUnitChoiceFromMeasure(line.unit),
  };
}

function seedCreateNewEdits(lines: ReviewLine[]): Record<number, InvoiceMatchChoice> {
  const edits: Record<number, InvoiceMatchChoice> = {};
  lines.forEach((line, index) => {
    if (line.createNew !== true) return;
    edits[index] = {
      createNew: true,
      remember: true,
      productPicked: false,
      retailPrice: line.retailPrice,
      packUnit: line.packUnit,
      shelfLifeDays: line.shelfLifeDays,
      department: clerkDepartmentForCreateNew(line.department, line.departmentAssumed),
      unitCost: line.unitCost,
    };
  });
  return edits;
}

function newSupplierLineResolutions(
  lines: ReviewLine[],
  edits: Record<number, InvoiceMatchChoice>,
  knownDepartmentCodes: ReadonlySet<string>
) {
  return lines.flatMap((line, index) => {
    const choice = edits[index];
    if (choice?.notStocked === true) return [];
    if (choice?.createNew === false || choice?.productPicked === true) return [];
    if (isNonStockCreditLine(factsForLine(line, choice))) return [];
    if (choice?.createNew !== true && line.createNew !== true) return [];
    const department = receivingDepartmentCode(line.department, knownDepartmentCodes);
    return [
      {
        index,
        line_name: line.name,
        create_new: true as const,
        remember: choice?.remember !== false,
        ...(department && line.departmentAssumed !== true ? { department } : {}),
        ...(typeof line.unitCost === 'number' ? { unit_cost: line.unitCost } : {}),
        ...(typeof line.casePackSize === 'number' && line.casePackSize > 0
          ? { case_pack_size: line.casePackSize }
          : {}),
        ...(typeof line.retailPrice === 'number' ? { retail_price: line.retailPrice } : {}),
        ...(line.packUnit?.trim() ? { pack_unit: line.packUnit.trim() } : {}),
        ...(typeof line.shelfLifeDays === 'number' ? { shelf_life_days: line.shelfLifeDays } : {}),
      },
    ];
  });
}

function effectiveDockCredit(
  line: ReviewLine,
  dockCredit: Record<number, boolean>,
  index: number
): boolean {
  if (Object.hasOwn(dockCredit, index)) return dockCredit[index] === true;
  return line.not_received === true;
}

function mergeDockCreditIntoLines(
  mergedLines: Array<{ index: number; not_received?: boolean }>,
  lines: ReviewLine[],
  dockCredit: Record<number, boolean>
): Array<{ index: number; not_received?: boolean }> {
  const byIndex = new Map(mergedLines.map((line) => [line.index, { ...line }]));
  lines.forEach((line, index) => {
    const stored = line.not_received === true;
    const effective = effectiveDockCredit(line, dockCredit, index);
    if (effective === stored) return;
    const current = byIndex.get(index) ?? { index };
    byIndex.set(index, { ...current, index, not_received: effective });
  });
  return [...byIndex.values()].sort((a, b) => a.index - b.index);
}

function mergeLineResolutions<T extends { index: number }>(base: readonly T[], extra: readonly T[]): T[] {
  const byIndex = new Map<number, T>();
  for (const line of base) byIndex.set(line.index, { ...line });
  for (const line of extra) {
    const current = byIndex.get(line.index);
    byIndex.set(line.index, current ? { ...current, ...line } : { ...line });
  }
  return [...byIndex.values()].sort((a, b) => a.index - b.index);
}

function NewSupplierLineFields({
  line,
  onChange,
}: {
  line: ReviewLine;
  onChange: (next: ReviewLine) => void;
}) {
  const departmentOptions = useDepartmentOptions();
  const knownDepartmentCodes = React.useMemo(
    () => new Set(departmentOptions.map((row) => row.code)),
    [departmentOptions]
  );
  const [shelfLifeOpen, setShelfLifeOpen] = useState(typeof line.shelfLifeDays === 'number');
  const marginHint = newItemMarginHint(line.unitCost);
  const packUnit = packUnitChoiceFromMeasure(line.packUnit ?? line.unit);
  return (
    <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
      <label className="col-span-2 text-[11px] font-bold uppercase tracking-wider text-slate-400 sm:col-span-3">
        Item name
        <input
          value={line.name}
          onChange={(event) => onChange({ ...line, name: event.target.value })}
          className="mt-1 min-h-11 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-sm font-semibold normal-case tracking-normal text-slate-100"
        />
      </label>
      <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
        Department
        <select
          value={line.departmentAssumed ? '' : (line.department ?? '')}
          onChange={(event) => {
            const department = receivingDepartmentCode(event.target.value, knownDepartmentCodes);
            onChange({
              ...line,
              department: department ?? undefined,
              departmentAssumed: department == null,
            });
          }}
          className="mt-1 min-h-11 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-sm font-semibold normal-case tracking-normal text-slate-100"
        >
          <option value="">Pick department</option>
          {departmentOptions.map((row) => (
            <option key={row.code} value={row.code}>
              {row.name}
            </option>
          ))}
        </select>
      </label>
      <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
        Shelf price
        <input
          inputMode="decimal"
          value={line.retailPrice ?? ''}
          onChange={(event) => {
            const price = Number(event.target.value);
            onChange({
              ...line,
              retailPrice: Number.isFinite(price) && price >= 0 ? price : undefined,
            });
          }}
          className="mt-1 min-h-11 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-sm font-semibold normal-case tracking-normal text-slate-100"
        />
        {marginHint ? (
          <span className="mt-1 block font-normal normal-case tracking-normal text-slate-500">{marginHint}</span>
        ) : null}
      </label>
      <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
        Pack size & unit
        <span className="mt-1 flex gap-2">
          <input
            inputMode="decimal"
            value={line.casePackSize ?? ''}
            onChange={(event) => {
              const pack = Number(event.target.value);
              onChange({ ...line, casePackSize: Number.isFinite(pack) && pack > 0 ? pack : undefined });
            }}
            className="min-h-11 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-sm font-semibold normal-case tracking-normal text-slate-100"
          />
          <select
            value={packUnit}
            onChange={(event) => onChange({ ...line, packUnit: event.target.value })}
            className="min-h-11 w-[4.5rem] shrink-0 rounded-xl border border-slate-700 bg-slate-950 px-2 text-sm font-semibold normal-case tracking-normal text-slate-100"
          >
            {NEW_ITEM_PACK_UNITS.map((unit) => (
              <option key={unit} value={unit}>
                {unit}
              </option>
            ))}
          </select>
        </span>
      </label>
      <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
        Unit cost
        <input
          inputMode="decimal"
          value={line.unitCost ?? ''}
          onChange={(event) => {
            const cost = Number(event.target.value);
            onChange({ ...line, unitCost: Number.isFinite(cost) && cost >= 0 ? cost : undefined });
          }}
          className="mt-1 min-h-11 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-sm font-semibold normal-case tracking-normal text-slate-100"
        />
      </label>
      <div className="col-span-2 flex flex-wrap items-center gap-3 sm:col-span-3">
        {shelfLifeOpen ? (
          <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
            Shelf life (days)
            <input
              inputMode="numeric"
              value={line.shelfLifeDays ?? ''}
              onChange={(event) => {
                const days = Number(event.target.value);
                onChange({
                  ...line,
                  shelfLifeDays:
                    Number.isInteger(days) && days >= 1 && days <= 365 ? days : undefined,
                });
              }}
              className="mt-1 min-h-11 w-28 rounded-xl border border-slate-700 bg-slate-950 px-3 text-sm font-semibold normal-case tracking-normal text-slate-100"
            />
          </label>
        ) : (
          <button
            type="button"
            className="min-h-11 text-xs font-semibold text-slate-300"
            onClick={() => setShelfLifeOpen(true)}
          >
            + Add shelf life (days)
          </button>
        )}
        <p className="text-xs font-semibold text-emerald-200">✓ Saves supplier alias</p>
      </div>
    </div>
  );
}

function money(value: number | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return formatCad(value);
}

function shownLineTotal(line: ReviewLine): number | undefined {
  if (
    line.lineTotalMismatch !== true &&
    typeof line.quantity === 'number' &&
    typeof line.unitCost === 'number' &&
    Number.isFinite(line.quantity) &&
    Number.isFinite(line.unitCost)
  ) {
    return Number((line.quantity * line.unitCost).toFixed(2));
  }
  return line.totalCost;
}

function invoiceTotal(view: ScanView): number | undefined {
  const lineAmounts = view.lines.map((line) => shownLineTotal(line));
  const hasLine = lineAmounts.some((amount) => typeof amount === 'number' && Number.isFinite(amount));
  const hasPrinted = typeof view.printedSubtotal === 'number' && view.printedSubtotal > 0;
  if (!hasPrinted && !hasLine) return undefined;
  return selectInvoiceHeaderTotal({
    printedSubtotal: view.printedSubtotal,
    lineAmounts,
  });
}

function linePackSizeMismatch(
  line: ReviewLine,
  choice: InvoiceMatchChoice | undefined,
  flagged?: { savedPackSize: number; incomingPackSize: number }
): { savedPackSize: number; incomingPackSize: number } | null {
  if (choice?.createNew === true || line.createNew === true) return null;
  const productId = choice?.productPicked ? choice.productId : line.productId;
  if (!productId) return flagged ?? null;
  const unit = (choice?.lineQuantityUnit ?? line.unit).trim().toLowerCase();
  if (unit === 'lb' || unit === 'lbs' || unit === 'kg') return null;
  if (flagged) return flagged;
  const incoming = line.casePackSize;
  const saved = line.savedPackSize;
  if (typeof incoming !== 'number' || !(incoming > 0)) return null;
  if (typeof saved !== 'number' || !(saved > 0)) return null;
  if (Math.abs(incoming - saved) <= 0.0001) return null;
  return { savedPackSize: saved, incomingPackSize: incoming };
}

function packChangeFlagsFromResponse(
  json: Record<string, unknown>,
  lines: ReviewLine[]
): Record<number, { savedPackSize: number; incomingPackSize: number }> {
  const flags: Record<number, { savedPackSize: number; incomingPackSize: number }> = {};
  const mismatches = Array.isArray(json.mismatches) ? json.mismatches : [json];
  for (const row of mismatches) {
    if (!row || typeof row !== 'object') continue;
    const entry = row as {
      productId?: unknown;
      savedPackSize?: unknown;
      incomingPackSize?: unknown;
    };
    const savedPackSize = Number(entry.savedPackSize);
    const incomingPackSize = Number(entry.incomingPackSize);
    if (!(savedPackSize > 0) || !(incomingPackSize > 0)) continue;
    const productId = typeof entry.productId === 'string' ? entry.productId : '';
    lines.forEach((line, index) => {
      if (productId && line.productId !== productId) return;
      if (!productId && flags[index]) return;
      flags[index] = { savedPackSize, incomingPackSize };
    });
  }
  return flags;
}

function asLines(value: unknown): ReviewLine[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const line = item as InvoiceLineItemExtract & { printedTotal?: unknown; savedPackSize?: unknown };
    const name = typeof line.name === 'string' ? line.name : '';
    if (!name) return [];
    return [
      {
        name,
        page: typeof line.page === 'number' ? line.page : undefined,
        quantity: typeof line.quantity === 'number' ? line.quantity : undefined,
        unit: typeof line.unit === 'string' && line.unit ? line.unit : 'each',
        unitCost: typeof line.unitCost === 'number' ? line.unitCost : undefined,
        totalCost: typeof line.totalCost === 'number' ? line.totalCost : undefined,
        productId: typeof line.productId === 'string' ? line.productId : null,
        productName: typeof line.matchedProductName === 'string' ? line.matchedProductName : null,
        supplierCode: typeof line.supplierCode === 'string' ? line.supplierCode : null,
        matchSource:
          line.matchSource === 'code' || line.matchSource === 'learned_name' || line.matchSource === 'name'
            ? line.matchSource
            : null,
        matchPrintedValue: typeof line.matchPrintedValue === 'string' ? line.matchPrintedValue : null,
        quantityUnreadable: flag(line.quantityUnreadable),
        costUnreadable: flag(line.costUnreadable),
        nameUnreadable: flag(line.nameUnreadable),
        unitInvalid: flag(line.unitInvalid),
        lineTotalMismatch: flag(line.lineTotalMismatch),
        departmentAssumed: flag(line.departmentAssumed),
        department: typeof line.department === 'string' ? line.department : undefined,
        casePackSize: typeof line.casePackSize === 'number' ? line.casePackSize : undefined,
        savedPackSize: typeof (line as { savedPackSize?: unknown }).savedPackSize === 'number'
          ? ((line as { savedPackSize?: number }).savedPackSize ?? null)
          : null,
        requiresApproval: flag(line.requires_approval),
        fuzzyAmbiguous: flag(line.fuzzyAmbiguous),
        createNew: flag(line.createNew),
        ...(typeof line.retailPrice === 'number' ? { retailPrice: line.retailPrice } : {}),
        ...(typeof line.packUnit === 'string' && line.packUnit.trim()
          ? { packUnit: line.packUnit.trim() }
          : typeof line.subUnit === 'string'
            ? { packUnit: packUnitChoiceFromMeasure(line.subUnit) }
            : {}),
        ...(typeof line.shelfLifeDays === 'number' ? { shelfLifeDays: line.shelfLifeDays } : {}),
        ...(line.not_received === true ? { not_received: true } : {}),
        printedTotal: typeof line.printedTotal === 'number' ? line.printedTotal : undefined,
        suspectedPrice: isZeroCostMisread({
          quantity: typeof line.quantity === 'number' ? line.quantity : undefined,
          unitCost: typeof line.unitCost === 'number' ? line.unitCost : undefined,
          printedTotal: typeof line.printedTotal === 'number' ? line.printedTotal : undefined,
          lineTotalMismatch: flag(line.lineTotalMismatch),
          costUnreadable: flag(line.costUnreadable),
        }),
      },
    ];
  });
}

function viewFromRestored(scan: RestoredInvoiceScan): ScanView {
  const pageScan = scan.pageScan;
  return {
    draftId: scan.draftId ?? '',
    status: pageScan?.scanStatus === 'ready' && pageScan.scanAudited ? 'ready' : pageScan?.scanStatus === 'failed' ? 'failed' : 'scanning',
    pageCount: pageScan?.pageCount ?? pageScan?.pages.length ?? 0,
    pages: pageScan?.pages ?? [],
    dedupedCount: pageScan?.dedupedCount ?? 0,
    dedupedFrom: pageScan?.dedupedFrom ?? [],
    duplicateNote: pageScan?.duplicateNote || duplicateRemovalNote(pageScan?.dedupedCount ?? 0, pageScan?.dedupedFrom ?? []),
    totalsFromPage: pageScan?.totalsFromPage ?? null,
    ...(pageScan?.printedSubtotal !== undefined ? { printedSubtotal: pageScan.printedSubtotal } : {}),
    ...(pageScan?.printedHst !== undefined ? { printedHst: pageScan.printedHst } : {}),
    ...(pageScan?.printedPst !== undefined ? { printedPst: pageScan.printedPst } : {}),
    blockers: pageScan?.blockers ?? [],
    reviewFlags: pageScan?.reviewFlags ?? [],
    vendorName: scan.vendorName,
    invoiceNumber: scan.invoiceNumber,
    invoiceDate: scan.invoiceDate,
    invoiceDateNeedsConfirm: pageScan?.invoiceDateNeedsConfirm === true,
    ...(pageScan?.invoiceDateConfirmReason ? { invoiceDateConfirmReason: pageScan.invoiceDateConfirmReason } : {}),
    lines: asLines(scan.lineItems),
  };
}

function viewFromPost(json: Record<string, unknown>): ScanView | null {
  const draftId = typeof json.draftId === 'string' ? json.draftId : '';
  if (!draftId) return null;
  const status = json.status === 'ready' || json.status === 'failed' || json.status === 'scanning' ? json.status : 'scanning';
  const data = json.data && typeof json.data === 'object' ? (json.data as Record<string, unknown>) : null;
  const pages = Array.isArray(json.pages)
    ? json.pages.flatMap((page) => {
        if (!page || typeof page !== 'object') return [];
        const chip = page as { index?: unknown; status?: unknown; error?: unknown };
        if (typeof chip.index !== 'number') return [];
        const chipStatus: InvoicePageStatus =
          chip.status === 'read' || chip.status === 'failed' || chip.status === 'scanning' || chip.status === 'pending'
            ? chip.status
            : 'pending';
        return [{ index: chip.index, status: chipStatus, ...(typeof chip.error === 'string' ? { error: chip.error } : {}) }];
      })
    : [];
  const dedupedFrom = Array.isArray(json.dedupedFrom) ? json.dedupedFrom.filter((page): page is number => typeof page === 'number') : [];
  const dedupedCount = typeof json.dedupedCount === 'number' ? json.dedupedCount : 0;
  return {
    draftId,
    status,
    pageCount: typeof json.pageCount === 'number' ? json.pageCount : pages.length,
    pages,
    dedupedCount,
    dedupedFrom,
    duplicateNote: typeof json.duplicateNote === 'string' ? json.duplicateNote : duplicateRemovalNote(dedupedCount, dedupedFrom),
    totalsFromPage: typeof json.totalsFromPage === 'number' ? json.totalsFromPage : null,
    ...(typeof json.printedSubtotal === 'number' ? { printedSubtotal: json.printedSubtotal } : {}),
    ...(typeof json.printedHst === 'number' ? { printedHst: json.printedHst } : {}),
    ...(typeof json.printedPst === 'number' ? { printedPst: json.printedPst } : {}),
    blockers: Array.isArray(json.blockers) ? json.blockers.filter((item): item is string => typeof item === 'string') : [],
    reviewFlags: Array.isArray(json.reviewFlags) ? json.reviewFlags.filter((item): item is string => typeof item === 'string') : [],
    vendorName: typeof data?.vendorName === 'string' ? data.vendorName : '',
    invoiceNumber: typeof data?.invoiceNumber === 'string' ? data.invoiceNumber : '',
    ...readPostedInvoiceDate({ ...json, ...(data ? { data } : {}) }),
    lines: asLines(data?.lineItems),
  };
}
