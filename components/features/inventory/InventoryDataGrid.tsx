'use client';

import React from 'react';
import { ChevronDown } from 'lucide-react';
import type { StockLevel } from '@/lib/domains/inventory/stock';
import { itemOriginLabel } from '@/components/features/inventory/RetailFloorItemCardMeta';
import {
  catalogDisplayCaseCost,
  formatCurrency,
  formatUnits,
} from '@/lib/domains/receiving/yieldPricing';
import {
  inventoryCardPackCountLabel,
  inventoryCardSellableUnitLabel,
} from '@/lib/domains/inventory/itemSettingsUnitLabels';
import { ScrollTable } from '@/components/ui/layout';
import { OfflineSyncBadge } from '@/components/ui/OfflineSyncBadge';
import { cn } from '@/lib/utils/cn';
import { isGroupOpen, summarizeGroup, type GroupCollapseState } from '@/lib/domains/ui/collapsibleGroups';
import {
  catalogStockTotals,
  type CatalogStockTotals,
} from '@/lib/domains/inventory/catalogStockTotals';
import {
  computeItemMargin,
  formatMarginPct,
  formatProfitPerUnit,
  itemMarginAccessibleLabel,
} from '@/lib/domains/inventory/itemMargin';
import { PreviousCaseCost } from '@/components/features/inventory/PreviousCaseCost';

const CATALOG_COLUMN_COUNT = 8;

const TH =
  'px-4 py-3 text-[10px] font-bold uppercase tracking-wider text-slate-500 whitespace-nowrap';

function packForPricing(row: StockLevel): number {
  return row.receivePackSize > 0 ? row.receivePackSize : row.casePackSize > 0 ? row.casePackSize : 1;
}

function splitForPricing(row: StockLevel): number {
  return row.splitFactor > 0 ? row.splitFactor : 1;
}

function currentCaseCost(row: StockLevel): number | null {
  const cost = catalogDisplayCaseCost({
    receiveCaseCost: row.receiveCaseCost,
    standardCost: row.unitCost,
    packSize: packForPricing(row) * (row.yieldMultiplier ?? 1),
    splitFactor: splitForPricing(row),
  });
  return cost != null && cost > 0 ? cost : null;
}

function displayCaseCost(row: StockLevel): string {
  const cost = currentCaseCost(row);
  return cost != null ? formatCurrency(cost) : '—';
}

function shelfTone(row: StockLevel): { cell: string; sub?: React.ReactNode } {
  const inPullWindow = row.shelfInPullWindow;
  const expired = row.daysRemaining < 0;
  return {
    cell: cn(
      row.shelfLifeMuted ? 'text-slate-500' : 'font-mono tabular-nums',
      !row.shelfLifeMuted && expired
        ? 'font-bold text-rose-300'
        : !row.shelfLifeMuted && inPullWindow
          ? 'font-bold text-amber-300'
          : !row.shelfLifeMuted
            ? 'text-slate-300'
            : undefined
    ),
    sub:
      !row.shelfLifeMuted && inPullWindow && row.daysRemaining >= 0 ? (
        <span className="ml-1 text-[10px] font-bold text-amber-400/90">≤{row.pullDays}d pull</span>
      ) : undefined,
  };
}

function formatInventoryCardBreakdown(totals: CatalogStockTotals, sellableUnit: string): string {
  const parts = [
    `Floor ${formatUnits(totals.floor)} ${sellableUnit}`,
    `Prep ${formatUnits(totals.rescue)} ${sellableUnit}`,
    `Finished ${formatUnits(totals.production)} ${sellableUnit}`,
  ];
  if (totals.storage > 0) {
    parts.push(`Storage ${formatUnits(totals.storage)} ${sellableUnit}`);
  }
  return parts.join(' · ');
}

function CatalogOnHandBreakdown({ row }: { row: StockLevel }) {
  const totals = catalogStockTotals(row);
  const sellableUnit = inventoryCardSellableUnitLabel(row.yieldMeasureUnit, row.unitType);
  return (
    <span className="block truncate text-[10px] font-normal text-slate-500">
      {formatInventoryCardBreakdown(totals, sellableUnit)}
    </span>
  );
}

