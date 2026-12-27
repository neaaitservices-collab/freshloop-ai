'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AlertTriangle, Check, ChevronDown, Mail, Plus, Printer, Search } from 'lucide-react';
import { useRole } from '@/components/auth/RoleProvider';
import { canEditSharedCatalogSubject } from '@/lib/auth/sharedCatalogAccess';
import { LazyPoEmailPanel } from '@/components/modals/lazyModals';
import { OrderRowMenu } from '@/components/features/orders/OrderRowMenu';
import { OrdersCompactHeader } from '@/components/features/orders/OrdersCompactHeader';
import { OrdersSupplierCard, type OrdersCardRow } from '@/components/features/orders/OrdersSupplierCard';
import { OrdersSupplierChips } from '@/components/features/orders/OrdersSupplierChips';
import { PurchaseOrderHistory } from '@/components/features/orders/PurchaseOrderHistory';
import { usePurchaseOrders } from '@/components/features/orders/usePurchaseOrders';
import {
  approvedOrderRows,
  caseWord,
  draftForSupplier,
  draftsForSuppliers,
  groupBySupplier,
  openOrderRows,
  ordersForSupplier,
  orderLine,
  purchaseOrderRecipientForSupplier,
  withSavedRecipient,
  type LineMark,
  type PoDraft,
  type SupplierDirectoryEntry,
} from '@/components/features/orders/supplierMail';
import { PageIntro } from '@/components/layout/PageIntro';
import { PageMain, ScrollTable } from '@/components/ui/layout';
import { Badge, type BadgeVariant } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { Toast } from '@/components/ui/Toast';
import { formatCurrency, formatUnits, stockUnitLabel } from '@/lib/domains/receiving/yieldPricing';
import { cn } from '@/lib/utils/cn';
import { fieldMatchesNeedle } from '@/lib/utils/searchNeedle';
import {
  applyBuyForecastToLevel,
  resolveBuyForecastConfig,
} from '@/lib/domains/inventory/forecasting';
import { forecastApprovalLines, listedForecastLines, stockAlertCounts } from '@/lib/domains/inventory/lowStock';
import { stockFromPar } from '@/lib/domains/inventory/parLevel';
import type { StockLevel } from '@/lib/domains/inventory/stock';
import { subscribeInventoryUpdated } from '@/lib/domains/inventory/inventoryEvents';
import {
  rowsForOrderAlert,
  type OrderAlertFocus,
} from '@/lib/domains/orders/orderAlertLink';
import {
  defaultOpenSupplier,
  filterGroupsByChip,
  filterGroupsBySearch,
  groupRowsBySupplier,
  moneyTotal,
  summaryStrip,
  supplierChips,
  supplierRowPreview,
  type OrdersLayoutRow,
} from '@/lib/domains/orders/ordersLayoutView';
import { z } from 'zod';
import { numericInput } from '@/lib/security/numericInput';
import { OrderingSettingsPanel } from '@/components/features/admin/OrderingSettingsPanel';
import type { ResolvedOrderingSettings } from '@/lib/domains/orders/orderingSettings';

const PAR_QUANTITY_MIN = 0;
const PAR_QUANTITY_MAX = 999;
const PAR_QUANTITY_STEP = 1;

function useDesktopOrdersLayout(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const media = window.matchMedia('(min-width: 768px)');
      media.addEventListener('change', onChange);
      return () => media.removeEventListener('change', onChange);
    },
    () => window.matchMedia('(min-width: 768px)').matches,
    () => false
  );
}

const parCasesInput = numericInput(z.number().finite().min(0).max(999));

type ForecastControls = {
  lookbackDays: number;
  leadTimeDays: number;
  safetyDays: number;
  seasonalFactor: number;
};

const DEFAULT_FORECAST_CONTROLS: ForecastControls = {
  lookbackDays: 7,
  leadTimeDays: 2,
  safetyDays: 1,
  seasonalFactor: 1,
};

function forecastConfigFor(controls: ForecastControls) {
  return resolveBuyForecastConfig({
    velocityLookbackDays: controls.lookbackDays,
    leadTimeDays: controls.leadTimeDays,
    safetyStockDays: controls.safetyDays,
    hooks: { seasonalFactor: controls.seasonalFactor },
  });
}

function buyListPath(controls: ForecastControls): string {
  const params = new URLSearchParams({
    lookbackDays: String(controls.lookbackDays),
    leadTimeDays: String(controls.leadTimeDays),
    safetyDays: String(controls.safetyDays),
    seasonalFactor: String(controls.seasonalFactor),
  });
  return `/api/orders/buy-list?${params.toString()}`;
}

function levelFromPatch(previous: StockLevel, patched: StockLevel, controls: ForecastControls): StockLevel {
  return applyBuyForecastToLevel(
    {
      ...patched,
      posSoldInWindow: previous.posSoldInWindow,
      posSalesDays: previous.posSalesDays,
    },
    forecastConfigFor(controls)
  );
}

async function pullBuyList(controls: ForecastControls): Promise<{
  levels: StockLevel[];
  orderingSettings?: ResolvedOrderingSettings;
}> {
  const response = await fetch(buyListPath(controls), { cache: 'no-store' });
  const json = (await response.json()) as {
    success?: boolean;
    levels?: StockLevel[];
    orderingSettings?: ResolvedOrderingSettings;
    error?: string;
  };
  if (!response.ok || !json.success || !Array.isArray(json.levels)) {
    throw new Error(json.error ?? 'Could not sync order list.');
  }
  return { levels: json.levels, orderingSettings: json.orderingSettings };
}

