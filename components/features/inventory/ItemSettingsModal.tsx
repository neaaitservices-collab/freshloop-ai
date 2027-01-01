'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { ExpirationDateField } from '@/components/features/inventory/ExpirationDateField';
import { PricingYieldCard } from '@/components/ui/PricingYieldCard';
import {
  crossTypeSellableMultiplier,
  isCountWeightPair,
  suggestedFactorFromName,
} from '@/lib/domains/inventory/countWeightConversion';
import type { StockLevel, StockOverrideAudit } from '@/lib/domains/inventory/stock';
import { shopperShelfCases, shopperShelfUnits } from '@/lib/domains/inventory/shelfStockMath';
import {
  applyPresetMarginToUnitPrice,
  displayedCustomFloorAfterRefresh,
  saveCatalogPricing,
  syncCustomPriceSurfaces,
  formatUnitPriceFromCase,
  parseCatalogPriceInput,
  sellableCountForPack,
} from '@/lib/domains/receiving/catalogItemPricing';
import {
  catalogCaseFloorPrice,
  catalogDisplayCaseCost,
  calculateYieldQuote,
  formatUnits,
  inferMarginModeFromFloorPrice,
  normalizeStoredUnitFloorPrice,
  resolvePricingEconomics,
  resolveTargetMargin,
  sellableUnitsPerCase,
  type MarginMode,
  type YieldQuote,
} from '@/lib/domains/receiving/yieldPricing';
import { useReceivingUnitCatalog } from '@/components/hooks/useReceivingUnitPickerOptions';
import {
  catalogRecordsFromPickerOptions,
  pricingSaveBlockReason,
  resolveStoredCatalogUnit,
} from '@/lib/domains/receiving/pricingUnits';
import {
  catalogUnitFromLegacy,
  conversionFactor,
  formatConversionFactor,
  YIELD_UNIT_GROUPS,
} from '@/lib/domains/receiving/units';
import { departmentLabel } from '@/lib/domains/inventory/inventoryCatalog';
import {
  formatFractionalPurchaseContainers,
  overviewTypeLabelFromPricingUnit,
  purchaseContainerCountLabel,
  purchaseContainerCountPhrase,
  purchaseContainerNoun,
  purchaseDecimalCaption,
  sellableUnitLabel,
} from '@/lib/domains/inventory/itemSettingsUnitLabels';
import { useDepartmentOptions } from '@/hooks/use-department-options';
import { ModalBody, ModalFooter, ModalHeader, ModalShell } from '@/components/ui/layout';
import { ParCasesToggle } from '@/components/ui/ParCasesToggle';
import { useStoreDefaultParCases } from '@/hooks/use-store-default-par-cases';
import { useStorePullSensitivityDays } from '@/hooks/use-store-pull-sensitivity-days';
import { normalizeParCases } from '@/lib/domains/inventory/parLevel';
import { orderMinimumUnitHint } from '@/lib/domains/inventory/orderMinimumHint';
import {
  minOnHandOrderHint,
  parseMinOnHandUnitsInput,
} from '@/lib/domains/orders/minOnHand';
import {
  parseProductPullOverride,
  type PullSensitivityDays,
} from '@/lib/domains/inventory/pullSensitivity';
import {
  normalizeRotationMode,
  type RotationMode,
} from '@/lib/domains/inventory/rotationMode';
import { cn } from '@/lib/utils/cn';
import { fefoLotGraceStatus } from '@/lib/domains/inventory/expirationDatePicker';
import { torontoYmd } from '@/lib/domains/stats/storeTime';
import { z } from 'zod';
import { numericInput } from '@/lib/security/numericInput';

const parCasesInput = numericInput(z.number().finite().min(0).max(999));
const physicalCasesInput = numericInput(z.number().finite().min(0).max(1_000_000));

const INPUT =
  'mt-2 min-h-11 w-full rounded-xl border border-slate-700/90 bg-slate-950 px-3.5 py-2.5 text-sm text-slate-100 outline-none transition focus:border-emerald-500/45 focus:ring-1 focus:ring-emerald-500/20';

const LABEL = 'text-[11px] font-bold uppercase tracking-wide text-slate-400';

type TabId = 'overview' | 'pricing';

function CaseCountCell({
  unitsOnHand,
  unitsPerCase,
  packUnit,
  emphasis,
}: {
  unitsOnHand: number;
  unitsPerCase: number;
  packUnit: string;
  emphasis: 'ledger' | 'physical';
}) {
  const formatted = formatFractionalPurchaseContainers(unitsOnHand, unitsPerCase, packUnit);
  return (
    <div className="text-right leading-tight">
      <p
        className={cn(
          'text-sm font-bold',
          emphasis === 'ledger' ? 'text-slate-100' : 'text-emerald-300'
        )}
      >
        {formatted.primary}
      </p>
      <p className="mt-0.5 text-[10px] font-medium text-slate-500">
        {purchaseDecimalCaption(formatted.decimal, packUnit)}
      </p>
    </div>
  );
}

function SubCard({
  title,
  description,
  children,
  className,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn(
        'rounded-xl border border-slate-800 bg-slate-950/40 p-5 sm:p-6',
        className
      )}
    >
      <header className="mb-5 border-b border-slate-800/80 pb-4">
        <h3 className="text-sm font-black tracking-tight text-slate-100">{title}</h3>
        {description ? <p className="mt-1 text-xs leading-relaxed text-slate-500">{description}</p> : null}
      </header>
      {children}
    </section>
  );
}