function OnHandBadges({ row, hideLow = false }: { row: StockLevel; hideLow?: boolean }) {
  const totals = catalogStockTotals(row);
  return (
    <>
      {totals.total <= 0 ? (
        <span className="ml-2 rounded-md bg-slate-800 px-1.5 py-0.5 text-[10px] font-bold text-slate-400">
          Out
        </span>
      ) : null}
      {row.low && row.onHand > 0 && !hideLow ? (
        <span className="ml-2 rounded-md bg-rose-950/80 px-1.5 py-0.5 text-[10px] font-bold text-rose-300">
          Low
        </span>
      ) : null}
    </>
  );
}

function CatalogItemCard({ row, onSelect }: { row: StockLevel; onSelect: () => void }) {
  const unit = inventoryCardSellableUnitLabel(row.yieldMeasureUnit, row.unitType);
  const shelf = shelfTone(row);
  const margin = computeItemMargin(row);
  const marginLabel = itemMarginAccessibleLabel(margin, row.targetMargin);

  return (
    <button
      type="button"
      onClick={onSelect}
      className="w-full rounded-xl border border-slate-800/90 bg-slate-950/70 p-3 text-left transition hover:border-slate-700 hover:bg-slate-900/80 active:scale-[0.99]"
    >
      <div className="flex min-w-0 items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-bold text-slate-100">{row.name}</p>
          <p className="truncate text-[11px] text-slate-500">{row.category}</p>
        </div>
        {row.low && row.onHand > 0 ? (
          <span className="shrink-0 rounded-md bg-rose-950/80 px-1.5 py-0.5 text-[10px] font-bold text-rose-300">
            Low
          </span>
        ) : null}
      </div>

      <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-[11px]">
        <div className="min-w-0 sm:col-span-2">
          <dt className="text-[9px] font-bold uppercase tracking-wider text-slate-500">Supplier</dt>
          <dd className="truncate text-slate-300" title={row.supplier}>
            {row.supplier}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-[9px] font-bold uppercase tracking-wider text-slate-500">Origin</dt>
          <dd className="truncate font-semibold text-slate-200" title={itemOriginLabel(row)}>
            {itemOriginLabel(row)}
          </dd>
        </div>
        <div>
          <dt className="text-[9px] font-bold uppercase tracking-wider text-slate-500">On packs</dt>
          <dd className="font-mono tabular-nums text-slate-300">
            {row.onHandCases > 0
              ? inventoryCardPackCountLabel(
                  formatUnits(row.onHandCases),
                  row.onHandCases,
                  row.packMeasureUnit
                )
              : '—'}
          </dd>
        </div>
        <div className="min-w-0 sm:col-span-2">
          <dt className="text-[9px] font-bold uppercase tracking-wider text-slate-500">On hand</dt>
          <dd className="min-w-0 font-mono font-bold tabular-nums text-slate-200">
            {catalogStockTotals(row).total > 0 ? (
              <>
                {formatUnits(catalogStockTotals(row).total)} {unit}
              </>
            ) : (
              <span className="text-slate-500">—</span>
            )}
            <OnHandBadges row={row} hideLow />
            {catalogStockTotals(row).total > 0 ? <CatalogOnHandBreakdown row={row} /> : null}
          </dd>
        </div>
        <div>
          <dt className="text-[9px] font-bold uppercase tracking-wider text-slate-500">Case cost</dt>
          <dd className="flex flex-wrap items-baseline gap-x-1 font-mono tabular-nums text-slate-300">
            <span>{displayCaseCost(row)}</span>
            {currentCaseCost(row) != null ? (
              <PreviousCaseCost current={currentCaseCost(row)} previous={row.previousCaseCost} />
            ) : null}
          </dd>
        </div>
        <div>
          <dt className="text-[9px] font-bold uppercase tracking-wider text-slate-500">Shelf price</dt>
          <dd className="font-mono tabular-nums text-slate-300">{formatCurrency(row.retailPrice)}</dd>
        </div>
        <div>
          <dt className="text-[9px] font-bold uppercase tracking-wider text-slate-500">Shelf life</dt>
          <dd className={cn('text-xs', shelf.cell)}>
            {row.shelfLifeLabel}
            {shelf.sub}
          </dd>
        </div>
        <div>
          <dt className="text-[9px] font-bold uppercase tracking-wider text-slate-500">Margin</dt>
          {margin.kind === 'value' ? (
            <dd className="font-mono tabular-nums" title={marginLabel} aria-label={marginLabel}>
              <span className={margin.belowTarget ? 'text-rose-300' : 'text-emerald-400'}>
                {formatMarginPct(margin.marginPct)}
              </span>
              <span className="ml-1 text-[10px] text-slate-500">
                {formatProfitPerUnit(margin.profitPerUnit, unit)}
              </span>
            </dd>
          ) : (
            <dd className="text-slate-500" title={marginLabel} aria-label={marginLabel}>
              —
            </dd>
          )}
        </div>
      </dl>
    </button>
  );
}