function casesLabel(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

function withOrderQty(row: StockLevel, orderCases: number): StockLevel {
  const pack = row.casePackSize > 0 ? row.casePackSize : 1;
  return {
    ...row,
    orderCases,
    orderCost: Number((orderCases * pack * row.unitCost).toFixed(2)),
  };
}

function defaultOrderCases(row: StockLevel): number {
  return row.suggestedCases ?? row.orderCases;
}

function orderQtyLabel(row: StockLevel, orderCases: number): string {
  const suggested = defaultOrderCases(row);
  if (orderCases !== suggested) return 'adjusted';
  return 'suggested';
}

function withPar(row: StockLevel, parCases: number, controls: ForecastControls): StockLevel {
  return applyBuyForecastToLevel(
    {
      ...row,
      ...stockFromPar({
        onHand: row.onHand,
        casePackSize: row.casePackSize,
        unitCost: row.unitCost,
        parCases,
      }),
      posSoldInWindow: row.posSoldInWindow,
      posSalesDays: row.posSalesDays,
    },
    forecastConfigFor(controls)
  );
}

function needsAttention(row: StockLevel, mark: LineMark | undefined): boolean {
  return row.low || mark === 'approved' || mark === 'sent';
}

function placeOnOrder(row: StockLevel): StockLevel {
  if (row.low && row.orderCases > 0) return row;
  const orderCases = 1;
  return {
    ...row,
    low: true,
    orderCases,
    orderCost: Number((orderCases * row.casePackSize * row.unitCost).toFixed(2)),
  };
}

function statusLabel(row: StockLevel, mark: LineMark | undefined): string {
  if (mark === 'sent') return 'On order';
  if (mark === 'approved') return 'Approved';
  if (row.low) return `Order ${row.orderCases}`;
  return 'In stock';
}

function statusVariant(row: StockLevel, mark: LineMark | undefined): BadgeVariant {
  if (mark === 'sent') return 'success';
  if (mark === 'approved') return 'ocean';
  if (row.low) return 'warning';
  return 'neutral';
}

export function BuyList({
  levels: initialLevels,
  alertFocus = null,
  initialSuppliers,
  initialOrderingSettings,
}: {
  levels: StockLevel[] | null;
  alertFocus?: OrderAlertFocus | null;
  initialSuppliers?: SupplierDirectoryEntry[];
  initialOrderingSettings?: ResolvedOrderingSettings | null;
}) {
  const { activeUser } = useRole();
  const canEditCatalog = Boolean(
    activeUser &&
      canEditSharedCatalogSubject({
        role: activeUser.role,
        extraRoles: activeUser.extraRoles,
      })
  );
  const loading = initialLevels === null;
  const [levels, setLevels] = useState<StockLevel[]>(() => initialLevels ?? []);
  const confirmedLevelsRef = useRef<Map<string, StockLevel>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [levelSyncWarning, setLevelSyncWarning] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [supplierDirectory, setSupplierDirectory] = useState<SupplierDirectoryEntry[]>(
    () => initialSuppliers ?? []
  );
  const [directoryReady, setDirectoryReady] = useState(() => initialSuppliers !== undefined);
  const [drafts, setDrafts] = useState<PoDraft[]>([]);
  const [draftIndex, setDraftIndex] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [manualIds, setManualIds] = useState<string[]>([]);
  const [savingSupplierId, setSavingSupplierId] = useState<string | null>(null);
  const [stockOpen, setStockOpen] = useState<Record<string, boolean>>({});
  const [quietOpen, setQuietOpen] = useState(false);
  const saveTimers = useRef<Record<string, number>>({});
  const [printedAt, setPrintedAt] = useState('');
  const [forecast, setForecast] = useState<ForecastControls>(DEFAULT_FORECAST_CONTROLS);
  const forecastRef = useRef(forecast);
  forecastRef.current = forecast;
  const forecastTouched = useRef(false);
  const forecastRequest = useRef(0);
  const [forecastSyncing, setForecastSyncing] = useState(false);
  const desktopLayout = useDesktopOrdersLayout();
  const [supplierChip, setSupplierChip] = useState('all');
  const [openOverride, setOpenOverride] = useState<{ key: string; supplier: string | null } | null>(null);
  const [expandedSuppliers, setExpandedSuppliers] = useState<Record<string, boolean>>({});
  const [historySupplier, setHistorySupplier] = useState<string | null>(null);
  const [printSupplier, setPrintSupplier] = useState<string | null>(null);
  const [orderQtyOverrides, setOrderQtyOverrides] = useState<Record<string, number>>({});
  const [activeOrderingSettings, setActiveOrderingSettings] = useState<ResolvedOrderingSettings | null>(
    () => initialOrderingSettings ?? null
  );
  const [orderingSettingsOpen, setOrderingSettingsOpen] = useState(false);

  const {
    orders: purchaseOrders,
    ordersLoading,
    historyReady,
    historyLoading,
    retryHistory,
    marks,
    supplierIssues,
    savingSupplier: savingPoSupplier,
    savePurchaseOrder,
  } = usePurchaseOrders({
    levels,
    supplierDirectory,
    directoryReady,
    drafts,
    onError: setError,
  });

  useEffect(() => {
    setPrintedAt(new Date().toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }));
  }, []);

  useEffect(() => {
    if (!initialLevels?.length) return;
    setOrderQtyOverrides((prev) => {
      if (Object.keys(prev).length > 0) return prev;
      return Object.fromEntries(initialLevels.map((row) => [row.productId, defaultOrderCases(row)]));
    });
  }, [initialLevels]);

  useEffect(() => {
    if (!printSupplier) return;
    const frame = window.requestAnimationFrame(() => {
      window.print();
    });
    const done = () => setPrintSupplier(null);
    window.addEventListener('afterprint', done);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('afterprint', done);
    };
  }, [printSupplier]);

  useEffect(() => {
    if (!purchaseOrders) return;
    setDrafts((current) => {
      if (current.length === 0) return current;
      let changed = false;
      const next = current.map((item) => {
        const filled = withSavedRecipient(item, purchaseOrders);
        if (filled.to !== item.to || filled.supplierId !== item.supplierId) changed = true;
        return filled;
      });
      return changed ? next : current;
    });
  }, [purchaseOrders]);

  useEffect(() => {
    if (initialSuppliers !== undefined) return;
    let cancelled = false;
    void fetch('/api/admin/suppliers', { cache: 'no-store' })
      .then(async (response) => {
        const json = (await response.json()) as {
          success?: boolean;
          suppliers?: Array<{ id?: string; name?: string; contactEmail?: string | null }>;
        };
        if (cancelled || !response.ok || !json.success || !Array.isArray(json.suppliers)) return;
        const next: SupplierDirectoryEntry[] = [];
        for (const row of json.suppliers) {
          if (typeof row.name !== 'string' || !row.name.trim()) continue;
          next.push({
            id: typeof row.id === 'string' ? row.id : null,
            name: row.name,
            contactEmail: typeof row.contactEmail === 'string' ? row.contactEmail : null,
          });
        }
        setSupplierDirectory(next);
      })
      .catch(() => {
        /* Leave the recipient blank until someone types one. */
      })
      .finally(() => {
        if (!cancelled) setDirectoryReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, [initialSuppliers]);

  const replaceFromBuyList = useCallback((controls: ForecastControls) => {
    const requestId = ++forecastRequest.current;
    setForecastSyncing(true);
    void pullBuyList(controls)
      .then((payload) => {
        if (requestId !== forecastRequest.current) return;
        setLevelSyncWarning(null);
        if (payload.orderingSettings) setActiveOrderingSettings(payload.orderingSettings);
        setOrderQtyOverrides(
          Object.fromEntries(
            payload.levels.map((row) => [row.productId, defaultOrderCases(row)])
          )
        );
        setLevels(payload.levels);
      })
      .catch((err: unknown) => {
        if (requestId !== forecastRequest.current) return;
        const message = err instanceof Error ? err.message : 'Could not sync order list.';
        setLevelSyncWarning(message);
      })
      .finally(() => {
        if (requestId === forecastRequest.current) setForecastSyncing(false);
      });
  }, []);

  useEffect(() => {
    const syncFromServer = () => {
      replaceFromBuyList(forecastRef.current);
    };
    return subscribeInventoryUpdated(() => syncFromServer());
  }, [replaceFromBuyList]);

  useEffect(() => {
    if (!forecastTouched.current) return;
    const timer = window.setTimeout(() => {
      replaceFromBuyList(forecast);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [forecast, replaceFromBuyList]);

  const draftKey = drafts
    .map((item) => `${item.supplier}:${item.productIds.join(',')}`)
    .join('|');

  useEffect(() => {
    if (!draftKey) return;
    document.getElementById('po-email')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [draftKey]);

  const orderingLevels = useMemo(() => {
    const source = alertFocus ? rowsForOrderAlert(levels, alertFocus) : levels;
    return source.map((row) => {
      const placed = manualIds.includes(row.productId) ? placeOnOrder(row) : row;
      const orderCases =
        orderQtyOverrides[row.productId] ?? defaultOrderCases(placed);
      return withOrderQty(placed, orderCases);
    });
  }, [levels, manualIds, alertFocus, orderQtyOverrides]);
  const supplierChoices = useMemo(
    () => [...new Set(levels.map((row) => row.supplier))].sort((a, b) => a.localeCompare(b)),
    [levels]
  );
  const grouped = useMemo(() => groupBySupplier(orderingLevels), [orderingLevels]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return grouped;
    const next: Record<string, StockLevel[]> = {};
    for (const [supplier, rows] of Object.entries(grouped)) {
      const supplierHit = supplier.toLowerCase().includes(needle);
      const hit = supplierHit ? rows : rows.filter((row) => row.name.toLowerCase().includes(needle));
      if (hit.length > 0) next[supplier] = hit;
    }
    return next;
  }, [grouped, query]);

  const supplierNames = useMemo(() => {
    return Object.keys(filtered).sort((a, b) => {
      const aOpen = openOrderRows(filtered[a] ?? [], marks).length > 0 ? 0 : 1;
      const bOpen = openOrderRows(filtered[b] ?? [], marks).length > 0 ? 0 : 1;
      return aOpen - bOpen || a.localeCompare(b);
    });
  }, [filtered, marks]);

  const orderingNames = supplierNames.filter((supplier) =>
    (filtered[supplier] ?? []).some((row) => needsAttention(row, marks[row.productId]))
  );
  const quietNames = supplierNames.filter((supplier) => !orderingNames.includes(supplier));
  const listedNames = alertFocus || query.trim() ? supplierNames : orderingNames;

  const alertDraftKey = alertFocus
    ? `${alertFocus.alert}:${alertFocus.department}:${orderingLevels
        .map((row) => row.productId)
        .sort()
        .join(',')}`
    : '';
  const alertDraftOpened = useRef('');

  useEffect(() => {
    if (!alertFocus || !directoryReady || !alertDraftKey || orderingLevels.length === 0) return;
    if (alertDraftOpened.current === alertDraftKey) return;
    alertDraftOpened.current = alertDraftKey;
    const groupedRows = groupBySupplier(orderingLevels);
    const next = draftsForSuppliers(
      Object.keys(groupedRows).map((supplier) => ({
        supplier,
        rows: groupedRows[supplier] ?? [],
      })),
      supplierDirectory
    )
      .map((item) => withSavedRecipient(item, purchaseOrders ?? []))
      .filter((item) => item.productIds.length > 0);
    if (next.length === 0) return;
    setDrafts(next);
    setDraftIndex(0);
  }, [alertFocus, alertDraftKey, directoryReady, orderingLevels, supplierDirectory, purchaseOrders]);

  const activeOrders = useMemo(
    () =>
      Object.keys(grouped)
        .map((supplier) => {
          const open = openOrderRows(grouped[supplier] ?? [], marks);
          const approved = approvedOrderRows(grouped[supplier] ?? [], marks);
          return {
            supplier,
            open,
            approved,
            suggested: open.reduce((sum, row) => sum + row.orderCost, 0),
            approvedCost: approved.reduce((sum, row) => sum + row.orderCost, 0),
          };
        })
        .filter((group) => group.open.length > 0)
        .sort((a, b) => a.supplier.localeCompare(b.supplier)),
    [grouped, marks]
  );

  const openCount = activeOrders.reduce((sum, group) => sum + group.open.length, 0);
  const stockAlerts = useMemo(() => stockAlertCounts(orderingLevels), [orderingLevels]);
  const orderCost = activeOrders.reduce((sum, group) => sum + group.suggested, 0);
  const approvedCount = activeOrders.reduce((sum, group) => sum + group.approved.length, 0);
  const forecastLines = useMemo(
    () => forecastApprovalLines(orderingLevels, (row) => marks[row.productId] === 'sent'),
    [orderingLevels, marks]
  );
  const forecastBannerCount = useMemo(
    () => listedForecastLines(orderingLevels, (row) => marks[row.productId] === 'sent').length,
    [orderingLevels, marks]
  );

  const restoreParLevel = (productId: string) => {
    const previous = confirmedLevelsRef.current.get(productId);
    if (!previous) return;
    setLevels((current) =>
      current.map((item) => (item.productId === productId ? previous : item))
    );
    confirmedLevelsRef.current.delete(productId);
  };

  const changePar = (productId: string, raw: string) => {
    if (!canEditCatalog) return;
    window.clearTimeout(saveTimers.current[productId]);
    const parsed = parCasesInput.safeParse(raw);
    if (!parsed.success) return;
    const parCases = parsed.data;
    let nextRow: StockLevel | null = null;
    setLevels((current) => {
      if (!confirmedLevelsRef.current.has(productId)) {
        const previous = current.find((row) => row.productId === productId);
        if (previous) confirmedLevelsRef.current.set(productId, previous);
      }
      return current.map((row) => {
        if (row.productId !== productId) return row;
        nextRow = withPar(row, parCases, forecastRef.current);
        return nextRow;
      });
    });
    saveTimers.current[productId] = window.setTimeout(() => {
      if (nextRow) void savePar(nextRow);
    }, 400);
  };

  const saveSupplier = async (row: StockLevel, supplier: string) => {
    if (!canEditCatalog) return false;
    const next = supplier.trim();
    if (!next || next === row.supplier) return true;
    setSavingSupplierId(row.productId);
    setError(null);
    try {
      const response = await fetch('/api/inventory/levels', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId: row.productId, supplier: next }),
      });
      const json = await response.json();
      if (!response.ok || !json.success) {
        setError(json.error || 'The supplier could not be saved.');
        return false;
      }
      const patched = json.level as StockLevel | undefined;
      if (!patched) {
        setError('The supplier could not be saved.');
        return false;
      }
      setLevels((current) =>
        current.map((item) =>
          item.productId === row.productId ? levelFromPatch(item, patched, forecastRef.current) : item
        )
      );
      window.dispatchEvent(new CustomEvent('freshloop-inventory-updated'));
      return true;
    } catch {
      setError('The supplier could not be saved.');
      return false;
    } finally {
      setSavingSupplierId(null);
    }
  };

  const addToOrder = (productId: string) => {
    setManualIds((current) => (current.includes(productId) ? current : [...current, productId]));
    setQuery('');
  };

  const onThisOrder = (row: StockLevel) =>
    marks[row.productId] === 'sent' || manualIds.includes(row.productId) || row.low;

  const commitPar = (row: StockLevel, raw: string) => {
    if (!canEditCatalog) return;
    window.clearTimeout(saveTimers.current[row.productId]);
    const parsed = parCasesInput.safeParse(raw);
    if (!parsed.success) return;
    const next = withPar(row, parsed.data, forecastRef.current);
    setLevels((current) => {
      if (!confirmedLevelsRef.current.has(row.productId)) {
        const previous = current.find((item) => item.productId === row.productId);
        if (previous) confirmedLevelsRef.current.set(row.productId, previous);
      }
      return current.map((item) => (item.productId === row.productId ? next : item));
    });
    void savePar(next);
  };

  const savePar = async (row: StockLevel) => {
    if (!canEditCatalog) return;
    setSavingId(row.productId);
    setError(null);
    try {
      const response = await fetch('/api/inventory/levels', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId: row.productId, parCases: row.parCases }),
      });
      const json = await response.json();
      if (!response.ok || !json.success) {
        setError(json.error || 'The alert level could not be saved.');
        restoreParLevel(row.productId);
        return;
      }
      const patched = json.level as StockLevel | undefined;
      if (!patched) {
        setError('The alert level could not be saved.');
        restoreParLevel(row.productId);
        return;
      }
      confirmedLevelsRef.current.delete(row.productId);
      setLevels((current) =>
        current.map((item) =>
          item.productId === row.productId ? levelFromPatch(item, patched, forecastRef.current) : item
        )
      );
      window.dispatchEvent(new CustomEvent('freshloop-inventory-updated'));
    } catch {
      setError('The alert level could not be saved.');
      restoreParLevel(row.productId);
    } finally {
      setSavingId(null);
    }
  };

  const rowsForPo = (group: (typeof activeOrders)[number]) =>
    group.approved.length > 0 ? group.approved : group.open;

  const lineQuantitiesForRows = (rows: readonly StockLevel[]) => {
    const record: Record<string, number> = {};
    for (const row of rows) {
      record[row.productId] = row.orderCases;
    }
    return record;
  };

  const saveRowsWithQuantities = async (rows: readonly StockLevel[], status: 'APPROVED' | 'SENT') => {
    const eligible = rows.filter((row) => row.low && (status === 'SENT' || marks[row.productId] !== 'sent'));
    const groupedRows = groupBySupplier([...eligible]);
    for (const [supplier, groupRows] of Object.entries(groupedRows)) {
      const directoryRecipient = purchaseOrderRecipientForSupplier(
        supplier,
        supplierDirectory,
        drafts
      );
      const recipient = withSavedRecipient(
        {
          supplier,
          supplierId: directoryRecipient.supplierId,
          to: directoryRecipient.to,
          subject: '',
          body: '',
          productIds: groupRows.map((row) => row.productId),
        },
        purchaseOrders ?? []
      );
      const body = groupRows.map((row) => `${orderLine(row)}\t${row.productId}`).join('\n');
      const response = await fetch('/api/orders/purchase-order-email', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          supplierId: recipient.supplierId,
          supplierName: supplier,
          to: recipient.to,
          subject: `Supermarket Purchase Order - ${supplier}`,
          body,
          productIds: groupRows.map((row) => row.productId),
          status,
          lineQuantities: lineQuantitiesForRows(groupRows),
        }),
      });
      const json = (await response.json()) as { success?: boolean; error?: string };
      if (!response.ok || !json.success) {
        setError(json.error ?? 'The purchase order could not be saved.');
      }
    }
  };

  const approve = (productId: string) => {
    if (marks[productId] === 'sent') return;
    const row = orderingLevels.find((item) => item.productId === productId);
    if (!row) return;
    void saveRowsWithQuantities([row], 'APPROVED');
  };

  const approveRows = (rows: StockLevel[]) => {
    void saveRowsWithQuantities(rows, 'APPROVED');
  };

  const approveAllForecasted = () => {
    if (forecastLines.length === 0) return;
    approveRows(forecastLines);
    setToast(`${forecastLines.length} forecasted line${forecastLines.length === 1 ? '' : 's'} approved`);
  };

  const activeDraftIndex = drafts.length === 0 ? 0 : Math.min(draftIndex, drafts.length - 1);

  const openDrafts = (next: PoDraft[]) => {
    const list = next
      .map((item) => withSavedRecipient(item, purchaseOrders ?? []))
      .filter((item) => item.productIds.length > 0);
    if (list.length === 0) return;
    setDrafts(list);
    setDraftIndex(0);
  };

  const needle = query.trim().toLowerCase();
  const matches = needle
    ? (alertFocus ? orderingLevels : levels)
        .filter(
          (row) =>
            fieldMatchesNeedle(row.name, needle) ||
            fieldMatchesNeedle(row.supplier, needle)
        )
        .slice(0, 8)
    : [];

  const renderRows = (supplier: string, rows: StockLevel[]) => {
    const attention = rows.filter((row) => needsAttention(row, marks[row.productId]));
    const resting = rows.filter((row) => !needsAttention(row, marks[row.productId]));
    const showResting =
      Boolean(alertFocus) || attention.length === 0 || stockOpen[supplier] || query.trim().length > 0;
    const visible = showResting ? rows : attention;

    return (
      <>
        <ScrollTable className="hidden md:block">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="bg-slate-950/80 text-[10px] uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-2.5 font-bold">Item</th>
                <th className="px-4 py-2.5 text-right font-bold">On hand</th>
                <th className="px-4 py-2.5 text-right font-bold">Order amount</th>
                <th className="px-4 py-2.5 text-center font-bold">Alert level</th>
                <th className="px-4 py-2.5 font-bold">Status</th>
                <th className="px-4 py-2.5 text-right font-bold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {visible.map((row) => (
                <tr key={row.productId} className={row.low ? 'bg-amber-950/15' : undefined}>
                  <td className="px-4 py-2.5">
                    <p className="font-bold text-slate-100">{row.name}</p>
                    {canEditCatalog ? (
                      <SupplierField
                        row={row}
                        saving={savingSupplierId === row.productId}
                        onCommit={(value) => saveSupplier(row, value)}
                        compact
                      />
                    ) : (
                      <p className="mt-1 text-[10px] font-bold text-slate-400">{row.supplier}</p>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-right font-mono text-xs text-slate-300">
                    {formatUnits(row.onHand)} {stockUnitLabel(row.unitType)}
                    <span className="block text-[11px] text-slate-500">
                      {casesLabel(row.onHandCases)} {caseWord(row.onHandCases)}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <OrderAmount row={row} />
                  </td>
                  <td className="px-4 py-2.5 text-center">
                    {canEditCatalog ? (
                      <ParForecastField
                        row={row}
                        saving={savingId === row.productId}
                        onChange={changePar}
                        onCommit={(value) => commitPar(row, value)}
                      />
                    ) : (
                      <span className="font-mono text-xs font-bold text-slate-300">{row.parCases}</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5">
                    <StatusBadge row={row} mark={marks[row.productId]} />
                  </td>
                  <td className="px-4 py-2.5">
                    <LineActions
                      row={row}
                      mark={marks[row.productId]}
                      onOrder={onThisOrder(row)}
                      onAdd={() => addToOrder(row.productId)}
                      onEmail={() =>
                        openDrafts([draftForSupplier(supplier, [row], supplierDirectory)])
                      }
                      locked={!historyReady}
                      onApprove={() => approve(row.productId)}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollTable>
        {attention.length > 0 && resting.length > 0 && !query.trim() ? (
          <button
            type="button"
            onClick={() => setStockOpen((current) => ({ ...current, [supplier]: !current[supplier] }))}
            className="flex w-full items-center justify-center gap-1 border-t border-slate-800/80 px-3 py-2 text-[11px] font-bold uppercase tracking-wider text-slate-500 hover:text-blue-300/90"
          >
            <ChevronDown className={`h-3.5 w-3.5 transition ${stockOpen[supplier] ? 'rotate-180' : ''}`} />
            {stockOpen[supplier] ? 'Hide in-stock items' : `Show ${resting.length} in stock`}
          </button>
        ) : null}
      </>
    );
  };

  const renderSupplier = (supplier: string) => {
    const rows = filtered[supplier] ?? [];
    const toOrder = openOrderRows(rows, marks);
    const approved = approvedOrderRows(rows, marks);
    const groupSend = approved.length > 0 ? approved : toOrder;
    const groupCost = toOrder.reduce((sum, row) => sum + row.orderCost, 0);
    const directoryMatch = supplierDirectory.find(
      (entry) => entry.name.trim().toLowerCase() === supplier.trim().toLowerCase()
    );
    const history = ordersForSupplier(
      supplier,
      directoryMatch?.id ?? null,
      purchaseOrders ?? []
    );
    return (
      <Card key={supplier} className="overflow-hidden">
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <CardTitle className="truncate text-base">{supplier}</CardTitle>
            <CardDescription>
              {toOrder.length > 0
                ? `${toOrder.length} to order · ${formatCurrency(groupCost)}`
                : 'Nothing to order'}
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              className="text-xs"
              disabled={
                !historyReady ||
                savingPoSupplier === supplier ||
                toOrder.length === 0 ||
                approved.length === toOrder.length
              }
              onClick={() => approveRows(toOrder)}
            >
              <Check className="h-3.5 w-3.5" />
              Approve group
            </Button>
            <Button
              variant={approved.length > 0 ? 'success' : 'secondary'}
              className="text-xs"
              disabled={groupSend.length === 0}
              onClick={() => openDrafts([draftForSupplier(supplier, groupSend, supplierDirectory)])}
            >
              <Mail className="h-3.5 w-3.5" />
              Draft group email
            </Button>
          </div>
        </CardHeader>
        {supplierIssues[supplier] ? (
          <p role="alert" className="px-4 pb-2 text-sm text-rose-200 sm:px-6">
            {supplierIssues[supplier]}
          </p>
        ) : null}
        <PurchaseOrderHistory orders={history} loading={ordersLoading} />
        {renderRows(supplier, rows)}
      </Card>
    );
  };

  const layoutRow = (row: StockLevel): OrdersLayoutRow => ({
    id: row.productId,
    name: row.name,
    supplier: row.supplier,
    belowPar: row.low,
    lineCost: row.orderCost,
  });
  const summaryRows = (alertFocus ? supplierNames : orderingNames).flatMap((supplier) =>
    (grouped[supplier] ?? [])
      .filter((row) => Boolean(alertFocus) || needsAttention(row, marks[row.productId]))
      .map(layoutRow)
  );
  const phoneSummary = summaryStrip(summaryRows);
  const phoneRows = (alertFocus || query.trim() ? supplierNames : orderingNames).flatMap((supplier) => {
    const rows = filtered[supplier] ?? [];
    const shown = alertFocus || query.trim() ? rows : rows.filter((row) => needsAttention(row, marks[row.productId]));
    return shown.map(layoutRow);
  });
  const phoneGroups = filterGroupsBySearch(groupRowsBySupplier(phoneRows), query);
  const phoneChipOptions = supplierChips(phoneGroups).map((chip) => ({
    id: chip.id,
    label: chip.supplier ?? 'All',
    count: chip.count,
  }));
  const activeChip = phoneChipOptions.some((chip) => chip.id === supplierChip) ? supplierChip : 'all';
  const visiblePhoneGroups = filterGroupsByChip(phoneGroups, activeChip);
  const focusSupplier = alertFocus ? (orderingLevels[0]?.supplier ?? null) : null;
  const openKey = `${focusSupplier ?? ''}|${activeChip}|${visiblePhoneGroups.map((group) => group.supplier).join('\n')}`;
  const openSupplier =
    openOverride?.key === openKey ? openOverride.supplier : defaultOpenSupplier(visiblePhoneGroups, focusSupplier);
  const reviewSupplier = drafts[activeDraftIndex]?.supplier ?? null;
  const levelById = new Map(orderingLevels.map((row) => [row.productId, row]));
  const sheetOrders = printSupplier
    ? activeOrders.filter((group) => group.supplier === printSupplier)
    : activeOrders;
  const sheetTotal = sheetOrders.reduce((sum, group) => sum + group.suggested, 0);

  const stepPar = (productId: string, direction: -1 | 1) => {
    if (!canEditCatalog) return;
    const row = levels.find((item) => item.productId === productId);
    if (!row) return;
    const next = Math.min(
      PAR_QUANTITY_MAX,
      Math.max(PAR_QUANTITY_MIN, row.parCases + direction * PAR_QUANTITY_STEP)
    );
    if (next === row.parCases) return;
    commitPar(row, String(next));
  };

  const stepOrderQty = (productId: string, direction: -1 | 1) => {
    const row = levelById.get(productId);
    if (!row) return;
    const current = orderQtyOverrides[productId] ?? defaultOrderCases(row);
    const next = Math.min(
      PAR_QUANTITY_MAX,
      Math.max(PAR_QUANTITY_MIN, current + direction * PAR_QUANTITY_STEP)
    );
    if (next === current) return;
    setOrderQtyOverrides((prev) => ({ ...prev, [productId]: next }));
  };

  const setForecastControls = (next: ForecastControls) => {
    forecastTouched.current = true;
    setForecast(next);
  };

  const emailPanel =
    drafts.length > 0 ? (
      <LazyPoEmailPanel
        drafts={drafts}
        activeIndex={activeDraftIndex}
        onActiveIndex={setDraftIndex}
        onChange={(next) =>
          setDrafts((current) => current.map((item, index) => (index === activeDraftIndex ? next : item)))
        }
        sendEnabled={historyReady}
        onClose={() => {
          setDrafts([]);
          setDraftIndex(0);
        }}
        onDelivered={(item) => {
          const rowsForDraft = item.productIds
            .map((id) => orderingLevels.find((row) => row.productId === id))
            .filter((row): row is StockLevel => Boolean(row));
          void fetch('/api/orders/purchase-order-email', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              supplierId: item.supplierId,
              supplierName: item.supplier,
              to: item.to,
              subject: item.subject,
              body: item.body,
              productIds: item.productIds,
              status: 'SENT',
              lineQuantities: lineQuantitiesForRows(rowsForDraft),
            }),
          }).then(async (response) => {
            if (!response.ok) {
              setError('The purchase order could not be saved.');
              return;
            }
            retryHistory();
          });
        }}
      />
    ) : null;

  const renderSearchMatches = () =>
    needle ? (
      <Card className="overflow-hidden">
        {matches.length === 0 ? (
          <CardBody className="py-4 text-sm text-slate-400">No item matches that search.</CardBody>
        ) : (
          <ul>
            {matches.map((row) => {
              const listed = onThisOrder(row);
              return (
                <li
                  key={row.productId}
                  className="flex flex-col gap-2 border-b border-slate-800/80 px-4 py-3 last:border-0 sm:flex-row sm:items-center"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold text-slate-100">{row.name}</p>
                    <p className="font-mono text-[11px] text-slate-500">
                      {formatUnits(row.onHand)} {stockUnitLabel(row.unitType)} on hand
                    </p>
                  </div>
                  {canEditCatalog ? (
                    <SupplierField
                      row={row}
                      saving={savingSupplierId === row.productId}
                      onCommit={(value) => saveSupplier(row, value)}
                    />
                  ) : (
                    <p className="text-[10px] font-bold text-slate-400">{row.supplier}</p>
                  )}
                  <Button
                    variant={listed ? 'secondary' : 'success'}
                    className="text-xs"
                    disabled={listed}
                    onClick={() => addToOrder(row.productId)}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {listed ? 'On the order' : 'Add to order'}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    ) : null;

  const renderPhoneCard = (supplier: string, rows: readonly OrdersLayoutRow[]) => {
    const preview = supplierRowPreview(rows, expandedSuppliers[supplier] === true);
    const stockRows = rows.flatMap((item) => {
      const row = levelById.get(item.id);
      return row ? [row] : [];
    });
    const toOrder = openOrderRows(stockRows, marks);
    const approved = approvedOrderRows(stockRows, marks);
    const groupSend = approved.length > 0 ? approved : toOrder;
    const directoryMatch = supplierDirectory.find(
      (entry) => entry.name.trim().toLowerCase() === supplier.trim().toLowerCase()
    );
    const history = ordersForSupplier(supplier, directoryMatch?.id ?? null, purchaseOrders ?? []);
    const toCardRow = (row: StockLevel): OrdersCardRow => {
      const mark = marks[row.productId];
      const orderCases = row.orderCases;
      const parSummary = `Par ${casesLabel(row.parCases)} cs · ${row.orderBreakdown?.shortReason ?? 'Par'}`;
      return {
        id: row.productId,
        name: row.name,
        onHandLine: `${formatUnits(row.onHand)} on hand · ${casesLabel(row.onHandCases)} cs`,
        costLabel: formatCurrency(row.orderCost),
        quantityLabel: casesLabel(orderCases),
        canDecrease: orderCases > PAR_QUANTITY_MIN,
        canIncrease: orderCases < PAR_QUANTITY_MAX,
        saving: savingId === row.productId,
        approveLabel: mark === 'approved' || mark === 'sent' ? 'Approved' : 'Approve',
        approveDisabled: !historyReady || mark === 'sent' || mark === 'approved' || !row.low,
        readOnlyQuantity: false,
        quantitySubLabel: orderQtyLabel(row, orderCases),
        parSummaryLine: parSummary,
        breakdown: row.orderBreakdown ?? null,
        supplierControl: canEditCatalog ? (
          <OrderRowMenu
            itemName={row.name}
            parControl={
              <ParForecastField
                row={row}
                saving={savingId === row.productId}
                onChange={(productId, value) => changePar(productId, value)}
                onCommit={(value) => commitPar(row, value)}
              />
            }
            supplierControl={
              <SupplierField
                row={row}
                saving={savingSupplierId === row.productId}
                onCommit={(value) => saveSupplier(row, value)}
                compact
              />
            }
          />
        ) : null,
      };
    };
    const cardRows = preview.visible.flatMap((item) => {
      const row = levelById.get(item.id);
      return row ? [toCardRow(row)] : [];
    });
    const approvalRows = stockRows.map(toCardRow);
    const itemLabel = rows.length === 1 ? 'item' : 'items';
    return (
      <OrdersSupplierCard
        key={supplier}
        supplier={supplier}
        meta={`${rows.length} ${itemLabel} · ${formatCurrency(moneyTotal(rows.map((row) => row.lineCost)))}`}
        open={openSupplier === supplier}
        onToggle={() =>
          setOpenOverride({
            key: openKey,
            supplier: openSupplier === supplier ? null : supplier,
          })
        }
        onReview={() => {
          setOpenOverride({ key: openKey, supplier });
          if (quietNames.includes(supplier)) setQuietOpen(true);
          openDrafts([draftForSupplier(supplier, groupSend, supplierDirectory)]);
        }}
        reviewDisabled={groupSend.length === 0}
        onPdf={() => setPrintSupplier(supplier)}
        pdfDisabled={toOrder.length === 0}
        onShowHistory={() => setHistorySupplier((current) => (current === supplier ? null : supplier))}
        history={
          historySupplier === supplier ? <PurchaseOrderHistory orders={history} loading={ordersLoading} /> : null
        }
        reviewing={reviewSupplier === supplier}
        onApproveGroup={() => approveRows(toOrder)}
        approveGroupDisabled={
          !historyReady || savingPoSupplier === supplier || toOrder.length === 0 || approved.length === toOrder.length
        }
        rows={cardRows}
        approvals={approvalRows}
        moreLabel={preview.moreLabel}
        onShowMore={() => setExpandedSuppliers((current) => ({ ...current, [supplier]: true }))}
        onDecrease={(id) => stepOrderQty(id, -1)}
        onIncrease={(id) => stepOrderQty(id, 1)}
        onApprove={(id) => approve(id)}
        issue={supplierIssues[supplier] ?? null}
        emailPanel={null}
      />
    );
  };

  const phoneLayout = (
    <div className="space-y-3 md:hidden">
      {error ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-900/50 bg-rose-950/30 px-4 py-3">
          <p className="text-sm font-semibold text-rose-400">{error}</p>
          {!historyReady && !ordersLoading ? (
            <Button type="button" variant="secondary" className="text-xs" disabled={historyLoading} onClick={retryHistory}>
              Retry
            </Button>
          ) : null}
        </div>
      ) : null}
      {levelSyncWarning ? (
        <p className="rounded-xl border border-amber-900/50 bg-amber-950/30 px-4 py-3 text-sm text-amber-200">
          {levelSyncWarning}
        </p>
      ) : null}
      <OrdersCompactHeader
        forecastLabel={
          activeOrderingSettings
            ? `${activeOrderingSettings.lookbackDays}d · ${
                activeOrderingSettings.deliveryDays +
                activeOrderingSettings.nextOrderDays +
                activeOrderingSettings.safetyDays
              }d cover`
            : `Forecast ${forecast.lookbackDays}d · ${forecast.leadTimeDays}d · ${forecast.safetyDays}d`
        }
        loading={loading}
        summary={{
          belowPar: phoneSummary.belowPar,
          totalLabel: formatCurrency(phoneSummary.total),
          suppliers: phoneSummary.suppliers,
        }}
        orderingSettingsOpen={orderingSettingsOpen}
        onOrderingSettingsToggle={() => setOrderingSettingsOpen((open) => !open)}
        orderingSettingsPanel={
          <OrderingSettingsPanel
            layout="compact"
            onSaved={() => {
              replaceFromBuyList(forecastRef.current);
              setOrderingSettingsOpen(false);
            }}
          />
        }
        forecastControls={
          <>
            <ForecastBar fieldsOnly value={forecast} onChange={setForecastControls} />
            <div className="mt-3 flex flex-col gap-2">
              <Button
                variant="primary"
                className="text-xs"
                disabled={!historyReady || forecastSyncing || forecastLines.length === 0}
                onClick={approveAllForecasted}
              >
                <Check className="h-3.5 w-3.5" />
                {forecastSyncing ? 'Syncing list…' : 'Approve forecasted POs'}
              </Button>
              <Button
                variant="success"
                className="text-xs"
                disabled={openCount === 0}
                onClick={() =>
                  openDrafts(
                    draftsForSuppliers(
                      activeOrders.map((group) => ({
                        supplier: group.supplier,
                        rows: group.open,
                      })),
                      supplierDirectory
                    )
                  )
                }
              >
                <Mail className="h-3.5 w-3.5" />
                Draft bulk email
              </Button>
            </div>
          </>
        }
      />
      {alertFocus ? (
        <p className="rounded-xl border border-emerald-900/50 bg-emerald-950/30 px-3 py-2 text-sm text-emerald-100">
          {alertFocus.name} ·{' '}
          {alertFocus.alert === 'below-par'
            ? `${orderingLevels.length} below par, filled to par on a new order.`
            : alertFocus.alert === 'short-dated'
              ? `${orderingLevels.length} short-dated, on this order so the next order can be cut.`
              : `${orderingLevels.length} flagged. Below-par lines are filled to par. Short-dated lines are here to cut.`}
        </p>
      ) : null}
      <label className="relative block w-full">
        <span className="sr-only">Search orders</span>
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search item or supplier"
          className="py-2.5 pl-9 text-sm"
        />
      </label>
      {renderSearchMatches()}
      <OrdersSupplierChips chips={phoneChipOptions} selectedId={activeChip} onSelect={setSupplierChip} />
      {loading ? (
        <div className="space-y-2">
          {Array.from({ length: 4 }, (_, index) => (
            <span key={index} className="block h-16 animate-pulse rounded-2xl bg-slate-800/80" />
          ))}
        </div>
      ) : null}
      {!loading && visiblePhoneGroups.length === 0 ? (
        <p className="py-6 text-center text-sm text-slate-400">
          {query.trim() ? 'Nothing matches that search.' : 'Nothing to order right now.'}
        </p>
      ) : null}
      {visiblePhoneGroups.map((group) => (
        <div key={group.supplier} className="space-y-3">
          {renderPhoneCard(group.supplier, group.rows)}
          {!desktopLayout && reviewSupplier === group.supplier ? emailPanel : null}
        </div>
      ))}
      {!loading && !query.trim() && !alertFocus && activeChip === 'all' && quietNames.length > 0 ? (
        <Card className="overflow-hidden">
          <button
            type="button"
            onClick={() => setQuietOpen((current) => !current)}
            className="flex min-h-11 w-full items-center justify-between gap-3 px-4 py-3 text-left"
          >
            <span>
              <span className="block text-sm font-bold text-slate-100">In stock</span>
              <span className="text-xs text-slate-400">
                {quietNames.length} supplier{quietNames.length === 1 ? '' : 's'} at or above the alert level
              </span>
            </span>
            <ChevronDown className={`h-4 w-4 text-slate-400 transition ${quietOpen ? 'rotate-180' : ''}`} />
          </button>
          {quietOpen ? (
            <div className="space-y-3 border-t border-slate-800/80 p-3">
              {quietNames.map((supplier) => (
                <div key={supplier} className="space-y-3">
                  {renderPhoneCard(supplier, (grouped[supplier] ?? []).map(layoutRow))}
                  {!desktopLayout && reviewSupplier === supplier ? emailPanel : null}
                </div>
              ))}
            </div>
          ) : null}
        </Card>
      ) : null}
    </div>
  );

  return (
    <>
      <style>{`
        @media screen {
          #order-sheet { display: none !important; }
        }
        @media print {
          body * { visibility: hidden; }
          #order-sheet, #order-sheet * { visibility: visible; }
          #order-sheet {
            display: block !important;
            position: absolute;
            left: 0;
            top: 0;
            width: 100%;
            background: white;
            color: black;
          }
        }
      `}</style>
      <PageMain className="bg-slate-950">
        <div className="no-print">
          <datalist id="order-suppliers">
            {supplierChoices.map((supplier) => (
              <option key={supplier} value={supplier} />
            ))}
          </datalist>
          {phoneLayout}
          <div className="hidden md:block">
          <PageIntro
            step="Orders"
            title="What to buy"
            description="Forecasted case counts use POS velocity, lead time, and day-of-week demand. Search for an item to add it manually; supplier edits regroup lines instantly."
            action={
              <Button variant="secondary" className="text-xs" disabled={openCount === 0} onClick={() => window.print()}>
                <Printer className="h-3.5 w-3.5" />
                Print order PDF
              </Button>
            }
          />

          {error ? (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-900/50 bg-rose-950/30 px-4 py-3">
              <p className="text-sm font-semibold text-rose-400">{error}</p>
              {!historyReady && !ordersLoading ? (
                <Button
                  type="button"
                  variant="secondary"
                  className="text-xs"
                  disabled={historyLoading}
                  onClick={retryHistory}
                >
                  Retry
                </Button>
              ) : null}
            </div>
          ) : null}

          {levelSyncWarning ? (
            <p className="mt-4 rounded-xl border border-amber-900/50 bg-amber-950/30 px-4 py-3 text-sm text-amber-200">
              {levelSyncWarning}
            </p>
          ) : null}

          <ForecastBar
            value={forecast}
            onChange={(next) => {
              forecastTouched.current = true;
              setForecast(next);
            }}
          />

          {alertFocus ? (
            <p className="mt-4 rounded-xl border border-emerald-900/50 bg-emerald-950/30 px-4 py-3 text-sm text-emerald-100">
              {alertFocus.name} ·{' '}
              {alertFocus.alert === 'below-par'
                ? `${orderingLevels.length} below par, filled to par on a new order.`
                : alertFocus.alert === 'short-dated'
                  ? `${orderingLevels.length} short-dated, on this order so the next order can be cut.`
                  : `${orderingLevels.length} flagged. Below-par lines are filled to par. Short-dated lines are here to cut.`}
            </p>
          ) : null}

          <Card
            className={cn(
              'mt-5',
              openCount > 0 || stockAlerts.outOfStock > 0
                ? 'border-amber-800/40 bg-amber-950/20'
                : 'border-emerald-800/40 bg-emerald-950/15'
            )}
          >
            <CardBody className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between py-3">
            <div className="min-w-0 space-y-2">
            <p className="flex items-start gap-2 text-sm font-semibold text-slate-100">
              <AlertTriangle
                className={`mt-0.5 h-4 w-4 shrink-0 ${openCount > 0 || stockAlerts.outOfStock > 0 ? 'text-amber-400/90' : 'text-emerald-400/90'}`}
              />
              <span>
                {loading
                  ? 'Reading the ledger…'
                  : `${phoneSummary.belowPar} below par · ${forecastBannerCount} suggested by forecast · ${stockAlerts.outOfStock} out of stock${
                      phoneSummary.total > 0
                        ? ` — ${formatCurrency(phoneSummary.total)} open across ${phoneSummary.suppliers} supplier${phoneSummary.suppliers === 1 ? '' : 's'}.`
                        : ''
                    }`}
              </span>
            </p>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Button
              variant="primary"
              className="text-xs"
              disabled={!historyReady || forecastSyncing || forecastLines.length === 0}
              onClick={approveAllForecasted}
            >
              <Check className="h-3.5 w-3.5" />
              {forecastSyncing ? 'Syncing list…' : 'Approve forecasted POs'}
            </Button>
            <Button
              variant="success"
              className="text-xs"
              disabled={openCount === 0}
              onClick={() =>
                openDrafts(
                  draftsForSuppliers(
                    activeOrders.map((group) => ({
                      supplier: group.supplier,
                      rows: group.open,
                    })),
                    supplierDirectory
                  )
                )
              }
            >
              <Mail className="h-3.5 w-3.5" />
              Draft bulk email
            </Button>
            </div>
            </CardBody>
          </Card>

          <label className="relative mt-4 block w-full sm:max-w-sm">
            <span className="sr-only">Search orders</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search item or supplier"
              className="py-2.5 pl-9 text-sm"
            />
          </label>
          {needle ? (
            <Card className="mt-2 overflow-hidden">
              {matches.length === 0 ? (
                <CardBody className="py-4 text-sm text-slate-400">No item matches that search.</CardBody>
              ) : (
                <ul>
                {matches.map((row) => {
                  const listed = onThisOrder(row);
                  return (
                    <li
                      key={row.productId}
                      className="flex flex-col gap-2 border-b border-slate-800/80 px-4 py-3 last:border-0 sm:flex-row sm:items-center"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-bold text-slate-100">{row.name}</p>
                        <p className="font-mono text-[11px] text-slate-500">
                          {formatUnits(row.onHand)} {stockUnitLabel(row.unitType)} on hand
                        </p>
                      </div>
                      {canEditCatalog ? (
                        <SupplierField
                          row={row}
                          saving={savingSupplierId === row.productId}
                          onCommit={(value) => saveSupplier(row, value)}
                        />
                      ) : (
                        <p className="text-[10px] font-bold text-slate-400">{row.supplier}</p>
                      )}
                      <Button
                        variant={listed ? 'secondary' : 'success'}
                        className="text-xs"
                        disabled={listed}
                        onClick={() => addToOrder(row.productId)}
                      >
                        <Plus className="h-3.5 w-3.5" />
                        {listed ? 'On the order' : 'Add to order'}
                      </Button>
                    </li>
                  );
                })}
                </ul>
              )}
            </Card>
          ) : null}

          <div className="mt-4 grid items-start gap-4 lg:grid-cols-[3fr_1fr]">
            <div className="space-y-3">
              {loading ? (
                <Card>
                  <CardBody className="space-y-2 py-3">
                    {Array.from({ length: 6 }, (_, index) => (
                      <span key={index} className="block h-8 animate-pulse rounded-xl bg-slate-800/80" />
                    ))}
                  </CardBody>
                </Card>
              ) : null}
              {!loading && listedNames.length === 0 && quietNames.length === 0 ? (
                <Card>
                  <CardBody className="py-10 text-center text-sm text-slate-400">
                    {query.trim() ? 'Nothing matches that search.' : 'Nothing is in the catalog yet.'}
                  </CardBody>
                </Card>
              ) : null}
              {listedNames.map((supplier) => renderSupplier(supplier))}
              {!loading && !query.trim() && !alertFocus && quietNames.length > 0 ? (
                <Card className="overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setQuietOpen((current) => !current)}
                    className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-slate-800/30"
                  >
                    <span>
                      <span className="block text-sm font-bold text-slate-100">In stock</span>
                      <span className="text-xs text-slate-400">
                        {quietNames.length} supplier{quietNames.length === 1 ? '' : 's'} at or above the alert level
                      </span>
                    </span>
                    <ChevronDown className={`h-4 w-4 text-slate-400 transition ${quietOpen ? 'rotate-180' : ''}`} />
                  </button>
                  {quietOpen ? (
                    <div className="space-y-3 border-t border-slate-800/80 p-3">{quietNames.map(renderSupplier)}</div>
                  ) : null}
                </Card>
              ) : null}
            </div>

            <aside className="space-y-3 lg:sticky lg:top-4">
              <Card>
                <CardHeader>
                  <CardTitle>Active purchase orders</CardTitle>
                  <CardDescription>
                    {approvedCount > 0
                      ? `${approvedCount} approved ${approvedCount === 1 ? 'line' : 'lines'} ready to draft.`
                      : 'Approve a supplier group, then draft the order.'}
                  </CardDescription>
                </CardHeader>
                <CardBody className="pt-0">
                {loading ? <p className="text-sm text-slate-500">Reading the ledger…</p> : null}
                {!loading && activeOrders.length === 0 ? (
                  <p className="text-sm text-slate-400">No open supplier orders.</p>
                ) : null}
                <ul className="space-y-2">
                  {activeOrders.map((group) => {
                    const poRows = rowsForPo(group);
                    return (
                      <li
                        key={group.supplier}
                        className="rounded-xl border border-slate-800/80 bg-slate-950/60 p-3"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-sm font-bold text-slate-100">{group.supplier}</p>
                          <p className="font-mono text-sm font-bold text-emerald-400/90">
                            {formatCurrency(
                              group.approved.length > 0 ? group.approvedCost : group.suggested
                            )}
                          </p>
                        </div>
                        <p className="mt-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                          {group.approved.length > 0
                            ? `${group.approved.length} approved · subtotal`
                            : `${group.open.length} suggested · subtotal`}
                        </p>
                        <Button
                          variant={group.approved.length > 0 ? 'success' : 'primary'}
                          className="mt-2 w-full text-xs"
                          disabled={poRows.length === 0}
                          onClick={() =>
                            openDrafts([draftForSupplier(group.supplier, poRows, supplierDirectory)])
                          }
                        >
                          <Mail className="h-3.5 w-3.5" />
                          {group.approved.length > 0 ? 'Draft PO email' : 'Draft group email'}
                        </Button>
                      </li>
                    );
                  })}
                </ul>
                </CardBody>
              </Card>
              {desktopLayout ? emailPanel : null}
            </aside>
          </div>
          </div>
        </div>

        {loading ? null : (
          <article id="order-sheet" className="mt-8 rounded-3xl border border-zinc-800 bg-white p-6 text-zinc-950">
            <header className="flex flex-wrap items-end justify-between gap-3 border-b border-zinc-300 pb-4">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-zinc-500">FreshLoop</p>
                <h2 className="text-2xl font-black">Purchase order recommendation</h2>
                <p className="text-sm text-zinc-600">Buy list by supplier · alert level set per item</p>
              </div>
              <p className="text-sm text-zinc-600">{printedAt}</p>
            </header>
            {sheetOrders.length === 0 ? (
              <p className="py-8 text-sm text-zinc-600">No cases to order.</p>
            ) : (
              sheetOrders.map((group) => (
                <section key={group.supplier} className="mt-6">
                  <h3 className="text-lg font-black">{group.supplier}</h3>
                  <ScrollTable className="mt-2">
                  <table className="w-full min-w-[480px] text-left text-sm">
                    <thead className="text-[11px] uppercase tracking-wider text-zinc-500">
                      <tr>
                        <th className="py-2">Item</th>
                        <th className="py-2 text-right">On hand</th>
                        <th className="py-2 text-right">Order</th>
                        <th className="py-2 text-right">Cost</th>
                      </tr>
                    </thead>
                    <tbody>
                      {group.open.map((row) => (
                        <tr key={row.productId} className="border-t border-zinc-200">
                          <td className="py-2 font-semibold">{row.name}</td>
                          <td className="py-2 text-right">
                            {formatUnits(row.onHand)} {stockUnitLabel(row.unitType)}
                            <span className="block text-[11px] text-zinc-500">
                              {casesLabel(row.onHandCases)} {caseWord(row.onHandCases)}
                            </span>
                          </td>
                          <td className="py-2 text-right">
                            {row.orderCases} {caseWord(row.orderCases)}
                          </td>
                          <td className="py-2 text-right font-mono">{formatCurrency(row.orderCost)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="border-t border-zinc-400">
                        <td className="py-2 font-bold" colSpan={3}>
                          {group.supplier} total
                        </td>
                        <td className="py-2 text-right font-mono font-bold">{formatCurrency(group.suggested)}</td>
                      </tr>
                    </tfoot>
                  </table>
                  </ScrollTable>
                </section>
              ))
            )}
            <p className="mt-6 border-t border-zinc-300 pt-3 text-right text-base font-black">
              Order total {formatCurrency(sheetTotal)}
            </p>
          </article>
        )}
      </PageMain>
      <Toast message={toast} onDismiss={() => setToast(null)} variant="success" />
    </>
  );
}

function StatusBadge({ row, mark }: { row: StockLevel; mark: LineMark | undefined }) {
  return (
    <Badge variant={statusVariant(row, mark)} className="shrink-0 !normal-case !tracking-normal">
      {statusLabel(row, mark)}
    </Badge>
  );
}

function OrderAmount({ row }: { row: StockLevel }) {
  if (!row.low) return <span className="text-xs text-slate-600">—</span>;
  return (
    <span className="font-mono text-xs font-bold text-amber-400/90">
      {row.orderCases} {caseWord(row.orderCases)}
      <span className="mt-0.5 block text-[11px] text-slate-400">{formatCurrency(row.orderCost)}</span>
      {row.forecastRationale ? (
        <span className="mt-1 block max-w-[14rem] text-left text-[10px] font-normal normal-case tracking-normal text-blue-300/85">
          {row.forecastRationale}
        </span>
      ) : null}
    </span>
  );
}

function ParForecastField({
  row,
  saving,
  onChange,
  onCommit,
}: {
  row: StockLevel;
  saving: boolean;
  onChange: (productId: string, raw: string) => void;
  onCommit: (raw: string) => void;
}) {
  const [draft, setDraft] = useState(() => String(row.parCases));
  const focused = useRef(false);

  useEffect(() => {
    if (!focused.current) setDraft(String(row.parCases));
  }, [row.parCases, row.productId]);

  return (
    <label className="inline-flex flex-col items-center">
      <span className="sr-only">Alert level for {row.name}</span>
      <input
        type="number"
        min={0}
        max={999}
        step={1}
        inputMode="numeric"
        aria-label={`Alert level for ${row.name}`}
        value={draft}
        onFocus={() => {
          focused.current = true;
        }}
        onChange={(event) => {
          const raw = event.target.value;
          setDraft(raw);
          onChange(row.productId, raw);
        }}
        onBlur={(event) => {
          focused.current = false;
          const raw = event.target.value;
          const parsed = parCasesInput.safeParse(raw);
          if (!parsed.success) {
            onChange(row.productId, raw);
            setDraft(String(row.parCases));
            return;
          }
          setDraft(String(parsed.data));
          onCommit(String(parsed.data));
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
        className="h-8 w-14 rounded-xl border border-slate-700 bg-slate-950 text-center font-mono text-xs font-bold text-slate-100 outline-none focus:border-blue-800/80 focus:ring-1 focus:ring-blue-900/40"
      />
      {saving ? <span className="mt-0.5 text-[10px] font-bold text-slate-500">Saving</span> : null}
      {row.suggestedParCases != null && row.suggestedParCases > row.parCases ? (
        <span
          className="mt-1 max-w-[9rem] text-center text-[10px] font-semibold text-emerald-400/90"
          title="Suggested from recent consumption — edit alert level to adopt"
        >
          Trend par {row.suggestedParCases} cs
        </span>
      ) : null}
    </label>
  );
}

function SupplierField({
  row,
  saving,
  onCommit,
  compact,
}: {
  row: StockLevel;
  saving: boolean;
  onCommit: (value: string) => Promise<boolean> | void;
  compact?: boolean;
}) {
  const [value, setValue] = useState(row.supplier);

  useEffect(() => {
    setValue(row.supplier);
  }, [row.supplier]);

  const commitValue = async (next: string) => {
    const result = await onCommit(next);
    if (result === false) setValue(row.supplier);
  };

  return (
    <label className={cn('block', compact ? 'mt-1 max-w-[12rem]' : 'min-w-[10rem]')}>
      <span className="sr-only">Supplier for {row.name}</span>
      <input
        list="order-suppliers"
        value={value}
        aria-label={`Supplier for ${row.name}`}
        onChange={(event) => setValue(event.target.value)}
        onBlur={() => void commitValue(value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
        className={cn(
          'w-full rounded-lg border border-slate-700 bg-slate-950 font-bold text-slate-200 outline-none focus:border-blue-800/80',
          compact ? 'px-2 py-1 text-[10px]' : 'px-2.5 py-1.5 text-xs'
        )}
      />
      {saving ? (
        <span className="mt-0.5 block text-[10px] font-bold text-slate-500">Saving supplier</span>
      ) : null}
    </label>
  );
}

function LineActions({
  row,
  mark,
  onOrder,
  onAdd,
  onEmail,
  onApprove,
  locked = false,
}: {
  row: StockLevel;
  mark: LineMark | undefined;
  onOrder: boolean;
  onAdd: () => void;
  onEmail: () => void;
  onApprove: () => void;
  locked?: boolean;
}) {
  return (
    <div className="flex flex-wrap justify-end gap-1.5">
      <Button
        variant={onOrder ? 'secondary' : 'success'}
        className="px-2 py-1 text-[11px]"
        disabled={onOrder}
        onClick={onAdd}
      >
        <Plus className="h-3 w-3" />
        {onOrder ? 'On the order' : 'Add to order'}
      </Button>
      <Button
        variant="secondary"
        className="px-2 py-1 text-[11px]"
        disabled={mark === 'sent' || !onOrder}
        onClick={onEmail}
      >
        <Mail className="h-3 w-3" />
        Draft email
      </Button>
      <Button
        variant={mark === 'approved' || mark === 'sent' ? 'success' : 'secondary'}
        className="px-2 py-1 text-[11px]"
        aria-pressed={mark === 'approved' || mark === 'sent'}
        disabled={locked || mark === 'sent' || mark === 'approved' || !row.low}
        onClick={onApprove}
      >
        <Check className="h-3 w-3" />
        {mark === 'approved' || mark === 'sent' ? 'Approved' : 'Approve'}
      </Button>
    </div>
  );
}

function ForecastBar({
  value,
  onChange,
  fieldsOnly = false,
}: {
  value: ForecastControls;
  onChange: (next: ForecastControls) => void;
  fieldsOnly?: boolean;
}) {
  const fields = (
    <div
      className={cn(
        'grid grid-cols-2 gap-3 sm:grid-cols-4',
        fieldsOnly ? '' : 'border-t border-slate-800 px-4 py-3'
      )}
    >
        <ForecastNumber
          label="Lookback days"
          value={value.lookbackDays}
          min={1}
          max={90}
          step={1}
          integer
          onCommit={(next) => onChange({ ...value, lookbackDays: next })}
        />
        <ForecastNumber
          label="Lead time days"
          value={value.leadTimeDays}
          min={0}
          max={30}
          step={1}
          integer
          onCommit={(next) => onChange({ ...value, leadTimeDays: next })}
        />
        <ForecastNumber
          label="Safety days"
          value={value.safetyDays}
          min={0}
          max={30}
          step={1}
          integer
          onCommit={(next) => onChange({ ...value, safetyDays: next })}
        />
        <ForecastNumber
          label="Seasonal factor"
          value={value.seasonalFactor}
          min={0.25}
          max={4}
          step={0.1}
          onCommit={(next) => onChange({ ...value, seasonalFactor: next })}
        />
      </div>
  );
  if (fieldsOnly) return fields;
  return (
    <details className="group mt-4 rounded-xl border border-slate-800 bg-slate-900/70">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-4 py-2 marker:content-none [&::-webkit-details-marker]:hidden">
        <span className="text-sm font-semibold text-slate-100">Forecast</span>
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate font-mono text-xs text-slate-400">
            {value.lookbackDays}d lookback · {value.leadTimeDays}d lead · {value.safetyDays}d safety · ×
            {value.seasonalFactor.toFixed(1)}
          </span>
          <ChevronDown className="h-4 w-4 shrink-0 text-slate-400 transition group-open:rotate-180" aria-hidden />
        </span>
      </summary>
      {fields}
    </details>
  );
}

function parseForecastNumber(raw: string, min: number, max: number, integer: boolean): number | null {
  const trimmed = raw.trim();
  if (integer) {
    if (!/^\d+$/.test(trimmed)) return null;
  } else if (!/^\d+(\.\d+)?$/.test(trimmed)) {
    return null;
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) return null;
  if (integer && !Number.isInteger(parsed)) return null;
  return integer ? parsed : Math.round(parsed * 1000) / 1000;
}

function ForecastNumber({
  label,
  value,
  min,
  max,
  step,
  integer = false,
  onCommit,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  integer?: boolean;
  onCommit: (next: number) => void;
}) {
  const [draft, setDraft] = useState(() => String(value));
  const focused = useRef(false);

  useEffect(() => {
    if (!focused.current) setDraft(String(value));
  }, [value]);

  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-xs font-semibold text-slate-400">{label}</span>
      <input
        type="number"
        min={min}
        max={max}
        step={step}
        inputMode={integer ? 'numeric' : 'decimal'}
        aria-label={label}
        value={draft}
        onFocus={() => {
          focused.current = true;
        }}
        onChange={(event) => {
          const raw = event.target.value;
          setDraft(raw);
          const parsed = parseForecastNumber(raw, min, max, integer);
          if (parsed != null && parsed !== value) onCommit(parsed);
        }}
        onBlur={() => {
          focused.current = false;
          const parsed = parseForecastNumber(draft, min, max, integer);
          if (parsed == null) {
            setDraft(String(value));
            return;
          }
          setDraft(String(parsed));
          if (parsed !== value) onCommit(parsed);
        }}
        className="h-11 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-center font-mono text-sm font-bold text-slate-100 outline-none focus:border-blue-800/80 focus:ring-1 focus:ring-blue-900/40"
      />
    </label>
  );
}