export function ItemSettingsModal({
  row,
  open,
  onClose,
  storePullDays = null,
  canOverride,
  canEditSharedCatalog = true,
  canMergeProducts,
  canRemoveFromCatalog,
  onRemoveFromCatalog,
  onSaveMetadata,
  onSaveCase,
  onUpdatePhysicalCount,
}: {
  row: StockLevel | null;
  open: boolean;
  onClose: () => void;
  storePullDays?: PullSensitivityDays | null;
  canOverride: boolean;
  canEditSharedCatalog?: boolean;
  canMergeProducts?: boolean;
  canRemoveFromCatalog?: boolean;
  onRemoveFromCatalog?: () => Promise<void>;
  onSaveMetadata: (payload: {
    name?: string;
    barcode?: string | null;
    department: string;
    supplier: string;
    origin: string;
    pullSensitivityDays: number | null;
    clearRotationOverride?: boolean;
    clearShelfLifeOverride?: boolean;
    rotationMode?: RotationMode;
    parCases: number;
    minOnHandUnits?: number | null;
  }) => Promise<void>;
  onSaveCase: (payload: {
    packSize: number;
    splitFactor: number;
    multiplier: number;
    packMeasureUnit: string;
    yieldMeasureUnit: string;
    retailUnit: string;
    retailPrice: number;
    caseRetailPrice?: number | null;
    caseCost: number;
    confirmUnitCostChange?: boolean;
    yieldPct?: number;
    countWeightFactor?: number | null;
  }) => Promise<StockLevel | void>;
  onUpdatePhysicalCount: (cases: number) => Promise<StockOverrideAudit | null>;
}) {
  const [tab, setTab] = useState<TabId>('overview');
  const [itemName, setItemName] = useState('');
  const [itemNameError, setItemNameError] = useState<string | null>(null);
  const [barcode, setBarcode] = useState('');
  const [barcodeError, setBarcodeError] = useState<string | null>(null);
  const [department, setDepartment] = useState('');
  const loadedDepartments = useDepartmentOptions();
  const departmentOptions = useMemo(() => {
    if (!department || loadedDepartments.some((dept) => dept.code === department)) {
      return loadedDepartments;
    }
    return [
      ...loadedDepartments,
      { code: department, name: departmentLabel(department), sortOrder: 10_000 },
    ];
  }, [department, loadedDepartments]);
  const [supplier, setSupplier] = useState('');
  const [origin, setOrigin] = useState('');
  const { pullDays: storePullDefault } = useStorePullSensitivityDays(storePullDays);
  const storeDefaultParCases = useStoreDefaultParCases();
  const [pullSensitivityDays, setPullSensitivityDays] = useState<number | null>(null);
  const [customPullDays, setCustomPullDays] = useState('');
  const [rotationMode, setRotationMode] = useState<RotationMode>('FRESHNESS_WINDOW');
  const [rotationExplicit, setRotationExplicit] = useState(false);
  const [shelfFollowsDepartment, setShelfFollowsDepartment] = useState(true);
  const [pullFollowsDepartment, setPullFollowsDepartment] = useState(true);
  const [pluCode, setPluCode] = useState('');
  const [shelfLifeDays, setShelfLifeDays] = useState(7);
  const [customShelfLife, setCustomShelfLife] = useState('');
  const [openLots, setOpenLots] = useState<
    { id: string; receivedAt: string; qtyRemaining: number; expirationDate: string | null }[]
  >([]);
  const [fefoGraceDays, setFefoGraceDays] = useState(2);
  const [mergeQuery, setMergeQuery] = useState('');
  const [mergeHits, setMergeHits] = useState<{ id: string; name: string }[]>([]);
  const [mergeTargetId, setMergeTargetId] = useState<string | null>(null);
  const [followStorePar, setFollowStorePar] = useState(true);
  const [customParCases, setCustomParCases] = useState('2');
  const [minOnHandInput, setMinOnHandInput] = useState('');
  const [packSize, setPackSize] = useState('1');
  const [splitFactor, setSplitFactor] = useState('1');
  const [multiplier, setMultiplier] = useState('1');
  const [packUnit, setPackUnit] = useState('');
  const [yieldUnit, setYieldUnit] = useState('');
  const [countWeightFactor, setCountWeightFactor] = useState('');
  const unitCatalog = useReceivingUnitCatalog();
  const customFloorEditedRef = useRef(false);
  const [marginMode, setMarginMode] = useState<MarginMode>('40');
  const [currentRetailPrice, setCurrentRetailPrice] = useState('0');
  const [physicalCases, setPhysicalCases] = useState('0');
  const [audit, setAudit] = useState<StockOverrideAudit | null>(null);
  const [busy, setBusy] = useState<'meta' | 'case' | 'stock' | 'remove' | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const skipFloorRecalc = useRef(true);
  const floorFromMargin = useRef(true);
  /** True after user edits case cost — blocks row sync from wiping pending value before save. */
  const caseCostDirtyRef = useRef(false);
  const [anchoredCaseCost, setAnchoredCaseCost] = useState(0);
  const [catalogCaseCostBaseline, setCatalogCaseCostBaseline] = useState(0);
  const [caseCostEditing, setCaseCostEditing] = useState(false);
  const [caseCostInput, setCaseCostInput] = useState('');
  const [currentCaseFloor, setCurrentCaseFloor] = useState('');
  const [yieldPct, setYieldPct] = useState(100);

  const departmentShelfName = row?.departmentName ?? departmentLabel(department);
  const departmentDefaultShelf = row?.departmentDefaultShelfLifeDays ?? null;
  const departmentDefaultPull =
    row?.departmentDefaultPullDays ?? storePullDefault ?? 3;
  const renderFlagBeforeRow = (helper: string) => (
    <div className="mt-4">
      <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
        Flag N days before
      </p>
      <p className="mt-1 text-xs leading-relaxed text-slate-500">{helper}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => {
            setPullFollowsDepartment(true);
            setPullSensitivityDays(null);
            setCustomPullDays('');
          }}
          className={cn(
            'min-h-11 rounded-xl border px-3 text-xs font-bold',
            pullFollowsDepartment
              ? 'border-emerald-500/50 bg-emerald-950/40 text-emerald-200'
              : 'border-slate-800 text-slate-400'
          )}
        >
          {departmentShelfName} · {departmentDefaultPull}d
        </button>
      </div>
      <input
        type="number"
        min={0}
        max={30}
        placeholder="Custom"
        value={customPullDays}
        onChange={(e) => {
          const value = e.target.value;
          setCustomPullDays(value);
          const parsed = Number(value);
          if (value.trim() && Number.isInteger(parsed) && parsed >= 0 && parsed <= 30) {
            setPullFollowsDepartment(false);
            setPullSensitivityDays(parsed);
          }
        }}
        className={cn(INPUT, 'mt-2 max-w-[8rem]')}
      />
    </div>
  );

  const customParParsed = useMemo(() => parCasesInput.safeParse(customParCases), [customParCases]);
  const effectiveParCases = useMemo(() => {
    if (followStorePar) return storeDefaultParCases;
    return customParParsed.success ? normalizeParCases(customParParsed.data) : storeDefaultParCases;
  }, [followStorePar, customParParsed, storeDefaultParCases]);

  const applyPresetUnitPrice = useCallback((mode: MarginMode, unitCost: number) => {
    if (mode !== '35' && mode !== '40') return;
    const unitPrice = applyPresetMarginToUnitPrice({ mode, unitCost });
    if (unitPrice) setCurrentRetailPrice(unitPrice);
  }, []);

  const hydrateRowRef = useRef(row);
  hydrateRowRef.current = row;
  const hydrateParRef = useRef(storeDefaultParCases);
  hydrateParRef.current = storeDefaultParCases;

  useEffect(() => {
    const row = hydrateRowRef.current;
    const storeDefaultParCases = hydrateParRef.current;
    if (!open || !row) return;
    skipFloorRecalc.current = true;
    floorFromMargin.current = true;
    setTab('overview');
    setItemName(row.name ?? '');
    setItemNameError(null);
    setBarcode(row.barcode ?? '');
    setBarcodeError(null);
    setDepartment(row.department);
    setSupplier(row.supplier);
    setOrigin(row.origin ?? '');
    const pullOverride = parseProductPullOverride(row.pullSensitivityDays);
    setPullSensitivityDays(pullOverride);
    setCustomPullDays(pullOverride !== null ? String(pullOverride) : '');
    setPullFollowsDepartment(pullOverride === null);
    setRotationMode(normalizeRotationMode(row.rotationMode));
    setRotationExplicit(Boolean(row.rotationModeSetAt));
    setShelfFollowsDepartment(!row.shelfLifeSetAt);
    setPluCode(row.pluCode ?? '');
    setShelfLifeDays(row.shelfLifeDays ?? 7);
    setCustomShelfLife('');
    if (normalizeRotationMode(row.rotationMode) === 'EXPIRATION_DATE') {
      void fetch(`/api/inventory/lots?productId=${encodeURIComponent(row.productId)}`, {
        cache: 'no-store',
      })
        .then((res) => res.json())
        .then((json: { lots?: typeof openLots }) => setOpenLots(json.lots ?? []))
        .catch(() => setOpenLots([]));
    } else {
      setOpenLots([]);
    }
    const atStorePar = row.parCases === storeDefaultParCases;
    setFollowStorePar(atStorePar);
    setCustomParCases(String(row.parCases > 0 ? row.parCases : storeDefaultParCases));
    setMinOnHandInput(row.minOnHandUnits != null ? String(row.minOnHandUnits) : '');
    const packVal = row.receivePackSize > 0 ? row.receivePackSize : row.casePackSize > 0 ? row.casePackSize : 1;
    const divVal = row.splitFactor > 0 ? row.splitFactor : 1;
    setPackSize(String(packVal));
    setSplitFactor(String(divVal));
    const storedMultiplier =
      row.yieldMultiplier != null && row.yieldMultiplier > 0 ? row.yieldMultiplier : 1;
    setMultiplier(String(storedMultiplier));
    const hydratedPackUnit = row.packMeasureUnit?.trim() || catalogUnitFromLegacy(row.unitType);
    const hydratedYieldUnit = row.yieldMeasureUnit?.trim() || catalogUnitFromLegacy(row.unitType);
    setPackUnit(hydratedPackUnit);
    setYieldUnit(hydratedYieldUnit);
    const storedCountWeightFactor =
      row.countWeightFactor != null && row.countWeightFactor > 0 ? row.countWeightFactor : null;
    if (storedCountWeightFactor != null) {
      setCountWeightFactor(formatConversionFactor(storedCountWeightFactor));
    } else if (isCountWeightPair(hydratedPackUnit, hydratedYieldUnit)) {
      const suggested = suggestedFactorFromName(
        row.name,
        packVal,
        hydratedPackUnit,
        hydratedYieldUnit
      );
      setCountWeightFactor(suggested != null ? formatConversionFactor(suggested) : '');
    } else {
      setCountWeightFactor('');
    }
    setYieldPct(row.yieldPct ?? 100);
    const econ = resolvePricingEconomics({
      standardCost: row.unitCost,
      packSize: packVal,
      splitFactor: divVal,
    });
    const caseCostBaseline = catalogDisplayCaseCost({
      receiveCaseCost: row.receiveCaseCost,
      standardCost: row.unitCost,
      packSize: packVal,
      splitFactor: divVal,
    });
    setAnchoredCaseCost(caseCostBaseline ?? 0);
    setCatalogCaseCostBaseline(caseCostBaseline ?? 0);
    setCaseCostInput(
      caseCostBaseline != null && caseCostBaseline > 0 ? caseCostBaseline.toFixed(2) : '—'
    );
    setCaseCostEditing(false);
    caseCostDirtyRef.current = false;
    const unitFloor =
      normalizeStoredUnitFloorPrice({
        retailPrice: row.retailPrice,
        unitCostPerSellable: econ?.unitCostPerSellable ?? 0,
        packSize: packVal,
        splitFactor: divVal,
      }) ?? row.retailPrice;
    const inferred = inferMarginModeFromFloorPrice({
      unitCostPerSellable: econ?.unitCostPerSellable ?? 0,
      retailPrice: unitFloor,
      packSize: packVal,
      splitFactor: divVal,
    });
    setMarginMode(inferred);
    if (row.caseRetailPrice != null && row.caseRetailPrice > 0) {
      setCurrentCaseFloor(row.caseRetailPrice.toFixed(2));
    } else {
      const impliedCase = catalogCaseFloorPrice({
        unitCostPerSellable: econ?.unitCostPerSellable ?? 0,
        casePackSize: row.casePackSize,
        receivePackSize: packVal,
        splitFactor: divVal,
        caseRetailPrice: null,
        retailPrice: row.retailPrice,
        marginMode: inferred === 'custom' ? undefined : inferred,
      });
      setCurrentCaseFloor(impliedCase != null && impliedCase > 0 ? impliedCase.toFixed(2) : '');
    }
    if (inferred === 'custom') {
      customFloorEditedRef.current = true;
      setCurrentRetailPrice(unitFloor != null && unitFloor > 0 ? unitFloor.toFixed(2) : '0');
      floorFromMargin.current = false;
    } else {
      customFloorEditedRef.current = false;
      applyPresetUnitPrice(inferred, econ?.unitCostPerSellable ?? 0);
    }
    setMessage(null);
    setError(null);
    const t = window.setTimeout(() => {
      skipFloorRecalc.current = false;
    }, 0);
    return () => window.clearTimeout(t);
  }, [open, row?.productId, applyPresetUnitPrice]);

  useEffect(() => {
    if (!open || !row || rotationMode !== 'EXPIRATION_DATE') return;
    const productId = row.productId;
    let cancelled = false;
    void fetch(`/api/inventory/lots?productId=${encodeURIComponent(productId)}`, {
      cache: 'no-store',
    })
      .then((res) => res.json())
      .then((json: { lots?: typeof openLots }) => {
        if (!cancelled) setOpenLots(json.lots ?? []);
      })
      .catch(() => {
        if (!cancelled) setOpenLots([]);
      });
    return () => {
      cancelled = true;
    };
  }, [open, row, rotationMode]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void fetch('/api/admin/settings', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: { settings?: { fefoExpiryGraceDays?: number } } | null) => {
        if (cancelled) return;
        const value = json?.settings?.fefoExpiryGraceDays;
        setFefoGraceDays(
          typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 30 ? value : 2
        );
      })
      .catch(() => {
        if (!cancelled) setFefoGraceDays(2);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const unitsResolvedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!open) {
      unitsResolvedFor.current = null;
      return;
    }
    if (!row || !unitCatalog.ready || unitCatalog.error || unitCatalog.options.length === 0) return;
    if (unitsResolvedFor.current === row.productId) return;
    unitsResolvedFor.current = row.productId;
    const catalog = catalogRecordsFromPickerOptions(unitCatalog.options);
    const packSource = row.packMeasureUnit?.trim() || catalogUnitFromLegacy(row.unitType);
    const yieldSource = row.yieldMeasureUnit?.trim() || catalogUnitFromLegacy(row.unitType);
    const resolvedPack = resolveStoredCatalogUnit(packSource, catalog)?.abbreviation ?? '';
    const resolvedYield = resolveStoredCatalogUnit(yieldSource, catalog)?.abbreviation ?? '';
    setPackUnit(resolvedPack);
    setYieldUnit(resolvedYield);
    setCountWeightFactor((current) => {
      if (current.trim()) return current;
      const stored =
        row.countWeightFactor != null && row.countWeightFactor > 0 ? row.countWeightFactor : null;
      if (stored != null) return formatConversionFactor(stored);
      if (!isCountWeightPair(resolvedPack, resolvedYield, catalog)) return '';
      const packVal =
        row.receivePackSize > 0 ? row.receivePackSize : row.casePackSize > 0 ? row.casePackSize : 1;
      const suggested = suggestedFactorFromName(row.name, packVal, resolvedPack, resolvedYield, catalog);
      return suggested != null ? formatConversionFactor(suggested) : '';
    });
  }, [open, row, unitCatalog.ready, unitCatalog.error, unitCatalog.options]);

  const ledgerShelfCases =
    row?.productId != null ? shopperShelfCases(row) : null;
  useEffect(() => {
    if (!open || ledgerShelfCases === null) return;
    setPhysicalCases(String(ledgerShelfCases));
  }, [open, row?.productId, ledgerShelfCases]);

  useEffect(() => {
    if (!open || !row || caseCostEditing || busy === 'case' || caseCostDirtyRef.current) return;
    const packVal = row.receivePackSize > 0 ? row.receivePackSize : row.casePackSize > 0 ? row.casePackSize : 1;
    const divVal = row.splitFactor > 0 ? row.splitFactor : 1;
    const caseCostBaseline = catalogDisplayCaseCost({
      receiveCaseCost: row.receiveCaseCost,
      standardCost: row.unitCost,
      packSize: packVal,
      splitFactor: divVal,
    });
    setAnchoredCaseCost(caseCostBaseline ?? 0);
    setCatalogCaseCostBaseline(caseCostBaseline ?? 0);
    setCaseCostInput(
      caseCostBaseline != null && caseCostBaseline > 0 ? caseCostBaseline.toFixed(2) : '—'
    );
  }, [
    open,
    row,
    caseCostEditing,
    busy,
  ]);

  useEffect(() => {
    const productId = row?.productId;
    if (!open || !productId) return;
    void fetch(`/api/inventory/levels?auditProductId=${encodeURIComponent(productId)}`, {
      cache: 'no-store',
    })
      .then((r) => r.json())
      .then((json) => {
        if (json.success && json.audit) setAudit(json.audit as StockOverrideAudit);
        else setAudit(null);
      })
      .catch(() => setAudit(null));
  }, [open, row?.productId]);

  const pack = toNumber(packSize);
  const divisor = toNumber(splitFactor);
  const mult = toNumber(multiplier);
  const pricingCatalog = useMemo(
    () => catalogRecordsFromPickerOptions(unitCatalog.options),
    [unitCatalog.options]
  );
  const parsedCountWeightFactor = crossTypeSellableMultiplier(toNumber(countWeightFactor));
  const countWeightPair = isCountWeightPair(packUnit, yieldUnit, pricingCatalog);
  const pricingMultiplier =
    countWeightPair && parsedCountWeightFactor != null ? parsedCountWeightFactor : mult;
  const saveBlock = pricingSaveBlockReason({
    catalogReady: unitCatalog.ready,
    loadError: unitCatalog.error,
    packSize: pack,
    multiplier: pricingMultiplier,
    splitFactor: divisor,
    packUnit,
    yieldUnit,
    catalog: pricingCatalog,
    countWeightFactor: parsedCountWeightFactor,
    countWeightPrompt: true,
  });
  const priceNumber = toNumber(currentRetailPrice);
  const pricingEconomics = useMemo(() => {
    if (!row) return null;
    const sellable = sellableUnitsPerCase(pack, divisor, pricingMultiplier);
    if (anchoredCaseCost > 0 && sellable > 0) {
      return {
        caseCost: anchoredCaseCost,
        unitCostPerSellable: Number((anchoredCaseCost / sellable).toFixed(4)),
      };
    }
    return resolvePricingEconomics({
      standardCost: row.unitCost,
      packSize: pack,
      splitFactor: divisor,
    });
  }, [row, pack, divisor, pricingMultiplier, anchoredCaseCost]);
  const caseCost = pricingEconomics?.caseCost ?? null;
  const unitCostPerSellable = pricingEconomics?.unitCostPerSellable ?? 0;
  const caseCostOverridden =
    caseCost != null && Math.abs(caseCost - catalogCaseCostBaseline) >= 0.005;

  const targetMargin =
    marginMode === 'custom' && priceNumber > 0 && unitCostPerSellable > 0
      ? Math.max(0, Math.min(0.99, (priceNumber - unitCostPerSellable) / priceNumber))
      : resolveTargetMargin(marginMode, 0);

  useEffect(() => {
    if (!open || !row || skipFloorRecalc.current) return;
    if (marginMode === 'custom' || !floorFromMargin.current) return;
    if (sellableCountForPack(pack, divisor, pricingMultiplier) === null) return;
    applyPresetUnitPrice(marginMode, unitCostPerSellable);
  }, [
    open,
    row,
    packSize,
    splitFactor,
    multiplier,
    pack,
    divisor,
    pricingMultiplier,
    marginMode,
    unitCostPerSellable,
    applyPresetUnitPrice,
  ]);

  useEffect(() => {
    if (!open || skipFloorRecalc.current || marginMode !== 'custom') return;
    const caseVal = parseCatalogPriceInput(currentCaseFloor);
    if (caseVal === null || !(caseVal > 0)) return;
    if (sellableCountForPack(pack, divisor, pricingMultiplier) === null) return;
    const derived = formatUnitPriceFromCase(caseVal, pack, divisor, pricingMultiplier);
    setCurrentRetailPrice((typed) =>
      displayedCustomFloorAfterRefresh({
        userEditedCustom: customFloorEditedRef.current,
        typedFloor: typed,
        caseDerivedFloor: derived,
      })
    );
  }, [
    open,
    packSize,
    splitFactor,
    multiplier,
    marginMode,
    pack,
    divisor,
    pricingMultiplier,
    currentCaseFloor,
  ]);

  const quote: YieldQuote = useMemo(
    () =>
      calculateYieldQuote({
        caseCost: caseCost ?? 0,
        packSize: pack,
        splitFactor: divisor,
        multiplier: pricingMultiplier,
        targetMargin,
        currentRetailPrice: priceNumber,
      }),
    [caseCost, pack, divisor, pricingMultiplier, targetMargin, priceNumber]
  );
  const applyMarginMode = (mode: MarginMode) => {
    floorFromMargin.current = mode !== 'custom';
    if (mode === '35' || mode === '40') customFloorEditedRef.current = false;
    setMarginMode(mode);
    if (mode === '35' || mode === '40') {
      applyPresetUnitPrice(mode, unitCostPerSellable);
    }
  };
  const applyConvertedMultiplier = (nextPack: string, nextYield: string) => {
    const factor = conversionFactor(nextPack, nextYield);
    if (factor != null) setMultiplier(formatConversionFactor(factor));
  };
  const applyCountWeightFactorForPair = (nextPack: string, nextYield: string) => {
    if (!isCountWeightPair(nextPack, nextYield, pricingCatalog)) {
      setCountWeightFactor('');
      return;
    }
    const suggested = suggestedFactorFromName(
      row?.name,
      pack,
      nextPack,
      nextYield,
      pricingCatalog
    );
    setCountWeightFactor(suggested != null ? formatConversionFactor(suggested) : '');
  };

  const syncCaseToUnit = (caseRaw: string, caseDisplay: string) => {
    setCurrentCaseFloor(caseDisplay);
    const caseVal = parseCatalogPriceInput(caseRaw);
    if (caseVal === null) {
      setCurrentRetailPrice('');
      return;
    }
    if (caseVal === 0) {
      setCurrentRetailPrice('');
      return;
    }
    if (sellableCountForPack(pack, divisor, mult) === null) return;
    setCurrentRetailPrice(formatUnitPriceFromCase(caseVal, pack, divisor, mult));
  };

  const onFloorPriceChange = (value: string) => {
    floorFromMargin.current = false;
    customFloorEditedRef.current = true;
    setMarginMode('custom');
    setCurrentRetailPrice(value.trim() ? value : '');
  };

  const onCaseShelfPriceChange = (value: string) => {
    if (!value.trim()) {
      setCurrentCaseFloor('');
      if (marginMode === 'custom') setCurrentRetailPrice('');
      return;
    }
    setCurrentCaseFloor(value);
    if (marginMode === 'custom') {
      floorFromMargin.current = false;
      syncCaseToUnit(value, value);
    }
  };

  if (!open || !row) return null;

  const ledgerUnitsPerCase = row.casePackSize > 0 ? row.casePackSize : 1;
  const purchaseNoun = purchaseContainerNoun(packUnit);
  const purchaseCountPhrase = purchaseContainerCountPhrase(packUnit);
  const sellUnit = sellableUnitLabel(yieldUnit, packUnit);
  const overviewTypeLabel = overviewTypeLabelFromPricingUnit(packUnit, unitCatalog.options);
  const systemUnits = shopperShelfUnits(row);
  const systemCases = shopperShelfCases(row);
  const physicalParsed = physicalCasesInput.safeParse(physicalCases);
  const physicalCasesNum = physicalParsed.success ? physicalParsed.data : null;
  const physicalCountNegative =
    physicalCases.trim() !== '' &&
    Number.isFinite(Number(physicalCases)) &&
    Number(physicalCases) < 0;
  const overrideDiffersFromLedger =
    physicalCasesNum !== null && Math.abs(physicalCasesNum - systemCases) >= 0.01;
  const physicalCaseHint = physicalCountNegative
    ? {
        primary: "Count can't be negative.",
        detail: `Enter zero or a positive ${purchaseNoun.singular} count.`,
      }
    : physicalCasesNum === null
      ? { primary: `Enter the counted ${purchaseNoun.plural}.`, detail: 'Blank is not saved as zero.' }
      : formatFractionalPurchaseContainers(
          physicalCasesNum * ledgerUnitsPerCase,
          ledgerUnitsPerCase,
          packUnit,
          yieldUnit
        );

  return (
    <ModalShell open zIndexClass="z-[110]" width="lg" onClose={onClose}>
        <ModalHeader className="px-6 py-5">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-400/90">Item settings</p>
              <h2 className="truncate text-xl font-black tracking-tight text-white">{row.name}</h2>
              <p className="mt-1 truncate text-sm text-slate-400">{row.supplier || 'Unassigned supplier'}</p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="pointer-events-auto relative z-30 min-h-11 min-w-11 rounded-xl p-2 text-slate-400 transition hover:bg-slate-800 hover:text-slate-200"
              aria-label="Close item settings"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
          <nav className="mt-5 flex gap-1.5 rounded-xl bg-slate-950 p-1.5" aria-label="Item settings sections">
            {(
              [
                ['overview', 'Overview'],
                ['pricing', 'Pricing'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setTab(id);
                  setMessage(null);
                  setError(null);
                }}
                className={cn(
                  'flex-1 min-h-11 rounded-lg py-2.5 text-xs font-black uppercase tracking-wide transition',
                  tab === id ? 'bg-emerald-400 text-slate-950 shadow-sm' : 'text-slate-400 hover:text-slate-200'
                )}
              >
                {label}
              </button>
            ))}
          </nav>
        </ModalHeader>

        <ModalBody className="px-6 py-5">
          {tab === 'overview' ? (
            <div className="space-y-5">
              <SubCard
                title="Item hierarchy & metadata"
                description="Department, supplier, and origin used for catalog filters and reporting."
              >
                <div className="grid gap-5 sm:grid-cols-2">
                  <label className="block sm:col-span-2">
                    <span className={LABEL}>Item name</span>
                    <input
                      value={itemName}
                      onChange={(e) => {
                        setItemName(e.target.value);
                        if (itemNameError) setItemNameError(null);
                      }}
                      maxLength={160}
                      placeholder="e.g. Candy Cane Beets (10 lb)"
                      className={INPUT}
                    />
                    <span className="mt-1.5 block text-[11px] leading-relaxed text-slate-600">
                      Clear names improve catalog search and OCR matching. The previous name stays saved as
                      an invoice match alias.
                    </span>
                    {itemNameError ? (
                      <p className="mt-2 text-sm font-semibold text-amber-200">{itemNameError}</p>
                    ) : null}
                  </label>
                  <label className="block sm:col-span-2">
                    <span className={LABEL}>Barcode / POS SKU</span>
                    <input
                      value={barcode}
                      onChange={(e) => {
                        setBarcode(e.target.value);
                        if (barcodeError) setBarcodeError(null);
                      }}
                      maxLength={64}
                      placeholder="Scan or type PLU / UPC"
                      className={INPUT}
                    />
                    <span className="mt-1.5 block text-[11px] leading-relaxed text-slate-600">
                      Used for POS catalog sync and register scans. Leave blank to clear.
                    </span>
                    {barcodeError ? (
                      <p className="mt-2 text-sm font-semibold text-amber-200">{barcodeError}</p>
                    ) : null}
                    {!barcode.trim() ? (
                      <button
                        type="button"
                        className="mt-2 min-h-11 rounded-xl border border-emerald-500/40 px-3 text-xs font-bold text-emerald-300"
                        onClick={() => {
                          if (!row) return;
                          void fetch('/api/inventory/levels', {
                            method: 'PATCH',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                              productId: row.productId,
                              action: 'generateInStoreBarcode',
                            }),
                          })
                            .then(async (res) => {
                              const json = (await res.json()) as { level?: StockLevel; error?: string };
                              if (!res.ok) throw new Error(json.error ?? 'Could not generate barcode.');
                              if (json.level?.barcode) setBarcode(json.level.barcode);
                            })
                            .catch((e: unknown) =>
                              setBarcodeError(e instanceof Error ? e.message : 'Could not generate barcode.')
                            );
                        }}
                      >
                        Generate in-store barcode
                      </button>
                    ) : null}
                  </label>
                  <label className="block sm:col-span-2">
                    <span className={LABEL}>PLU</span>
                    <input
                      value={pluCode}
                      onChange={(e) => setPluCode(e.target.value.replace(/[^\d]/g, '').slice(0, 5))}
                      placeholder="4–5 digits"
                      className={INPUT}
                    />
                  </label>
                  <label className="block sm:col-span-1">
                    <span className={LABEL}>Department</span>
                    <select value={department} onChange={(e) => setDepartment(e.target.value)} className={INPUT}>
                      {departmentOptions.map((dept) => (
                        <option key={dept.code} value={dept.code}>
                          {dept.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block sm:col-span-1">
                    <span className={LABEL}>Category</span>
                    <input
                      readOnly
                      value={
                        departmentOptions.find((dept) => dept.code === department)?.name ??
                        departmentLabel(department)
                      }
                      className={cn(INPUT, 'text-slate-500')}
                    />
                    <span className="mt-1.5 block text-[11px] text-slate-600">Mirrors department.</span>
                  </label>
                  <label className="block sm:col-span-1">
                    <span className={LABEL}>Type</span>
                    <input
                      readOnly
                      value={overviewTypeLabel}
                      className={cn(INPUT, 'text-slate-500')}
                    />
                    <span className="mt-1.5 block text-[11px] text-slate-600">Set in Pricing.</span>
                  </label>
                  <label className="block sm:col-span-1">
                    <span className={LABEL}>Origin</span>
                    <input
                      value={origin}
                      onChange={(e) => setOrigin(e.target.value)}
                      placeholder="e.g. Mexico, local farm"
                      className={INPUT}
                    />
                  </label>
                  <label className="block sm:col-span-2">
                    <span className={LABEL}>Supplier</span>
                    <input value={supplier} onChange={(e) => setSupplier(e.target.value)} className={INPUT} />
                  </label>
                </div>
                <div className="mt-5 border-t border-slate-800/80 pt-5">
                  <p className={LABEL}>Pull / freshness window</p>
                  <p className="mt-3 text-[11px] font-bold uppercase tracking-wide text-slate-500">
                    Lot rotation
                  </p>
                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    <button
                      type="button"
                      onClick={() => {
                        setRotationExplicit(true);
                        setRotationMode('FRESHNESS_WINDOW');
                      }}
                      className={cn(
                        'min-h-11 rounded-xl border px-3 py-2.5 text-left text-xs font-bold transition',
                        rotationMode === 'FRESHNESS_WINDOW' &&
                          (rotationExplicit || !row?.rotationModeSetAt)
                          ? 'border-emerald-500/50 bg-emerald-950/50 text-emerald-200'
                          : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:border-slate-700'
                      )}
                    >
                      Freshness window (FIFO)
                      <span className="mt-1 block text-[10px] font-medium leading-snug text-slate-500">
                        Pulls oldest delivery first. Best for bulk produce without a printed date.
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRotationExplicit(true);
                        setRotationMode('EXPIRATION_DATE');
                      }}
                      className={cn(
                        'min-h-11 rounded-xl border px-3 py-2.5 text-left text-xs font-bold transition',
                        rotationMode === 'EXPIRATION_DATE' &&
                          (rotationExplicit || !row?.rotationModeSetAt)
                          ? 'border-emerald-500/50 bg-emerald-950/50 text-emerald-200'
                          : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:border-slate-700'
                      )}
                    >
                      Expiration date (FEFO)
                      <span className="mt-1 block text-[10px] font-medium leading-snug text-slate-500">
                        Pulls soonest printed expiry date first. Best for packaged and dated items.
                      </span>
                    </button>
                  </div>
                  {rotationMode === 'FRESHNESS_WINDOW' ? (
                    <div className="mt-4">
                      <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                        Freshness window (days)
                      </p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {departmentDefaultShelf != null ? (
                          <button
                            type="button"
                            onClick={() => {
                              setShelfFollowsDepartment(true);
                              setCustomShelfLife('');
                              setShelfLifeDays(departmentDefaultShelf);
                            }}
                            className={cn(
                              'min-h-11 rounded-xl border px-3 text-xs font-bold',
                              shelfFollowsDepartment
                                ? 'border-emerald-500/50 bg-emerald-950/40 text-emerald-200'
                                : 'border-slate-800 text-slate-400'
                            )}
                          >
                            {departmentShelfName} · {departmentDefaultShelf}d
                          </button>
                        ) : null}
                        {[1, 2, 3, 4, 5, 6, 7].map((days) => (
                          <button
                            key={days}
                            type="button"
                            onClick={() => {
                              setShelfFollowsDepartment(false);
                              setShelfLifeDays(days);
                              setCustomShelfLife('');
                            }}
                            className={cn(
                              'min-h-11 min-w-11 rounded-xl border px-3 text-xs font-bold',
                              !shelfFollowsDepartment &&
                                shelfLifeDays === days &&
                                !customShelfLife
                                ? 'border-emerald-500/50 bg-emerald-950/40 text-emerald-200'
                                : 'border-slate-800 text-slate-400'
                            )}
                          >
                            {days}
                          </button>
                        ))}
                      </div>
                      <input
                        type="number"
                        min={1}
                        max={365}
                        placeholder="Custom"
                        value={customShelfLife}
                        onChange={(e) => {
                          setShelfFollowsDepartment(false);
                          setCustomShelfLife(e.target.value);
                        }}
                        className={cn(INPUT, 'mt-2 max-w-[8rem]')}
                      />
                      {renderFlagBeforeRow(
                        'Flag this SKU for rescue when shelf life is within N days before the freshness window ends.'
                      )}
                    </div>
                  ) : (
                    <div className="mt-4 space-y-3">
                      {/* Dated lots skip the per-SKU flag N days before the expiry date. */}
                      <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                        Open lots (expiration)
                      </p>
                      {openLots.map((lot) => {
                        const status = fefoLotGraceStatus({
                          receivedAt: lot.receivedAt,
                          expirationDate: lot.expirationDate,
                          graceDays: fefoGraceDays,
                        });
                        const expiryYmd = lot.expirationDate
                          ? torontoYmd(new Date(lot.expirationDate))
                          : '';
                        const overdue = status.kind === 'overdue';
                        return (
                          <div
                            key={lot.id}
                            className={cn(
                              'rounded-xl border p-3',
                              overdue ? 'border-amber-500/70 bg-amber-950/15' : 'border-slate-800'
                            )}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <p className="text-xs text-slate-400">
                                Received {new Date(lot.receivedAt).toLocaleDateString()} ·{' '}
                                {formatUnits(lot.qtyRemaining)} left
                              </p>
                              {status.kind === 'set' ? (
                                <span
                                  className={cn(
                                    'rounded-full px-2 py-0.5 text-[10px] font-bold',
                                    status.daysLeft <= 0
                                      ? 'bg-amber-950 text-amber-200'
                                      : 'bg-emerald-950 text-emerald-300'
                                  )}
                                >
                                  {status.daysLeft}d left
                                </span>
                              ) : null}
                              {status.kind === 'within_grace' ? (
                                <span className="rounded-full bg-slate-800 px-2 py-0.5 text-[10px] font-bold text-slate-300">
                                  {status.daysRemaining === 0
                                    ? 'Due today'
                                    : `Set within ${status.daysRemaining}d`}
                                </span>
                              ) : null}
                              {status.kind === 'overdue' ? (
                                <span className="rounded-full bg-amber-950 px-2 py-0.5 text-[10px] font-bold text-amber-200">
                                  Overdue — set expiry
                                </span>
                              ) : null}
                            </div>
                            <div className="mt-2">
                              <ExpirationDateField
                                value={expiryYmd}
                                minYmd={torontoYmd(new Date(lot.receivedAt))}
                                overdue={overdue}
                                zIndexClass="z-[130]"
                                onChange={(ymd) => {
                                  if (!row?.productId) return;
                                  const expirationDate = ymd ? `${ymd}T12:00:00.000Z` : null;
                                  void fetch('/api/inventory/lots', {
                                    method: 'PATCH',
                                    headers: { 'Content-Type': 'application/json' },
                                    body: JSON.stringify({
                                      productId: row.productId,
                                      lotId: lot.id,
                                      expirationDate,
                                    }),
                                  })
                                    .then(async (res) => {
                                      if (res.ok) {
                                        setError(null);
                                        setOpenLots((prev) =>
                                          prev.map((entry) =>
                                            entry.id === lot.id ? { ...entry, expirationDate } : entry
                                          )
                                        );
                                        return;
                                      }
                                      const body = (await res.json().catch(() => null)) as {
                                        error?: string;
                                      } | null;
                                      setError(body?.error ?? 'Expiration date could not be saved.');
                                    })
                                    .catch(() => setError('Expiration date could not be saved.'));
                                }}
                              />
                            </div>
                          </div>
                        );
                      })}
                      {openLots.length === 0 ? (
                        <p className="text-xs text-slate-500">
                          No open lots with stock yet — set the expiration date after receiving this item.
                        </p>
                      ) : null}
                    </div>
                  )}
                </div>
                <div className="mt-5 border-t border-slate-800/80 pt-5">
                  <p className={LABEL}>Order minimum ({purchaseNoun.plural})</p>
                  <p className="mt-1 text-xs leading-relaxed text-slate-500">
                    Orders and low-stock alerts when on-hand {purchaseCountPhrase} fall below this level. Use store
                    default unless this SKU needs a different par.
                  </p>
                  <ParCasesToggle
                    className="mt-3"
                    idPrefix="catalog-par"
                    storeDefault={storeDefaultParCases}
                    followStoreDefault={followStorePar}
                    onFollowStoreDefaultChange={setFollowStorePar}
                    customCases={customParCases}
                    onCustomCasesChange={setCustomParCases}
                    containerSingular={purchaseNoun.singular}
                    containerPlural={purchaseNoun.plural}
                  />
                  {(() => {
                    const unitsPerCase = row.casePackSize > 0 ? row.casePackSize : null;
                    const unitLabel = sellUnit.toLowerCase();
                    const storeHint = orderMinimumUnitHint({
                      cases: storeDefaultParCases,
                      unitsPerCase,
                      containerSingular: purchaseNoun.singular,
                      containerPlural: purchaseNoun.plural,
                      unitLabel,
                    });
                    const customHint =
                      !followStorePar || customParParsed.success
                        ? orderMinimumUnitHint({
                            cases: customParParsed.success ? customParParsed.data : customParCases,
                            unitsPerCase,
                            containerSingular: purchaseNoun.singular,
                            containerPlural: purchaseNoun.plural,
                            unitLabel,
                          })
                        : null;
                    const parts = [
                      storeHint ? `Store default: ${storeHint}` : null,
                      customHint ? `Custom: ${customHint}` : null,
                    ].filter((part): part is string => part != null);
                    return parts.length > 0 ? (
                      <p className="mt-2 text-[11px] text-slate-500">{parts.join(' · ')}</p>
                    ) : null;
                  })()}
                  <div className="mt-4">
                    <p className={LABEL}>
                      Minimum on hand (units){' '}
                      <span className="font-semibold normal-case tracking-normal text-slate-500">Optional</span>
                    </p>
                    <div className="mt-2 flex items-center gap-2">
                      <input
                        type="number"
                        min={0}
                        step="any"
                        inputMode="decimal"
                        placeholder="Leave blank to use cases"
                        value={minOnHandInput}
                        disabled={!canEditSharedCatalog}
                        onChange={(event) => setMinOnHandInput(event.target.value)}
                        className={INPUT}
                      />
                      <span className="shrink-0 text-xs font-semibold text-slate-400">
                        {sellUnit.toLowerCase()}
                      </span>
                    </div>
                    {(() => {
                      const parsed = parseMinOnHandUnitsInput(minOnHandInput);
                      if (!parsed.ok || parsed.value == null || parsed.value <= 0 || !(row.casePackSize > 0)) {
                        return null;
                      }
                      const hint = minOnHandOrderHint({
                        minOnHandUnits: parsed.value,
                        casePackSize: row.casePackSize,
                        containerSingular: purchaseNoun.singular,
                        containerPlural: purchaseNoun.plural,
                        unitLabel: sellUnit.toLowerCase(),
                      });
                      if (!hint) return null;
                      return (
                        <p className="mt-2 text-[11px] text-slate-500">
                          {hint}. Overrides the case minimum above. Leave blank to use cases.
                        </p>
                      );
                    })()}
                  </div>
                </div>
                {!canEditSharedCatalog ? (
                  <p className="mt-4 text-xs leading-relaxed text-slate-500">
                    Catalog fields are read-only for your role. You can still correct {purchaseNoun.plural} on hand in
                    Stock.
                  </p>
                ) : null}
                {canEditSharedCatalog ? (
                <button
                  type="button"
                  disabled={busy === 'meta'}
                  onClick={() => {
                    setBusy('meta');
                    setError(null);
                    const parCases = followStorePar
                      ? storeDefaultParCases
                      : customParParsed.success
                        ? normalizeParCases(customParParsed.data)
                        : null;
                    if (parCases === null) {
                      setError('Enter an order minimum, or use the store default.');
                      setBusy(null);
                      return;
                    }
                    const parsedMinOnHand = parseMinOnHandUnitsInput(minOnHandInput);
                    if (!parsedMinOnHand.ok) {
                      setError(parsedMinOnHand.error);
                      setBusy(null);
                      return;
                    }
                    const trimmedName = itemName.trim();
                    if (!trimmedName) {
                      setItemNameError('Item name is required.');
                      setBusy(null);
                      return;
                    }
                    const trimmedBarcode = barcode.trim();
                    const customDays = Number(customShelfLife);
                    const resolvedShelf =
                      rotationMode === 'FRESHNESS_WINDOW'
                        ? customShelfLife.trim() && Number.isFinite(customDays)
                          ? Math.round(customDays)
                          : shelfLifeDays
                        : undefined;
                    void Promise.all([
                      onSaveMetadata({
                        name: trimmedName,
                        barcode: trimmedBarcode ? trimmedBarcode : null,
                        department,
                        supplier,
                        origin,
                        pullSensitivityDays: pullFollowsDepartment ? null : pullSensitivityDays,
                        ...(rotationExplicit ? { rotationMode } : { clearRotationOverride: true }),
                        clearShelfLifeOverride:
                          shelfFollowsDepartment && rotationMode === 'FRESHNESS_WINDOW',
                        parCases,
                        ...((parsedMinOnHand.value ?? null) !== (row.minOnHandUnits ?? null)
                          ? { minOnHandUnits: parsedMinOnHand.value }
                          : {}),
                      }),
                      fetch('/api/inventory/levels', {
                        method: 'PATCH',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                          productId: row!.productId,
                          pluCode: pluCode.trim() || null,
                          ...(shelfFollowsDepartment && rotationMode === 'FRESHNESS_WINDOW'
                            ? { clearShelfLifeOverride: true }
                            : !shelfFollowsDepartment && resolvedShelf
                              ? { shelfLifeDays: resolvedShelf }
                              : {}),
                        }),
                      }),
                    ])
                      .then(() => setMessage('Metadata saved.'))
                      .catch((caught: unknown) => {
                        const message =
                          caught instanceof Error && caught.message.trim()
                            ? caught.message
                            : 'Could not save metadata.';
                        if (message.includes('barcode') || message.includes('POS SKU')) {
                          setBarcodeError(message);
                        } else {
                          setError(message);
                        }
                      })
                      .finally(() => setBusy(null));
                  }}
                  className="mt-6 w-full rounded-xl border border-slate-700 bg-slate-800/80 py-3 text-sm font-black text-emerald-300 transition hover:bg-slate-800 disabled:opacity-50"
                >
                  {busy === 'meta' ? 'Saving…' : 'Save metadata'}
                </button>
                ) : null}
                {error ? (
                  <p className="mt-3 text-sm font-semibold text-amber-200">{error}</p>
                ) : null}
              </SubCard>

              <SubCard
                title="Stock status & audit"
                description="Ledger counts vs what you enter for a physical walk-through."
              >
                {row.low ? (
                  <div className="mb-5 flex items-start gap-3 rounded-xl border border-rose-900/50 bg-rose-950/30 px-4 py-3.5">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" aria-hidden />
                    <div>
                      <p className="text-sm font-black text-rose-100">Below par</p>
                      <p className="mt-0.5 text-xs text-rose-200/85">
                        {purchaseContainerCountLabel(formatUnits(systemCases), systemCases, packUnit)} on hand · par{' '}
                        {purchaseContainerCountLabel(formatUnits(effectiveParCases), effectiveParCases, packUnit)} —
                        consider ordering
                      </p>
                    </div>
                  </div>
                ) : (
                  <p className="mb-5 rounded-xl border border-slate-800 bg-slate-900/50 px-4 py-3 text-xs text-slate-400">
                    Stock is at or above par (
                    {purchaseContainerCountLabel(formatUnits(effectiveParCases), effectiveParCases, packUnit)}).
                  </p>
                )}

                <div className="overflow-hidden rounded-xl border border-slate-800">
                  <div className="border-b border-slate-800 bg-slate-900/60 px-4 py-3">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">On-hand snapshot</p>
                    <p className="mt-1 text-xs text-slate-500">
                      1 {purchaseNoun.singular} = {formatUnits(ledgerUnitsPerCase)} {sellUnit}. Partial{' '}
                      {purchaseCountPhrase} show as fractions
                      (e.g. 8 of 12 = 2/3 {purchaseNoun.singular}).
                    </p>
                  </div>
                  <div className="grid grid-cols-[minmax(0,1fr)_6.5rem_7rem] gap-x-3 px-4 py-2 text-[10px] font-bold uppercase tracking-wider text-slate-600 sm:grid-cols-[minmax(0,1fr)_8rem_7rem]">
                    <span />
                    <span className="text-right">{purchaseNoun.plural}</span>
                    <span className="text-right">Sellable</span>
                  </div>
                  <div className="grid grid-cols-[minmax(0,1fr)_6.5rem_7rem] items-center gap-x-3 border-t border-slate-800/80 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_8rem_7rem]">
                    <span className="text-xs font-semibold text-slate-400">System (ledger)</span>
                    <CaseCountCell
                      unitsOnHand={systemUnits}
                      unitsPerCase={ledgerUnitsPerCase}
                      packUnit={packUnit}
                      emphasis="ledger"
                    />
                    <span className="font-mono text-right text-xs text-slate-400">
                      {formatUnits(systemUnits)} {sellUnit}
                    </span>
                  </div>
                  {overrideDiffersFromLedger ? (
                    <div className="grid grid-cols-[minmax(0,1fr)_6.5rem_7rem] items-center gap-x-3 border-t border-slate-800/80 bg-emerald-950/20 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_8rem_7rem]">
                      <span className="text-xs font-semibold text-emerald-300/90">
                        After apply (draft)
                      </span>
                      <CaseCountCell
                        unitsOnHand={physicalCasesNum === null ? 0 : physicalCasesNum * ledgerUnitsPerCase}
                        unitsPerCase={ledgerUnitsPerCase}
                        packUnit={packUnit}
                        emphasis="physical"
                      />
                      <span className="font-mono text-right text-xs text-emerald-300/90">
                        {formatUnits(physicalCasesNum === null ? 0 : physicalCasesNum * ledgerUnitsPerCase)} {sellUnit}
                      </span>
                    </div>
                  ) : null}
                </div>
              </SubCard>

              <SubCard
                title="Admin physical count override"
                description={`Set ${purchaseNoun.plural} on hand after a floor count. Apply pushes the update to inventory.`}
                className="border-emerald-900/25 bg-gradient-to-b from-emerald-950/15 to-slate-950/40"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {!canOverride ? (
                    <span className="rounded-full border border-slate-700 bg-slate-900 px-3 py-1 text-[10px] font-bold uppercase tracking-wide text-slate-400">
                      Managers only
                    </span>
                  ) : null}
                </div>

                <div className="mt-4 flex flex-col gap-4 sm:flex-row sm:items-end">
                  <label className="min-w-0 flex-1">
                    <span className={LABEL}>{purchaseNoun.plural} on hand</span>
                    <div className="mt-2 flex overflow-hidden rounded-xl border border-slate-600 bg-slate-950 ring-1 ring-emerald-500/20 focus-within:border-emerald-500/40 focus-within:ring-emerald-400/30">
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={physicalCases}
                        onChange={(e) => setPhysicalCases(e.target.value)}
                        disabled={!canOverride}
                        className="min-w-0 flex-1 bg-transparent px-4 py-3 font-mono text-lg font-bold text-white outline-none disabled:opacity-45"
                      />
                      <span className="flex items-center border-l border-slate-700 bg-slate-900/90 px-4 text-xs font-bold uppercase tracking-wide text-slate-400">
                        {purchaseNoun.plural}
                      </span>
                    </div>
                    <p className="mt-2 text-[11px] text-slate-500">
                      {physicalCaseHint.primary}
                      <span className="text-slate-600"> · </span>
                      {physicalCaseHint.detail}
                      {overrideDiffersFromLedger ? (
                        <>
                          <span className="text-slate-600"> · </span>
                          <span className="text-emerald-300/90">Press Apply count to update the ledger.</span>
                        </>
                      ) : null}
                    </p>
                  </label>
                  <button
                    type="button"
                    aria-busy={busy === 'stock'}
                    disabled={
                      !canOverride || busy === 'stock' || physicalCasesNum === null || physicalCountNegative
                    }
                    onClick={() => {
                      if (physicalCasesNum === null) {
                        setError(`Enter the ${purchaseNoun.plural} on hand. A blank field is not saved as zero.`);
                        return;
                      }
                      setBusy('stock');
                      setError(null);
                      void onUpdatePhysicalCount(physicalCasesNum)
                        .then((nextAudit) => {
                          setAudit(nextAudit);
                          setMessage('Physical count updated.');
                        })
                        .catch((e: Error) => setError(e.message))
                        .finally(() => setBusy(null));
                    }}
                    className="w-full shrink-0 rounded-xl bg-emerald-400 px-6 py-3.5 text-sm font-black text-slate-950 transition hover:bg-emerald-300 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto sm:min-w-[10.5rem]"
                  >
                    {busy === 'stock' ? 'Applying…' : 'Apply count'}
                  </button>
                </div>

                <p className="mt-4 rounded-lg border border-slate-800/80 bg-slate-950/50 px-3 py-2.5 text-[11px] text-slate-500">
                  {audit ? (
                    <>
                      Last override{' '}
                      <span className="font-medium text-slate-300">
                        {new Date(audit.timestamp).toLocaleString()} · {audit.staffName ?? audit.staffId}
                      </span>
                    </>
                  ) : (
                    'No admin override recorded yet.'
                  )}
                </p>
              </SubCard>

              {canMergeProducts && row ? (
                <SubCard
                  title="Merge into another product"
                  description="Pick the duplicate SKU to absorb into this catalog item (target)."
                >
                  <input
                    type="search"
                    className={INPUT}
                    placeholder="Search duplicate to merge in"
                    value={mergeQuery}
                    onChange={(e) => {
                      const q = e.target.value;
                      setMergeQuery(q);
                      if (!q.trim()) return;
                      void fetch(`/api/inventory/catalog-search?q=${encodeURIComponent(q.trim())}`, {
                        cache: 'no-store',
                      })
                        .then((res) => res.json())
                        .then((json: { products?: { id: string; name: string }[] }) =>
                          setMergeHits(json.products ?? [])
                        );
                    }}
                  />
                  <ul className="mt-2 space-y-1">
                    {mergeHits.slice(0, 5).map((hit) => (
                      <li key={hit.id}>
                        <button
                          type="button"
                          className="min-h-11 w-full rounded-lg px-2 text-left text-sm text-violet-200 hover:bg-slate-800"
                          onClick={() => setMergeTargetId(hit.id)}
                        >
                          {hit.name}
                        </button>
                      </li>
                    ))}
                  </ul>
                  {mergeTargetId ? (
                    <button
                      type="button"
                      className="mt-4 w-full rounded-xl border border-violet-500/40 py-3 text-sm font-black text-violet-200"
                      onClick={() => {
                        if (
                          !window.confirm(
                            `Merge the selected duplicate into “${row.name}”? This cannot be undone.`
                          )
                        ) {
                          return;
                        }
                        void fetch('/api/inventory/products/merge', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({
                            sourceProductId: mergeTargetId,
                            targetProductId: row.productId,
                          }),
                        })
                          .then(async (res) => {
                            const json = (await res.json()) as { error?: string };
                            if (!res.ok) throw new Error(json.error ?? 'Merge failed.');
                            setMessage('Products merged.');
                            onClose();
                          })
                          .catch((e: unknown) =>
                            setError(e instanceof Error ? e.message : 'Merge failed.')
                          );
                      }}
                    >
                      Confirm merge into selected product
                    </button>
                  ) : null}
                </SubCard>
              ) : null}

              {canRemoveFromCatalog && onRemoveFromCatalog ? (
                <SubCard
                  title="Remove from catalog"
                  description="Hides this SKU from admin and receiving lists. Ledger history is kept. Receiving the same item again will restore it."
                  className="border-rose-900/30 bg-rose-950/10"
                >
                  <button
                    type="button"
                    disabled={busy === 'remove'}
                    onClick={() => {
                      if (
                        !window.confirm(
                          `Remove "${row.name}" from the catalog? This cannot be undone from the UI except by receiving the item again.`
                        )
                      ) {
                        return;
                      }
                      setBusy('remove');
                      setError(null);
                      void onRemoveFromCatalog()
                        .then(() => setMessage('Item removed from catalog.'))
                        .catch((e: Error) => setError(e.message))
                        .finally(() => setBusy(null));
                    }}
                    className="w-full rounded-xl border border-rose-800/60 bg-rose-950/40 py-3 text-sm font-black text-rose-200 transition hover:bg-rose-950/60 disabled:opacity-50"
                  >
                    {busy === 'remove' ? 'Removing…' : 'Remove from catalog (admin)'}
                  </button>
                </SubCard>
              ) : null}
            </div>
          ) : null}

          {tab === 'pricing' ? (
            <PricingYieldCard
              compactHeader
              showCaseShelf={false}
              caseCostEditToggle
              caseCostEditing={caseCostEditing}
              onCaseCostEditingChange={(editing) => {
                setCaseCostEditing(editing);
                if (editing) {
                  setCaseCostInput(caseCost != null && caseCost > 0 ? caseCost.toFixed(2) : caseCostInput);
                }
              }}
              caseCostInput={caseCostInput}
              onCaseCostInput={(value) => {
                caseCostDirtyRef.current = true;
                setCaseCostInput(value);
                setAnchoredCaseCost(toNumber(value));
              }}
              onResetCaseCost={() => {
                caseCostDirtyRef.current = false;
                setAnchoredCaseCost(catalogCaseCostBaseline);
                setCaseCostInput(
                  catalogCaseCostBaseline > 0 ? catalogCaseCostBaseline.toFixed(2) : ''
                );
              }}
              caseCostOverridden={caseCostOverridden}
              caseCost={caseCost}
              previousCaseCost={row.previousCaseCost ?? null}
              packSize={packSize}
              splitFactor={splitFactor}
              multiplier={
                countWeightPair
                  ? parsedCountWeightFactor != null
                    ? countWeightFactor
                    : '1'
                  : multiplier
              }
              packUnit={packUnit}
              yieldUnit={yieldUnit}
              countWeightFactor={countWeightPair ? parsedCountWeightFactor : undefined}
              conversionField={
                countWeightPair
                  ? {
                      label: `1 ${packUnit} =`,
                      suffix: yieldUnit,
                      value: countWeightFactor,
                      onChange: setCountWeightFactor,
                    }
                  : undefined
              }
              unitGroups={YIELD_UNIT_GROUPS}
              caseShelfPrice={currentCaseFloor}
              currentRetailPrice={currentRetailPrice}
              marginMode={marginMode}
              customMarginPercent=""
              quote={quote}
              onPackSize={setPackSize}
              onSplitFactor={setSplitFactor}
              onMultiplier={setMultiplier}
              onPackUnit={(unit) => {
                setPackUnit(unit);
                applyConvertedMultiplier(unit, yieldUnit);
                applyCountWeightFactorForPair(unit, yieldUnit);
              }}
              onYieldUnit={(unit) => {
                setYieldUnit(unit);
                applyConvertedMultiplier(packUnit, unit);
                applyCountWeightFactorForPair(packUnit, unit);
              }}
              onCaseShelfPrice={onCaseShelfPriceChange}
              onMarginMode={applyMarginMode}
              onCustomMargin={() => {}}
              onRetailFloorPrice={onFloorPriceChange}
              idPrefix="catalog"
              showPrepTrimYield
              yieldPct={yieldPct}
              onYieldPctChange={setYieldPct}
            >
              {saveBlock ? (
                <p className="text-sm font-semibold text-amber-200" role="alert">
                  {saveBlock}
                </p>
              ) : null}
              {canEditSharedCatalog ? (
              <button
                type="button"
                disabled={busy === 'case' || saveBlock != null}
                onClick={() => {
                  if (saveBlock) {
                    setError(saveBlock);
                    return;
                  }
                  if (!row) return;
                  const caseCostToSave =
                    caseCost != null && caseCost > 0 ? caseCost : toNumber(caseCostInput);
                  const payload = {
                    packSize: pack,
                    splitFactor: divisor,
                    multiplier: pricingMultiplier,
                    packMeasureUnit: packUnit,
                    yieldMeasureUnit: yieldUnit,
                    retailUnit: yieldUnit,
                    retailPrice: priceNumber,
                    caseCost: caseCostToSave,
                    yieldPct,
                    countWeightFactor: isCountWeightPair(packUnit, yieldUnit, pricingCatalog)
                      ? parsedCountWeightFactor
                      : null,
                  };
                  setBusy('case');
                  setError(null);
                  void saveCatalogPricing({
                    save: async (confirmUnitCostChange) => {
                      const saved = await onSaveCase({
                        ...payload,
                        ...(confirmUnitCostChange ? { confirmUnitCostChange: true } : {}),
                      });
                      const yieldRes = await fetch('/api/inventory/levels', {
                        method: 'PATCH',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                          productId: row.productId,
                          packSize: pack,
                          splitFactor: divisor,
                          yieldPct,
                        }),
                      });
                      const yieldJson = (await yieldRes.json()) as {
                        success?: boolean;
                        error?: string;
                        level?: StockLevel;
                      };
                      if (!yieldRes.ok || !yieldJson.success) {
                        throw new Error(yieldJson.error ?? 'Could not save prep / trim yield.');
                      }
                      return yieldJson.level ?? saved;
                    },
                    confirm: (message) => window.confirm(message),
                  })
                    .then((saved) => {
                      caseCostDirtyRef.current = false;
                      setCatalogCaseCostBaseline(caseCostToSave);
                      setAnchoredCaseCost(caseCostToSave);
                      setCaseCostInput(
                        caseCostToSave > 0 ? caseCostToSave.toFixed(2) : ''
                      );
                      setCaseCostEditing(false);
                      if (saved && saved.retailPrice != null && saved.retailPrice > 0) {
                        const synced = syncCustomPriceSurfaces({
                          rows: [{ productId: row.productId, retailPrice: row.retailPrice }],
                          saved: { productId: row.productId, retailPrice: saved.retailPrice },
                          caseDerivedFloor: currentRetailPrice,
                        });
                        if (marginMode === 'custom') customFloorEditedRef.current = true;
                        setCurrentRetailPrice(synced.settingsFloor);
                      }
                      setMessage('Pricing & pack saved.');
                    })
                    .catch((caught: unknown) => {
                      const message =
                        caught instanceof Error && caught.message.trim()
                          ? caught.message
                          : 'Could not save pricing. Check the connection and try again.';
                      setError(message);
                    })
                    .finally(() => setBusy(null));
                }}
                className="w-full rounded-xl bg-emerald-400 py-3.5 text-sm font-black text-slate-950 transition hover:bg-emerald-300 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busy === 'case' ? 'Saving…' : 'Save pricing & pack'}
              </button>
              ) : null}
            </PricingYieldCard>
          ) : null}
        </ModalBody>

        {(message || error) && (
          <ModalFooter className="px-6 py-3">
            {message ? <p className="text-sm font-semibold text-emerald-300">{message}</p> : null}
            {error ? (
              <p role="alert" className="text-sm text-amber-200">
                {error}
              </p>
            ) : null}
          </ModalFooter>
        )}
    </ModalShell>
  );
}

function toNumber(raw: string): number {
  const n = Number(raw);
  return Number.isFinite(n) ? n : 0;
}