export function InventoryDataGrid({
  groups,
  loading,
  onSelect,
  emptyLabel = 'No items match these filters. Try reset or receive product on Receive.',
  autoExpand = false,
  groupState,
  onToggleGroup,
}: {
  groups: Array<{ key: string; label: string; rows: StockLevel[] }>;
  loading: boolean;
  onSelect: (row: StockLevel) => void;
  emptyLabel?: string;
  autoExpand?: boolean;
  groupState?: GroupCollapseState;
  onToggleGroup?: (key: string) => void;
}) {
  if (loading) {
    return (
      <div className="space-y-2 overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/50 p-3 md:p-4">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="h-28 animate-pulse rounded-xl bg-slate-800/80 md:h-10" />
        ))}
      </div>
    );
  }

  const total = groups.reduce((n, g) => n + g.rows.length, 0);
  if (total === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-700 bg-slate-900/50 px-4 py-12 text-center text-sm text-slate-300 sm:px-6">
        {emptyLabel}
      </div>
    );
  }

  return (
    <div className="min-w-0 overflow-hidden rounded-2xl border border-slate-800/90 bg-slate-900/50 shadow-lg shadow-black/10">
      <div className="flex items-center justify-end border-b border-slate-800/80 px-3 py-2">
        <OfflineSyncBadge />
      </div>
      <div className="space-y-3 p-3 md:hidden">
        {groups.map((group) => (
          <MobileGroupBlock
            key={group.key}
            group={group}
            onSelect={onSelect}
            open={
              group.key === 'all' ||
              !groupState ||
              isGroupOpen(groupState, group.key, { autoExpand })
            }
            onToggle={() => onToggleGroup?.(group.key)}
          />
        ))}
      </div>

      <ScrollTable className="hidden md:block">
        <table className="w-full min-w-[980px] border-collapse text-left text-sm">
          <thead className="sticky top-0 z-10 border-b border-slate-800 bg-slate-950/95 backdrop-blur-sm">
            <tr>
              <th scope="col" className={cn(TH, 'min-w-[11rem]')}>
                Item
              </th>
              <th scope="col" className={cn(TH, 'min-w-[7rem]')}>
                Supplier
              </th>
              <th scope="col" className={cn(TH, 'min-w-[5.5rem]')}>
                Origin
              </th>
              <th scope="col" className={cn(TH, 'text-right')}>
                On packs
              </th>
              <th scope="col" className={cn(TH, 'text-right')}>
                On hand
              </th>
              <th scope="col" className={cn(TH, 'text-right')}>
                Case cost
              </th>
              <th scope="col" className={cn(TH, 'text-right')}>
                Shelf price
              </th>
              <th scope="col" className={cn(TH, 'text-right')}>
                Shelf life
              </th>
            </tr>
          </thead>
          <tbody>
            {groups.map((group) => (
              <GroupTableBlock
                key={group.key}
                group={group}
                onSelect={onSelect}
                open={
                  group.key === 'all' ||
                  !groupState ||
                  isGroupOpen(groupState, group.key, { autoExpand })
                }
                onToggle={() => onToggleGroup?.(group.key)}
              />
            ))}
          </tbody>
        </table>
      </ScrollTable>
    </div>
  );
}

function GroupSummaryBadges({ rows }: { rows: StockLevel[] }) {
  const { count, lowCount } = summarizeGroup(rows);
  return (
    <>
      <span className="font-mono text-slate-500">({count})</span>
      {lowCount > 0 ? (
        <span className="ml-auto rounded-md bg-rose-950/80 px-1.5 py-0.5 text-[10px] font-bold normal-case tracking-normal text-rose-300">
          {lowCount} low
        </span>
      ) : null}
    </>
  );
}

