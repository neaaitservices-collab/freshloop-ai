'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { LayoutDashboard, Receipt, RefreshCw } from 'lucide-react';
import {
  calculateYieldQuote,
  caseFloorFromPerUnitFloor,
  formatUnits,
  perUnitFloorFromCaseFloor,
  resolveTargetMargin,
  suggestPackDefaults,
  type MarginMode,
  type ReceivingLog,
  type RetailUnit,
} from '@/lib/domains/receiving/yieldPricing';
import { InvoiceItemsCarousel } from '@/components/features/receive/InvoiceItemsCarousel';
import { ReceivingPricingYieldCard } from '@/components/features/receive/ReceivingPricingYieldCard';
import { PackReceiptCard } from '@/components/features/receive/PackReceiptCard';
import { useRole } from '@/components/auth/RoleProvider';
import { canManageInventory, canPostReceiving } from '@/lib/utils/roles';
import { hasAnyRole } from '@/lib/auth/effectiveRoles';
import { PendingVendorCreditsPanel } from '@/components/features/receive/PendingVendorCreditsPanel';
import { Button } from '@/components/ui/Button';
import { Card, CardBody } from '@/components/ui/Card';
import { cn } from '@/lib/utils/cn';
import {
  applyPresetMarginToUnitPrice,
  parseCatalogPriceInput,
} from '@/lib/domains/receiving/catalogItemPricing';
import { readReceivingPrefs, writeReceivingPrefs } from '@/lib/domains/receiving/receivingPreferences';
import type { ReceivingDispositionRow } from '@/lib/domains/receiving/receivingDisposition';
import { interpretReceivingBatchResponse } from '@/lib/domains/receiving/receivingBatchResult';
import {
  receivingDepartmentCode,
  receivingDepartmentRequiredMessage,
  receivingLineNeedsDepartmentPick,
  type ReceivingDepartment,
} from '@/lib/domains/inventory/receivingDepartment';
import { useDepartmentOptions } from '@/hooks/use-department-options';
import {
  alreadyReceivedNotice,
  describeBatchSaveOutcome,
  receivingStockWasAdded,
} from '@/lib/domains/receiving/invoiceIdentityHold';
import { InvoiceIdentityActions } from '@/components/features/receive/InvoiceIdentityActions';
import { InlineInvoiceSupplier } from '@/components/features/receive/InlineInvoiceSupplier';
import type { IdentityHoldState, InvoiceHoldAction } from '@/lib/domains/receiving/invoiceIdentityHold';
import {
  lineHasServerDeliveryId,
  lineLacksServerDeliveryId,
  receiveLineSaveGate,
  unidentifiedInvoiceSaveMessage,
  type InvoiceIdentityPhase,
} from '@/lib/domains/receiving/invoiceReceiveSave';
import type { SupplierRecord } from '@/lib/domains/suppliers/suppliers';
import {
  deliveryListPresentation,
  receiveInvoiceGate,
} from '@/lib/domains/receiving/deliveryListPresentation';
import { receivingLogRemainsVisible } from '@/lib/domains/receiving/receivingListVisibility';
import {
  canActOnReceivingStripLine,
  openReceivingLine,
  recentDeliveryStripItems,
  savedDeliveryChoices,
} from '@/lib/domains/receiving/recentDeliveryStrip';
import { invoiceScanBatchFields, invoiceScanPostFields } from '@/lib/domains/receiving/receivingBridge';
import {
  invoiceMatchResolutions,
  receiveLineCatalogResolutionMessage,
  receiveLineCatalogResolved,
  type InvoiceMatchChoice,
  type InvoiceMatchResolutionLine,
} from '@/lib/domains/receiving/invoiceMatchChoice';
import { ReceiveLineProductMatch } from '@/components/features/receive/ReceiveLineProductMatch';

interface LogsResponse {
  success?: boolean;
  logs?: ReceivingLog[];
  error?: string;
  warning?: string | null;
}

const POSTED_RECEIVING_KEY = 'freshloop-posted-receiving';
const HIDDEN_RECEIVING_KEY = 'freshloop-receiving-hidden';

function readPostedIds(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const parsed = JSON.parse(window.sessionStorage.getItem(POSTED_RECEIVING_KEY) || '[]');
    return new Set(Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}

function writePostedIds(ids: Set<string>) {
  window.sessionStorage.setItem(POSTED_RECEIVING_KEY, JSON.stringify([...ids]));
}

function readHiddenIds(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const parsed = JSON.parse(window.sessionStorage.getItem(HIDDEN_RECEIVING_KEY) || '[]');
    return new Set(Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}

function writeHiddenIds(ids: Set<string>) {
  window.sessionStorage.setItem(HIDDEN_RECEIVING_KEY, JSON.stringify([...ids]));
}

function toPositiveNumber(raw: string): number {
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : 0;
}

interface LogPricing {
  packSize: number;
  splitFactor: number;
  retailUnit: RetailUnit;
  marginMode: MarginMode;
  customMarginPercent: number;
  currentRetailPrice: number;
  caseRetailPrice: number | null;
}

function resolveLogPricing(log: ReceivingLog, live: (LogPricing & { id: string }) | null): LogPricing {
  if (live && live.id === log.id) {
    return {
      packSize: live.packSize,
      splitFactor: live.splitFactor,
      retailUnit: live.retailUnit,
      marginMode: live.marginMode,
      customMarginPercent: live.customMarginPercent,
      currentRetailPrice: live.currentRetailPrice,
      caseRetailPrice: live.caseRetailPrice,
    };
  }

  const defaults = suggestPackDefaults(log.itemName);
  const saved = readReceivingPrefs(log.itemName);
  const packFromSheet = log.packSize && log.packSize > 0 ? log.packSize : 0;
  const packSize = packFromSheet || toPositiveNumber(saved?.packSize ?? defaults.packSize) || toPositiveNumber(defaults.packSize);
  const splitFactor = toPositiveNumber(saved?.splitFactor ?? defaults.splitFactor) || 1;
  const retailUnit = log.retailUnit ?? saved?.retailUnit ?? defaults.retailUnit;
  const marginMode = saved?.marginMode ?? '40';
  const customMarginPercent = toPositiveNumber(saved?.customMarginPercent ?? '35') || 35;
  const targetMargin = resolveTargetMargin(marginMode, customMarginPercent);
  const quote = calculateYieldQuote({
    caseCost: log.caseCost,
    packSize,
    splitFactor,
    targetMargin,
    currentRetailPrice: 0,
  });

  return {
    packSize,
    splitFactor,
    retailUnit,
    marginMode,
    customMarginPercent,
    currentRetailPrice: quote.targetSrp !== null ? Number(quote.targetSrp.toFixed(2)) : 0,
    caseRetailPrice:
      log.suggestedCaseFloorPrice !== undefined && log.suggestedCaseFloorPrice > 0
        ? log.suggestedCaseFloorPrice
        : null,
  };
}

async function postLogToInventory(
  log: ReceivingLog,
  pricing: LogPricing,
  supplierId?: string,
  screenDepartment?: string,
  resolutions?: { lines: InvoiceMatchResolutionLine[] },
  packChangeChoice?: 'keep_saved' | 'update_pack'
) {
  const response = await fetch('/api/receiving-logs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      externalLogId: log.id,
      itemName: log.itemName,
      productId: log.productId,
      casesReceived: log.casesReceived,
      caseCost: log.caseCost,
      packSize: pricing.packSize,
      splitFactor: pricing.splitFactor,
      retailUnit: pricing.retailUnit,
      marginMode: pricing.marginMode,
      customMarginPercent: pricing.customMarginPercent,
      currentRetailPrice: pricing.currentRetailPrice,
      caseRetailPrice: pricing.caseRetailPrice,
      ...(supplierId ? { supplierId } : {}),
      ...(log.department ? { department: log.department } : {}),
      ...(log.departmentAssumed ? { departmentAssumed: true } : {}),
      ...(log.category ? { category: log.category } : {}),
      ...(screenDepartment ? { screenDepartment } : {}),
      ...invoiceScanPostFields(log),
      ...(resolutions ? { resolutions } : {}),
      ...(packChangeChoice ? { packChangeChoice } : {}),
    }),
  });
  let json: {
    success?: boolean;
    error?: string;
    code?: string;
    savedPackSize?: number;
    incomingPackSize?: number;
    stock?: {
      posted?: boolean;
      reason?: string;
      onHand?: number;
      productId?: string;
      idempotent?: boolean;
      unitsAdded?: number;
    };
  } = {};
  try {
    json = await response.json();
  } catch {
    json = {};
  }
  const stock = json.stock;
  const reason = stock?.reason || json.error || 'Save failed.';
  return {
    ok: response.ok && Boolean(json.success) && Boolean(stock?.posted),
    added: receivingStockWasAdded(stock),
    reason,
    onHand: Number(stock?.onHand),
    productId: typeof stock?.productId === 'string' ? stock.productId : undefined,
    packChangeRequired:
      response.status === 409 && json.code === 'PACK_CHANGE_CONFIRMATION_REQUIRED'
        ? {
            savedPackSize: Number(json.savedPackSize),
            incomingPackSize: Number(json.incomingPackSize),
          }
        : null,
  };
}