function MobileGroupBlock({
  group,
  onSelect,
  open,
  onToggle,
}: {
  group: { key: string; label: string; rows: StockLevel[] };
  onSelect: (row: StockLevel) => void;
  open: boolean;
  onToggle: () => void;
}) {
  const multi = group.key !== 'all';
  const panelId = `inventory-mobile-${group.key}`;

  return (
    <section className="min-w-0">
      {multi ? (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={onToggle}
          className="mb-2 flex min-h-11 w-full items-center gap-2 rounded-lg px-1 text-left text-xs font-black uppercase tracking-wide text-slate-300"
        >
          <ChevronDown className={cn('h-4 w-4 shrink-0 transition', open && 'rotate-180')} />
          {group.label}
          <GroupSummaryBadges rows={group.rows} />
        </button>
      ) : null}
      {open ? (
        <ul id={multi ? panelId : undefined} className="space-y-2">
          {group.rows.map((row) => (
            <li key={row.productId}>
              <CatalogItemCard row={row} onSelect={() => onSelect(row)} />
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function GroupTableBlock({
  group,
  onSelect,
  open,
  onToggle,
}: {
  group: { key: string; label: string; rows: StockLevel[] };
  onSelect: (row: StockLevel) => void;
  open: boolean;
  onToggle: () => void;
}) {
  const multi = group.key !== 'all';
  const panelId = `inventory-table-${group.key}`;

  return (
    <>
      {multi ? (
        <tr className="bg-slate-950/60">
          <td colSpan={CATALOG_COLUMN_COUNT} className="px-4 py-2">
            <button
              type="button"
              aria-expanded={open}
              aria-controls={panelId}
              onClick={onToggle}
              className="flex min-h-11 w-full items-center gap-2 text-left text-xs font-black uppercase tracking-wide text-slate-300"
            >
              <ChevronDown className={cn('h-4 w-4 transition', open && 'rotate-180')} />
              {group.label}
              <GroupSummaryBadges rows={group.rows} />
            </button>
          </td>
        </tr>
      ) : null}
      {open
        ? group.rows.map((row, index) => {
            const shelf = shelfTone(row);
            const unit = inventoryCardSellableUnitLabel(row.yieldMeasureUnit, row.unitType);

            return (
              <tr
                key={row.productId}
                id={index === 0 && multi ? panelId : undefined}
                onClick={() => onSelect(row)}
                className={cn(
                  'cursor-pointer border-b border-slate-800/60 transition hover:bg-slate-800/50',
                  index % 2 === 0 ? 'bg-slate-900/20' : 'bg-transparent'
                )}
              >
                <td className="min-w-0 px-4 py-2.5">
                  <p className="truncate text-sm font-semibold text-slate-100" title={row.name}>
                    {row.name}
                  </p>
                  <p className="truncate text-[10px] text-slate-500">{row.category}</p>
                </td>
                <td className="max-w-[9rem] px-4 py-2.5">
                  <span className="block truncate text-slate-400" title={row.supplier}>
                    {row.supplier}
                  </span>
                </td>
                <td className="max-w-[7rem] px-4 py-2.5">
                  <span
                    className="block truncate text-slate-300"
                    title={itemOriginLabel(row)}
                  >
                    {itemOriginLabel(row)}
                  </span>
                </td>
                <td className="whitespace-nowrap px-4 py-2.5 text-right font-mono text-xs tabular-nums text-slate-300">
                  {row.onHandCases > 0
                    ? inventoryCardPackCountLabel(
                        formatUnits(row.onHandCases),
                        row.onHandCases,
                        row.packMeasureUnit
                      )
                    : '—'}
                </td>
                <td className="max-w-[9rem] px-4 py-2.5 text-right font-mono text-xs tabular-nums text-slate-200">
                  <div className="min-w-0">
                    {catalogStockTotals(row).total > 0 ? (
                      <>
                        {formatUnits(catalogStockTotals(row).total)} {unit}
                      </>
                    ) : (
                      <span className="text-slate-500">—</span>
                    )}
                    <OnHandBadges row={row} />
                    {catalogStockTotals(row).total > 0 ? <CatalogOnHandBreakdown row={row} /> : null}
                  </div>
                </td>
                <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums text-slate-300">
                  {displayCaseCost(row)}
                </td>
                <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums text-slate-200">
                  {formatCurrency(row.retailPrice)}
                </td>
                <td className={cn('px-4 py-2.5 text-right text-xs', shelf.cell)}>
                  {row.shelfLifeLabel}
                  {shelf.sub}
                </td>
              </tr>
            );
          })
        : null}
    </>
  );
}