function logPricingToPostBody(
  log: ReceivingLog,
  pricing: LogPricing,
  supplierId?: string,
  screenDepartment?: string
) {
  return {
    externalLogId: log.id,
    itemName: log.itemName,
    productId: log.productId,
    casesReceived: log.casesReceived,
    caseCost: log.caseCost,
    packSize: pricing.packSize,
    splitFactor: pricing.splitFactor,
    retailUnit: pricing.retailUnit,
    marginMode: pricing.marginMode,
    customMarginPercent: pricing.customMarginPercent,
    currentRetailPrice: pricing.currentRetailPrice,
    caseRetailPrice: pricing.caseRetailPrice,
    ...(supplierId ? { supplierId } : {}),
    ...(log.department ? { department: log.department } : {}),
    ...(log.departmentAssumed ? { departmentAssumed: true } : {}),
    ...(log.category ? { category: log.category } : {}),
    ...(screenDepartment ? { screenDepartment } : {}),
    ...invoiceScanPostFields(log),
  };
}

async function postLogsBatchToInventory(
  entries: Array<{ log: ReceivingLog; pricing: LogPricing }>,
  supplierId?: string,
  screenDepartment?: string,
  resolutions?: { lines: InvoiceMatchResolutionLine[] }
): Promise<{
  ok: boolean;
  results: Array<{
    externalLogId?: string;
    itemName: string;
    stock: {
      posted: boolean;
      reason?: string;
      onHand?: number;
      productId?: string;
      idempotent?: boolean;
      conflict?: boolean;
      unitsAdded?: number;
    };
  }>;
  error?: string;
}> {
  const response = await fetch('/api/receiving-logs/batch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      supplierId,
      ...invoiceScanBatchFields(entries.map((entry) => entry.log)),
      ...(resolutions ? { resolutions } : {}),
      items: entries.map(({ log, pricing }) =>
        logPricingToPostBody(log, pricing, supplierId, screenDepartment)
      ),
    }),
  });
  let json: {
    success?: boolean;
    error?: string;
    results?: Array<{
      externalLogId?: string;
      itemName: string;
      stock: {
        posted: boolean;
        reason?: string;
        onHand?: number;
        productId?: string;
        idempotent?: boolean;
        conflict?: boolean;
        unitsAdded?: number;
      };
    }>;
  } = {};
  try {
    json = await response.json();
  } catch {
    json = {};
  }
  const interpreted = interpretReceivingBatchResponse(response.status, json);
  if (!interpreted.apply) {
    return { ok: false, results: [], error: interpreted.error || 'Batch save failed.' };
  }
  return { ok: true, results: interpreted.results, error: interpreted.error };
}

function MovedNoticeBanner({ notice }: { notice: string }) {
  if (notice.startsWith('__STOCK__')) {
    const parts = notice.split('__');
    const href = parts[2] ?? '/inventory';
    const name = parts[3] ?? 'Item';
    const onHand = parts[4] ?? '0';
    const unit = parts[5] ?? 'units';
    return (
      <p className="mb-4 rounded-2xl border border-emerald-500/30 bg-emerald-400/10 px-4 py-3 text-sm font-semibold text-emerald-200">
        {name} is in inventory. {onHand} {unit} on hand.{' '}
        <Link href={href} className="underline decoration-emerald-300/70 underline-offset-2">
          View updated stock
        </Link>
      </p>
    );
  }
  return (
    <p className="mb-4 rounded-2xl border border-emerald-500/30 bg-emerald-400/10 px-4 py-3 text-sm font-semibold text-emerald-200">
      {notice}{' '}
      <Link href="/inventory" className="underline decoration-emerald-300/70 underline-offset-2">
        Open inventory
      </Link>
    </p>
  );
}

function logWithMatchChoice(log: ReceivingLog, choice: InvoiceMatchChoice | undefined): ReceivingLog {
  if (!choice) return log;
  if (choice.createNew && !choice.productPicked) return { ...log, productId: undefined };
  if (choice.productPicked && choice.productId) return { ...log, productId: choice.productId };
  if (choice.unlink) return { ...log, productId: undefined };
  return log;
}

function ReceiveLineMatchSlot({
  log,
  choice,
  supplierId,
  supplierName,
  onChoice,
}: {
  log: ReceivingLog;
  choice: InvoiceMatchChoice | undefined;
  supplierId?: string;
  supplierName?: string;
  onChoice: (next: InvoiceMatchChoice) => void;
}) {
  const pickedId = choice?.createNew ? undefined : choice?.productId ?? log.productId;
  const productName = choice?.createNew
    ? null
    : choice?.productName ?? log.matchedProductName ?? null;
  const showSavedBadge = !choice?.unlink && !choice?.productPicked && !choice?.createNew;
  const pickerOpen = choice?.pickerOpen ?? !pickedId;
  return (
    <ReceiveLineProductMatch
      productName={productName}
      invoiceItemName={log.itemName}
      matchSource={showSavedBadge ? log.matchSource : null}
      matchPrintedValue={showSavedBadge ? log.matchPrintedValue : null}
      supplierName={supplierName}
      supplierSaved={Boolean(supplierId)}
      pickerOpen={pickerOpen}
      remember={choice?.remember !== false}
      createNew={choice?.createNew === true}
      showRemember={Boolean(supplierId) && choice?.productPicked === true && choice.createNew !== true}
      onPick={(product) =>
        onChoice({
          productId: product.id,
          productName: product.name,
          productPicked: true,
          remember: true,
          unlink: false,
          createNew: false,
          pickerOpen: false,
        })
      }
      onCreateNew={() =>
        onChoice({
          productPicked: false,
          remember: false,
          unlink: false,
          createNew: true,
          pickerOpen: false,
        })
      }
      onMatchExisting={() =>
        onChoice({
          ...(choice ?? {}),
          createNew: false,
          productPicked: false,
          pickerOpen: true,
        })
      }
      onChange={() =>
        onChoice({
          ...(choice ?? {}),
          pickerOpen: true,
          createNew: false,
        })
      }
      onUnlink={() =>
        onChoice({
          unlink: true,
          productPicked: false,
          remember: false,
          createNew: false,
          pickerOpen: true,
        })
      }
      onRemember={(value) =>
        onChoice({ ...(choice ?? {}), remember: value, productPicked: true, unlink: false })
      }
    />
  );
}

export function YieldPricingDashboard({
  onOpenCommandCenter,
  embedded = false,
  extraLogs = [],
  initialLogs,
  initialWarning = null,
  onScanNext,
  onLogDisposition,
  onOpenDraftCleared,
  supplierId,
  screenDepartment,
  supplierName,
  suppliers = [],
  vendorName = '',
  identityPhase = 'idle',
  identityHold = null,
  identityMessage = null,
  invoiceDateDraft = '',
  onInvoiceDateDraft,
  onSupplierId,
  onSupplierCreated,
  onConfirmIdentity,
}: {
  onOpenCommandCenter?: () => void;
  embedded?: boolean;
  extraLogs?: ReceivingLog[];
  initialLogs?: ReceivingLog[];
  /** Set when the delivery table could not be read. The page stays up. */
  initialWarning?: string | null;
  onScanNext?: () => void;
  /** Drop scanned invoice lines from the parent list when removed / not received. */
  onLogDisposition?: (logId: string) => void;
  /** After a disposition save removes the last line of an open scan. */
  onOpenDraftCleared?: (draftId: string) => Promise<void> | void;
  /** Global supplier for posts to `/api/receiving-logs`. */
  supplierId?: string;
  /** Used only when a new item's name, supplier, and category do not pick a department. */
  screenDepartment?: string;
  /** Saved supplier name, used to classify a line before the clerk picks. */
  supplierName?: string;
  suppliers?: SupplierRecord[];
  /** Printed vendor name from the open scan. Used only for "Add as new supplier". */
  vendorName?: string;
  identityPhase?: InvoiceIdentityPhase;
  identityHold?: IdentityHoldState | null;
  identityMessage?: string | null;
  invoiceDateDraft?: string;
  onInvoiceDateDraft?: (value: string) => void;
  onSupplierId?: (supplierId: string) => void;
  onSupplierCreated?: (supplier: SupplierRecord) => void;
  onConfirmIdentity?: (action: InvoiceHoldAction['action'], legacyKey?: string) => void;
}) {
  const { activeUser } = useRole();
  const canPost = Boolean(
    activeUser &&
      (canPostReceiving(activeUser.role) ||
        hasAnyRole(activeUser, ['ADMIN', 'STORE_MANAGER', 'INVENTORY_MANAGER']))
  );
  const canResolveVendorCredit = Boolean(
    activeUser &&
      (canManageInventory(activeUser.role) ||
        hasAnyRole(activeUser, ['ADMIN', 'STORE_MANAGER', 'INVENTORY_MANAGER']))
  );
  const seeded = initialLogs !== undefined;
  const [logs, setLogs] = useState<ReceivingLog[]>(initialLogs ?? []);
  const [lineDepartment, setLineDepartment] = useState<Record<string, string>>({});
  const departmentOptions = useDepartmentOptions();
  const knownDepartmentCodes = React.useMemo(
    () => new Set(departmentOptions.map((row) => row.code)),
    [departmentOptions]
  );
  const [warning, setWarning] = useState<string | null>(initialWarning);
  const [loading, setLoading] = useState(!seeded);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [matchChoices, setMatchChoices] = useState<Record<string, InvoiceMatchChoice>>({});

  const [packSize, setPackSize] = useState('12');
  const [splitFactor, setSplitFactor] = useState('1');
  const [packUnit, setPackUnit] = useState<RetailUnit>('units');
  const [yieldUnit, setYieldUnit] = useState<RetailUnit>('units');
  const [marginMode, setMarginMode] = useState<MarginMode>('40');
  const [customMarginPercent, setCustomMarginPercent] = useState('35');
  const [currentRetailPrice, setCurrentRetailPrice] = useState('0.00');
  const [currentCaseFloor, setCurrentCaseFloor] = useState('0.00');
  const floorFromMargin = useRef(true);

  const [saving, setSaving] = useState(false);
  const [savingAll, setSavingAll] = useState(false);
  const [saveAllProgress, setSaveAllProgress] = useState<string | null>(null);
  const [savedPrefsHint, setSavedPrefsHint] = useState<string | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [packChangePrompt, setPackChangePrompt] = useState<{
    savedPackSize: number;
    incomingPackSize: number;
  } | null>(null);
  const [stockOnHand, setStockOnHand] = useState<number | null>(null);
  const [stockMatched, setStockMatched] = useState(false);
  const [postedIds, setPostedIds] = useState<Set<string>>(() => new Set());
  const [movedNotice, setMovedNotice] = useState<string | null>(null);
  const [stashedScanLogs, setStashedScanLogs] = useState<ReceivingLog[]>([]);
  const [hiddenLogIds, setHiddenLogIds] = useState<Set<string>>(() => new Set());
  const [pendingCredits, setPendingCredits] = useState<ReceivingDispositionRow[]>([]);
  const [dispositionBusy, setDispositionBusy] = useState(false);
  const [resolvingCreditId, setResolvingCreditId] = useState<string | null>(null);
  const [animatingOutIds, setAnimatingOutIds] = useState<Set<string>>(() => new Set());
  const stockRequest = useRef(0);
  const postedIdsRef = useRef<Set<string>>(new Set());

  const loadDispositions = async () => {
    try {
      const response = await fetch('/api/receiving-dispositions', { cache: 'no-store' });
      const json = (await response.json()) as {
        success?: boolean;
        pendingCredits?: ReceivingDispositionRow[];
        hiddenLogIds?: string[];
      };
      if (!json.success) return;
      setPendingCredits(Array.isArray(json.pendingCredits) ? json.pendingCredits : []);
      const merged = new Set([
        ...readHiddenIds(),
        ...(Array.isArray(json.hiddenLogIds) ? json.hiddenLogIds : []),
      ]);
      writeHiddenIds(merged);
      setHiddenLogIds(merged);
    } catch {
      /* table may not be migrated yet */
    }
  };

  const loadLogs = async (background = false) => {
    if (!background) setLoading(true);
    try {
      const response = await fetch('/api/receiving-logs', { cache: 'no-store' });
      const json = (await response.json()) as LogsResponse;
      if (!response.ok || json.success === false || !Array.isArray(json.logs)) {
        setWarning(json.warning || json.error || 'Deliveries could not be loaded.');
        return;
      }
      setLogs(json.logs);
      setWarning(null);
    } catch {
      setWarning('Deliveries could not be loaded.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const stored = readPostedIds();
    postedIdsRef.current = stored;
    setPostedIds(stored);
    setHiddenLogIds(readHiddenIds());
    void loadLogs(seeded);
    void loadDispositions();
  }, [seeded]);

  const visibleLogs = useMemo(() => {
    const merged = [...extraLogs, ...stashedScanLogs, ...logs];
    const seen = new Set<string>();
    return merged.filter((log) => {
      if (seen.has(log.id)) return false;
      seen.add(log.id);
      return true;
    });
  }, [extraLogs, stashedScanLogs, logs]);

  const invoiceLogIds = useMemo(() => {
    const ids = new Set<string>();
    for (const log of extraLogs) ids.add(log.id);
    for (const log of stashedScanLogs) ids.add(log.id);
    return ids;
  }, [extraLogs, stashedScanLogs]);

  const openLogs = useMemo(
    () =>
      visibleLogs.filter((log) =>
        receivingLogRemainsVisible(log, {
          postedIds,
          hiddenIds: hiddenLogIds,
          invoiceIds: invoiceLogIds,
        })
      ),
    [visibleLogs, postedIds, hiddenLogIds, invoiceLogIds]
  );

  const activeSupplier = useMemo(
    () => ({
      supplierId: supplierId ?? null,
      supplierName: supplierName ?? null,
    }),
    [supplierId, supplierName]
  );

  const bulkLogs = useMemo(() => {
    if (invoiceLogIds.size === 0) return [];
    return openLogs.filter((log) =>
      canActOnReceivingStripLine(log, openLogs, invoiceLogIds, activeSupplier)
    );
  }, [activeSupplier, invoiceLogIds, openLogs]);

  const lineCatalogBlocked = (log: ReceivingLog) =>
    invoiceLogIds.size > 0 &&
    !receiveLineCatalogResolved(log, matchChoices[log.id]);

  const lineNeedsPick = (log: ReceivingLog) =>
    log.canPost !== false &&
    receivingLineNeedsDepartmentPick({
      itemName: log.itemName,
      productId: log.productId,
      explicitDepartment: lineDepartment[log.id] || log.department,
      departmentAssumed: lineDepartment[log.id] ? false : log.departmentAssumed,
      supplier: supplierName,
      category: log.category,
      screenDepartment,
    }, knownDepartmentCodes);

  const withDepartmentPick = (log: ReceivingLog): ReceivingLog => {
    const picked = lineDepartment[log.id];
    if (!picked) return log;
    return { ...log, department: picked, departmentAssumed: false };
  };

  const saveAllLabel =
    invoiceLogIds.size > 0
      ? `Save all ${bulkLogs.length} invoice items`
      : `Save all ${bulkLogs.length} items`;

  const listLogs = useMemo(() => {
    const rows = [...openLogs];
    const seen = new Set(rows.map((log) => log.id));
    for (const id of animatingOutIds) {
      if (seen.has(id)) continue;
      const log = visibleLogs.find((row) => row.id === id);
      if (log) {
        rows.push(log);
        seen.add(id);
      }
    }
    return rows;
  }, [openLogs, animatingOutIds, visibleLogs]);

  const stripItems = useMemo(
    () => recentDeliveryStripItems(listLogs, invoiceLogIds, activeSupplier),
    [activeSupplier, invoiceLogIds, listLogs]
  );

  const savedChoices = useMemo(
    () => savedDeliveryChoices(listLogs, invoiceLogIds, activeSupplier),
    [activeSupplier, invoiceLogIds, listLogs]
  );

  const listPresentation = deliveryListPresentation({
    rowCount: listLogs.length,
    loading,
    warning,
  });

  const invoiceGate = receiveInvoiceGate(invoiceLogIds.size > 0);

  useEffect(() => {
    setSelectedId((current) => {
      const next =
        invoiceLogIds.size === 0
          ? null
          : (openReceivingLine(current, listLogs, invoiceLogIds, activeSupplier)?.id ?? null);
      return current === next ? current : next;
    });
  }, [activeSupplier, invoiceLogIds, listLogs]);

  const selected =
    invoiceLogIds.size === 0
      ? null
      : openReceivingLine(selectedId, listLogs, invoiceLogIds, activeSupplier);

  useEffect(() => {
    if (!selected) return;
    const defaults = suggestPackDefaults(selected.itemName);
    const saved = readReceivingPrefs(selected.itemName);
    const nextPackSize =
      selected.packSize && selected.packSize > 0
        ? String(selected.packSize)
        : (saved?.packSize ?? defaults.packSize);
    const nextSplitFactor = saved?.splitFactor ?? defaults.splitFactor;
    const nextRetailUnit = selected.retailUnit ?? saved?.retailUnit ?? defaults.retailUnit;
    const nextMarginMode = saved?.marginMode ?? '40';
    const nextCustomMargin = saved?.customMarginPercent ?? '35';
    const targetMargin = resolveTargetMargin(nextMarginMode, toPositiveNumber(nextCustomMargin));
    const quote = calculateYieldQuote({
      caseCost: selected.caseCost,
      packSize: Number(nextPackSize),
      splitFactor: Number(nextSplitFactor),
      targetMargin,
      currentRetailPrice: 0,
    });
    setPackSize(nextPackSize);
    setSplitFactor(nextSplitFactor);
    setPackUnit(nextRetailUnit);
    setYieldUnit(nextRetailUnit);
    setMarginMode(nextMarginMode);
    setCustomMarginPercent(nextCustomMargin);
    const packNum = Number(nextPackSize);
    const divNum = Number(nextSplitFactor);
    if (
      selected.suggestedCaseFloorPrice !== undefined &&
      selected.suggestedCaseFloorPrice > 0
    ) {
      floorFromMargin.current = false;
      setMarginMode('custom');
      setCurrentCaseFloor(selected.suggestedCaseFloorPrice.toFixed(2));
      const perUnit = perUnitFloorFromCaseFloor(
        selected.suggestedCaseFloorPrice,
        packNum,
        divNum
      );
      setCurrentRetailPrice(perUnit !== null ? perUnit.toFixed(2) : '0.00');
    } else {
      floorFromMargin.current = true;
      const presetUnit =
        nextMarginMode === '35' || nextMarginMode === '40'
          ? applyPresetMarginToUnitPrice({
              mode: nextMarginMode,
              unitCost: quote.unitCost ?? 0,
            })
          : null;
      setCurrentRetailPrice(
        presetUnit ?? (quote.targetSrp !== null ? quote.targetSrp.toFixed(2) : '0.00')
      );
      setCurrentCaseFloor('');
    }
    setSavedMessage(null);
    setErrorMessage(null);

    const sheetOverridesPack = Boolean(selected.packSize && selected.packSize > 0);
    if (!sheetOverridesPack && saved) {
      const savedDate = new Date(saved.updatedAt);
      const label = Number.isFinite(savedDate.getTime())
        ? savedDate.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
        : 'prior session';
      setSavedPrefsHint(
        `Using saved defaults (pack ${saved.packSize}, yield ÷${saved.splitFactor}, margin ${saved.marginMode ?? '40'}%) from ${label}.`
      );
    } else {
      setSavedPrefsHint(null);
    }
  }, [selected]);

  useEffect(() => {
    if (!selected) return;
    const name = selected.itemName;
    const request = ++stockRequest.current;
    let cancelled = false;
    setStockOnHand(null);
    setStockMatched(false);
    void fetch(`/api/inventory/on-hand?name=${encodeURIComponent(name)}`, { cache: 'no-store' })
      .then((response) => response.json())
      .then((json) => {
        if (cancelled || request !== stockRequest.current || !json.success) return;
        setStockMatched(Boolean(json.matched));
        setStockOnHand(Number(json.onHand) || 0);
      })
      .catch(() => {
        if (!cancelled) setStockOnHand(null);
      });
    return () => {
      cancelled = true;
    };
  }, [selected]);

  const targetMargin = resolveTargetMargin(marginMode, toPositiveNumber(customMarginPercent));
  const priceNumber = toPositiveNumber(currentRetailPrice);
  const packNum = toPositiveNumber(packSize);
  const divNum = toPositiveNumber(splitFactor);

  const quote = useMemo(() => {
    if (!selected) {
      return calculateYieldQuote({
        caseCost: 0,
        packSize: 0,
        splitFactor: 0,
        targetMargin,
        currentRetailPrice: priceNumber,
      });
    }
    return calculateYieldQuote({
      caseCost: selected.caseCost,
      packSize: toPositiveNumber(packSize),
      splitFactor: toPositiveNumber(splitFactor),
      targetMargin,
      currentRetailPrice: priceNumber,
    });
  }, [selected, packSize, splitFactor, targetMargin, priceNumber]);

  useEffect(() => {
    if (!selected || marginMode === 'custom' || !floorFromMargin.current) return;
    const unitCost = quote.unitCost;
    if (unitCost === null || !(unitCost > 0)) return;
    if (marginMode !== '35' && marginMode !== '40') return;
    const next = applyPresetMarginToUnitPrice({ mode: marginMode, unitCost });
    if (next) setCurrentRetailPrice(next);
  }, [selected, marginMode, packNum, divNum, quote.unitCost]);

  const applyMarginMode = (mode: MarginMode) => {
    floorFromMargin.current = mode !== 'custom';
    setMarginMode(mode);
    setSavedMessage(null);
    if (mode === '35' || mode === '40') {
      const unitCost = quote.unitCost;
      if (unitCost !== null && unitCost > 0) {
        const next = applyPresetMarginToUnitPrice({ mode, unitCost });
        if (next) setCurrentRetailPrice(next);
      }
    }
  };

  const hideLogFromBoard = (removedId: string, notice: string) => {
    setHiddenLogIds((prev) => {
      const next = new Set(prev);
      next.add(removedId);
      writeHiddenIds(next);
      return next;
    });
    setStashedScanLogs((prev) => prev.filter((log) => log.id !== removedId));
    onLogDisposition?.(removedId);
    setSavedMessage(null);
    setErrorMessage(null);
    setMovedNotice(notice);
  };

  const postDisposition = async (reason: 'NOT_RECEIVED' | 'REMOVED') => {
    if (!selected) return;
    const removedId = selected.id;
    const removedName = selected.itemName;
    const draftId = selected.draftId?.trim() ?? '';
    const clearsOpenDraft =
      Boolean(draftId) && extraLogs.every((log) => log.id === removedId || log.draftId !== draftId);
    const notice =
      reason === 'NOT_RECEIVED'
        ? `${removedName} moved to pending vendor credit (not on delivery).`
        : `${removedName} removed from the receiving list.`;

    const previousHidden = new Set(hiddenLogIds);
    hideLogFromBoard(removedId, notice);

    setDispositionBusy(true);
    try {
      const response = await fetch('/api/receiving-dispositions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          externalLogId: removedId,
          itemName: removedName,
          casesReceived: selected.casesReceived,
          caseCost: selected.caseCost,
          reason,
        }),
      });
      const json = await response.json();
      if (!response.ok || !json.success) {
        setHiddenLogIds(previousHidden);
        writeHiddenIds(previousHidden);
        setErrorMessage(json.error || 'Could not update this line.');
        setMovedNotice(null);
        return;
      }
      setPendingCredits(Array.isArray(json.pendingCredits) ? json.pendingCredits : []);
      const merged = new Set([
        ...previousHidden,
        removedId,
        ...(Array.isArray(json.hiddenLogIds) ? json.hiddenLogIds : []),
      ]);
      writeHiddenIds(merged);
      setHiddenLogIds(merged);
      if (clearsOpenDraft) {
        try {
          await onOpenDraftCleared?.(draftId);
        } catch {
          setErrorMessage('The scan could not be discarded. It may still be here after a refresh.');
        }
      }
    } catch {
      setHiddenLogIds(previousHidden);
      writeHiddenIds(previousHidden);
      setErrorMessage('Could not update this line. Check the connection and try again.');
      setMovedNotice(null);
    } finally {
      setDispositionBusy(false);
    }
  };

  const handleMarkCredited = async (
    id: string,
    creditReason: import('@/lib/domains/receiving/vendorCreditReason').VendorCreditReason
  ) => {
    setResolvingCreditId(id);
    try {
      const response = await fetch(`/api/receiving-dispositions/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ creditReason }),
      });
      const json = await response.json();
      if (response.ok && json.success) {
        setPendingCredits(Array.isArray(json.pendingCredits) ? json.pendingCredits : []);
        setMovedNotice('Vendor credit marked as received from supplier.');
      } else {
        setErrorMessage('Could not mark credited. Try again.');
      }
    } catch {
      setErrorMessage('Could not mark credited. Try again.');
    } finally {
      setResolvingCreditId(null);
    }
  };

  const markLogPosted = (logId: string) => {
    setPostedIds((prev) => {
      const next = new Set(prev);
      next.add(logId);
      postedIdsRef.current = next;
      writePostedIds(next);
      return next;
    });
  };

  const purgeLogFromLocalSources = (logId: string) => {
    setStashedScanLogs((prev) => prev.filter((log) => log.id !== logId));
    onLogDisposition?.(logId);
  };

  const finishSavedLog = (
    savedId: string,
    savedName: string,
    onHand: number,
    productId?: string
  ) => {
    setAnimatingOutIds((prev) => new Set(prev).add(savedId));
    setSavedMessage('Saved to inventory.');
    window.setTimeout(() => {
      markLogPosted(savedId);
      purgeLogFromLocalSources(savedId);
      setAnimatingOutIds((prev) => {
        const next = new Set(prev);
        next.delete(savedId);
        return next;
      });
      setSavedMessage(null);
      stockRequest.current += 1;
      const stockHref = productId
        ? `/inventory?highlight=${encodeURIComponent(productId)}`
        : '/inventory';
      setMovedNotice(`__STOCK__${stockHref}__${savedName}__${formatUnits(onHand)}__${yieldUnit}`);
      window.dispatchEvent(new CustomEvent('freshloop-inventory-updated'));
    }, 340);
  };

  const livePricing = (): LogPricing & { id: string } | null => {
    if (!selected) return null;
    return {
      id: selected.id,
      packSize: toPositiveNumber(packSize),
      splitFactor: toPositiveNumber(splitFactor),
      retailUnit: yieldUnit,
      marginMode,
      customMarginPercent: toPositiveNumber(customMarginPercent),
      currentRetailPrice: priceNumber,
      caseRetailPrice: parseCatalogPriceInput(currentCaseFloor),
    };
  };

  const rememberPricing = (itemName: string, pricing: LogPricing) => {
    writeReceivingPrefs(itemName, {
      packSize: String(pricing.packSize),
      splitFactor: String(pricing.splitFactor),
      retailUnit: pricing.retailUnit,
      marginMode: pricing.marginMode,
      customMarginPercent: String(pricing.customMarginPercent),
    });
  };

  const handleSave = async (packChangeChoice?: 'keep_saved' | 'update_pack') => {
    if (!selected || animatingOutIds.has(selected.id) || savingAll) return;
    if (
      invoiceLogIds.size === 0 ||
      !canActOnReceivingStripLine(selected, listLogs, invoiceLogIds, activeSupplier)
    ) {
      setErrorMessage('This line belongs to a different supplier or invoice.');
      return;
    }
    const gate = receiveLineSaveGate({
      invoiceNumber: selected.invoiceNumber,
      supplierId,
      lineId: selected.id,
      canPost: selected.canPost,
      identityPhase,
      identityMessage,
    });
    if (!gate.canSave) {
      setErrorMessage(gate.message);
      return;
    }
    if (lineNeedsPick(selected)) {
      setErrorMessage(receivingDepartmentRequiredMessage(selected.itemName));
      return;
    }
    const catalogMessage = receiveLineCatalogResolutionMessage(selected, matchChoices[selected.id]);
    if (catalogMessage) {
      setErrorMessage(catalogMessage);
      return;
    }
    const savedId = selected.id;
    const savedName = selected.itemName;
    const pricing = resolveLogPricing(selected, livePricing());

    setSaving(true);
    setSavedMessage(null);
    setErrorMessage(null);
    setMovedNotice(null);

    try {
      const resolutions = invoiceMatchResolutions([selected], matchChoices, Boolean(supplierId));
      const result = await postLogToInventory(
        withDepartmentPick(logWithMatchChoice(selected, matchChoices[selected.id])),
        pricing,
        supplierId,
        screenDepartment,
        resolutions,
        packChangeChoice
      );
      if (result.packChangeRequired) {
        setPackChangePrompt(result.packChangeRequired);
        setErrorMessage(null);
        return;
      }
      if (!result.ok) {
        setErrorMessage(
          result.reason || 'Stock was not updated, so this case stays on the receiving list.'
        );
        return;
      }
      setPackChangePrompt(null);

      rememberPricing(savedName, pricing);
      if (!result.added) {
        markLogPosted(savedId);
        purgeLogFromLocalSources(savedId);
        setMovedNotice(alreadyReceivedNotice(result.reason));
        return;
      }
      finishSavedLog(savedId, savedName, result.onHand, result.productId);
    } catch {
      setErrorMessage('Save failed. Check the connection and try again.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAll = async () => {
    const targets = bulkLogs.filter((log) => {
      if (animatingOutIds.has(log.id) || !lineHasServerDeliveryId(log)) return false;
      return receiveLineSaveGate({
        invoiceNumber: log.invoiceNumber,
        supplierId,
        lineId: log.id,
        canPost: log.canPost,
        identityPhase,
        identityMessage,
      }).canSave;
    });
    const unidentified = bulkLogs.filter((log) => lineLacksServerDeliveryId(log));
    if (saving || savingAll) return;
    const missingDepartment = targets.filter(lineNeedsPick);
    if (missingDepartment.length > 0) {
      setErrorMessage(receivingDepartmentRequiredMessage(missingDepartment[0].itemName));
      return;
    }
    const missingCatalog = targets.find((log) => lineCatalogBlocked(log));
    if (missingCatalog) {
      setErrorMessage(
        receiveLineCatalogResolutionMessage(missingCatalog, matchChoices[missingCatalog.id]) ??
          'Match catalog items before saving the invoice.'
      );
      return;
    }
    if (targets.length === 0) {
      setErrorMessage(
        unidentified.length > 0
          ? unidentifiedInvoiceSaveMessage({
              supplierId,
              identityPhase,
              identityMessage,
              unidentifiedCount: unidentified.length,
            })
          : 'These deliveries are already recorded, so nothing was posted again.'
      );
      return;
    }

    const live = livePricing();
    setSavingAll(true);
    setSavedMessage(null);
    setErrorMessage(null);
    setMovedNotice(null);
    setSaveAllProgress(`${targets.length} items…`);

    const failed: string[] = [];
    let savedCount = 0;
    let replayCount = 0;
    let lastName = '';
    let lastOnHand = 0;
    let lastProductId: string | undefined;
    let lastUnit: RetailUnit = 'units';

    const entries = targets.map((log) => ({
      log: withDepartmentPick(logWithMatchChoice(log, matchChoices[log.id])),
      pricing: resolveLogPricing(log, live && live.id === log.id ? live : null),
    }));

    try {
      const batch = await postLogsBatchToInventory(
        entries,
        supplierId,
        screenDepartment,
        invoiceMatchResolutions(targets, matchChoices, Boolean(supplierId))
      );
      if (!batch.ok) {
        setErrorMessage(batch.error || 'Batch save failed. Check the connection and try again.');
        return;
      }

      const pricingByLogId = new Map(entries.map((e) => [e.log.id, e.pricing]));

      for (const row of batch.results) {
        const logId = row.externalLogId;
        const log = logId ? targets.find((t) => t.id === logId) : undefined;
        const pricing = logId ? pricingByLogId.get(logId) : undefined;
        const label = row.itemName || log?.itemName || 'Item';

        if (!row.stock.posted) {
          failed.push(`${label} (${row.stock.reason || 'Save failed'})`);
          continue;
        }

        if (pricing && log) {
          rememberPricing(log.itemName, pricing);
          markLogPosted(log.id);
          purgeLogFromLocalSources(log.id);
        }
        if (!receivingStockWasAdded(row.stock)) {
          replayCount += 1;
          continue;
        }
        savedCount += 1;
        lastName = label;
        lastOnHand = Number(row.stock.onHand) || 0;
        lastProductId = row.stock.productId;
        lastUnit = pricing?.retailUnit ?? 'units';
      }
    } catch {
      setErrorMessage('Batch save failed. Check the connection and try again.');
      return;
    } finally {
      setSavingAll(false);
      setSaveAllProgress(null);
    }

    if (savedCount > 0) {
      stockRequest.current += 1;
      window.dispatchEvent(new CustomEvent('freshloop-inventory-updated'));
    }

    const outcome = describeBatchSaveOutcome({
      savedCount,
      replayCount,
      failed,
      targetCount: targets.length,
    });
    const leftBehind =
      unidentified.length > 0
        ? unidentifiedInvoiceSaveMessage({
            supplierId,
            identityPhase,
            identityMessage,
            unidentifiedCount: unidentified.length,
          })
        : null;
    if (outcome.notice) setMovedNotice(outcome.notice);
    const combinedError = [outcome.error, leftBehind].filter(Boolean).join(' ');
    if (combinedError) setErrorMessage(combinedError);
    if (outcome.savedMessage) {
      const stockHref = lastProductId
        ? `/inventory?highlight=${encodeURIComponent(lastProductId)}`
        : '/inventory';
      setMovedNotice(`__STOCK__${stockHref}__${lastName}__${formatUnits(lastOnHand)}__${lastUnit}`);
      setSavedMessage(outcome.savedMessage);
    }
  };

  const saveGate = selected
    ? receiveLineSaveGate({
        invoiceNumber: selected.invoiceNumber,
        supplierId,
        lineId: selected.id,
        canPost: selected.canPost,
        identityPhase,
        identityMessage,
      })
    : null;
  const shownError = saveGate && !saveGate.canSave ? saveGate.message : errorMessage;
  const unidentifiedInvoice = bulkLogs.some((log) => lineLacksServerDeliveryId(log));

  return (
    <div
      className={
        embedded
          ? 'pb-[calc(4rem+var(--freshloop-mobile-nav-h))] md:pb-0'
          : 'mx-auto w-full max-w-7xl flex-1 px-3 py-5 pb-28 sm:px-6 sm:py-8'
      }
    >
      <div className={`mb-5 flex flex-col gap-3 sm:flex-row sm:items-center ${embedded ? 'sm:justify-end' : 'sm:justify-between'}`}>
        <div>
          <h1 className={`${embedded ? 'sr-only' : 'text-2xl font-black tracking-tight text-white'}`}>
            Yield &amp; Pricing
          </h1>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" className="text-xs py-2" onClick={() => void loadLogs()}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin text-emerald-300' : ''}`} />
            Refresh
          </Button>
          {onOpenCommandCenter ? (
            <Button variant="secondary" className="text-xs py-2" onClick={onOpenCommandCenter}>
              <LayoutDashboard className="h-3.5 w-3.5 text-emerald-300" />
              Command Center
            </Button>
          ) : null}
        </div>
      </div>

      {invoiceGate.saveAvailable && listPresentation === 'loading' ? (
        <p className="text-sm text-slate-400">Loading deliveries…</p>
      ) : null}

      {listPresentation === 'error' ? (
        <Card className="border-rose-900/50 bg-rose-950/30">
          <CardBody className="px-6 py-8">
            <p className="text-sm font-semibold text-rose-100" role="alert">
              {warning}
            </p>
          </CardBody>
        </Card>
      ) : null}

      {invoiceGate.emptyMessage ? (
        <Card className="border-dashed border-slate-700 bg-slate-900/50 backdrop-blur-md">
          <CardBody className="flex flex-col items-center px-6 py-16 text-center">
            <Receipt className="h-16 w-16 text-slate-600" strokeWidth={1.1} aria-hidden />
            <p className="mt-6 max-w-md text-lg font-black tracking-tight text-slate-100">
              {invoiceGate.emptyMessage}
            </p>
            <Button
              variant="success"
              className="mt-8 px-6 py-3.5 text-sm"
              onClick={() => onScanNext?.()}
            >
              Scan invoice
            </Button>
          </CardBody>
        </Card>
      ) : null}

      {invoiceGate.saveAvailable && listPresentation === 'empty' ? (
        <Card className="border-dashed border-slate-700 bg-slate-900/50 backdrop-blur-md transition-opacity duration-500">
          <CardBody className="flex flex-col items-center px-6 py-16 text-center">
            <Receipt className="h-16 w-16 text-slate-600" strokeWidth={1.1} aria-hidden />
            <p className="mt-6 max-w-md text-lg font-black tracking-tight text-slate-100">
              No deliveries recorded
            </p>
            <p className="mt-2 max-w-sm text-sm text-slate-400">
              Nothing has been posted yet. A receipt shows up here after it is saved.
            </p>
            <Button
              variant="success"
              className="mt-8 px-6 py-3.5 text-sm"
              onClick={() => onScanNext?.()}
            >
              Scan next invoice / delivery
            </Button>
          </CardBody>
        </Card>
      ) : null}

      {movedNotice ? (
        <MovedNoticeBanner notice={movedNotice} />
      ) : null}

      <PendingVendorCreditsPanel
        items={pendingCredits}
        resolvingId={resolvingCreditId}
        canResolve={canResolveVendorCredit}
        onMarkCredited={(id, creditReason) => void handleMarkCredited(id, creditReason)}
      />

      {invoiceGate.saveAvailable && listPresentation === 'rows' ? (
        <div
          className={cn(
            'mx-auto flex max-w-3xl flex-col gap-5 pb-8 transition-opacity duration-300',
            selected && animatingOutIds.has(selected.id) && 'opacity-90'
          )}
        >
          {warning ? (
            <p className="rounded-2xl border border-rose-900/50 bg-rose-950/40 px-4 py-3 text-sm text-rose-100" role="alert">
              {warning}
            </p>
          ) : null}
          <InvoiceItemsCarousel
            items={stripItems}
            selectedId={selected?.id ?? null}
            animatingOutIds={animatingOutIds}
            onSelect={(id) => {
              const opened = openReceivingLine(id, listLogs, invoiceLogIds, activeSupplier);
              if (!opened || opened.id !== id) return;
              setPackChangePrompt(null);
              setSelectedId(opened.id);
            }}
            departmentPrompt={(log) =>
              lineNeedsPick(log) ? receivingDepartmentRequiredMessage(log.itemName) : null
            }
          />
          {savedChoices.length > 0 ? (
            <label className="block text-sm text-slate-300">
              Saved deliveries
              <select
                className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-3 text-sm text-slate-100"
                value={selected?.id ?? ''}
                onChange={(event) => {
                  const opened = openReceivingLine(
                    event.target.value,
                    listLogs,
                    invoiceLogIds,
                    activeSupplier
                  );
                  if (!opened || opened.id !== event.target.value) return;
                  setPackChangePrompt(null);
                  setSelectedId(opened.id);
                }}
              >
                {savedChoices.map((log) => (
                  <option key={log.id} value={log.id}>
                    {log.itemName}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {selected ? (
          <>
          <ReceivingPricingYieldCard
            compactHeader
            log={selected}
            packSize={packSize}
            splitFactor={splitFactor}
            packUnit={packUnit}
            yieldUnit={yieldUnit}
            caseShelfPrice={currentCaseFloor}
            currentRetailPrice={currentRetailPrice}
            marginMode={marginMode}
            customMarginPercent={customMarginPercent}
            quote={quote}
            savedPrefsHint={savedPrefsHint}
            onPackSize={(value) => {
              setPackSize(value);
              setPackChangePrompt(null);
              setSavedMessage(null);
            }}
            onSplitFactor={(value) => {
              setSplitFactor(value);
              setSavedMessage(null);
            }}
            onPackUnit={(value) => {
              setPackUnit(value);
              setSavedMessage(null);
            }}
            onYieldUnit={(value) => {
              setYieldUnit(value);
              setSavedMessage(null);
            }}
            onCaseShelfPrice={(value) => {
              floorFromMargin.current = false;
              setMarginMode('custom');
              setCurrentCaseFloor(value);
              const perUnit = perUnitFloorFromCaseFloor(toPositiveNumber(value), packNum, divNum);
              if (perUnit !== null && perUnit > 0) setCurrentRetailPrice(perUnit.toFixed(2));
              setSavedMessage(null);
            }}
            onMarginMode={applyMarginMode}
            onCustomMargin={(value) => {
              setCustomMarginPercent(value);
              setSavedMessage(null);
            }}
            onRetailFloorPrice={(value) => {
              floorFromMargin.current = false;
              setMarginMode('custom');
              setCurrentRetailPrice(value);
              const caseNext = caseFloorFromPerUnitFloor(toPositiveNumber(value), packNum, divNum);
              if (caseNext !== null && caseNext > 0) setCurrentCaseFloor(caseNext.toFixed(2));
              setSavedMessage(null);
            }}
          />

          {packChangePrompt ? (
            <div className="rounded-2xl border border-amber-500/40 bg-amber-950/40 p-4" role="alert">
              <p className="text-sm font-semibold leading-snug text-amber-50">
                {`Invoice pack (${packChangePrompt.incomingPackSize}) differs from saved pack (${packChangePrompt.savedPackSize}). Choose how to receive:`}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  className="min-h-11"
                  disabled={saving}
                  onClick={() => void handleSave('keep_saved')}
                >
                  Keep saved pack
                </Button>
                <Button
                  variant="secondary"
                  className="min-h-11"
                  disabled={saving}
                  onClick={() => void handleSave('update_pack')}
                >
                  Update pack
                </Button>
              </div>
            </div>
          ) : null}

          {lineNeedsPick(selected) ? (
            <div className="rounded-2xl border border-amber-500/40 bg-amber-950/40 p-4">
              <p className="text-sm font-semibold leading-snug text-amber-50">
                {receivingDepartmentRequiredMessage(selected.itemName)}
              </p>
              <label className="mt-3 block text-sm font-semibold text-slate-100">
                Department
                <select
                  className="mt-1 min-h-11 w-full rounded-xl border border-slate-600 bg-slate-950 px-3 py-3 text-sm text-slate-100"
                  value={lineDepartment[selected.id] ?? ''}
                  onChange={(event) => {
                    const value = receivingDepartmentCode(event.target.value, knownDepartmentCodes);
                    setLineDepartment((current) => {
                      const next = { ...current };
                      if (!value) delete next[selected.id];
                      else next[selected.id] = value;
                      return next;
                    });
                    setErrorMessage(null);
                  }}
                >
                  <option value="">Choose a department</option>
                  {departmentOptions.map((dept) => (
                    <option key={dept.code} value={dept.code}>
                      {dept.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          ) : null}

          {unidentifiedInvoice && onSupplierId && onSupplierCreated ? (
            <div className="space-y-3 rounded-2xl border border-amber-500/40 bg-amber-950/40 p-4">
              <InlineInvoiceSupplier
                suppliers={suppliers}
                supplierId={supplierId ?? ''}
                vendorName={vendorName}
                onSupplierId={onSupplierId}
                onSupplierCreated={onSupplierCreated}
              />
              {identityHold && onConfirmIdentity ? (
                <InvoiceIdentityActions
                  hold={identityHold}
                  dateDraft={invoiceDateDraft}
                  onDateDraft={onInvoiceDateDraft}
                  onConfirm={onConfirmIdentity}
                />
              ) : null}
            </div>
          ) : null}

          <PackReceiptCard
            matchSlot={
              <ReceiveLineMatchSlot
                log={selected}
                choice={matchChoices[selected.id]}
                supplierId={supplierId}
                supplierName={supplierName}
                onChoice={(next) =>
                  setMatchChoices((current) => ({ ...current, [selected.id]: next }))
                }
              />
            }
            log={selected}
            retailUnit={yieldUnit}
            quote={quote}
            currentRetailPrice={priceNumber}
            saving={saving || savingAll}
            savedMessage={savedMessage}
            errorMessage={shownError}
            stockOnHand={stockOnHand}
            stockMatched={stockMatched}
            alreadyInInventory={postedIds.has(selected.id)}
            readOnly={!canPost || (selected.canPost === false && !selected.invoiceNumber)}
            dispositionBusy={dispositionBusy}
            saveAllLabel={bulkLogs.length > 1 ? saveAllLabel : null}
            saveAllProgress={saveAllProgress}
            saveAllDisabled={
              !canPost || bulkLogs.some(lineNeedsPick) || bulkLogs.some(lineCatalogBlocked)
            }
            departmentBlocked={lineNeedsPick(selected)}
            catalogBlocked={lineCatalogBlocked(selected)}
            onSave={() => void handleSave()}
            onSaveAll={bulkLogs.length > 1 ? () => void handleSaveAll() : undefined}
            onNotReceived={() => void postDisposition('NOT_RECEIVED')}
            onRemoveFromList={() => void postDisposition('REMOVED')}
          />
          </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
