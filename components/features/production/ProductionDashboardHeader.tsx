'use client';

import React from 'react';
import { BookOpen, ChefHat, Plus, Printer } from 'lucide-react';
import {
  ProductionMobileSectionNav,
  type ProductionMobileSection,
} from '@/components/features/production/ProductionMobileSectionNav';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils/cn';

export type ProductionDashboardHeaderProps = {
  mobileSection: ProductionMobileSection;
  onMobileSectionChange: (section: ProductionMobileSection) => void;
  canEditBom: boolean;
  canExecuteBom: boolean;
  onNewBom: () => void;
  onExecuteBatch: () => void;
  onScrollToCatalog: () => void;
  onPrintLabels?: () => void;
  labelPrintEnabled?: boolean;
  syncing?: boolean;
  wasteKpiRefreshError?: string | null;
};

const actionClass =
  'box-border min-h-11 h-auto w-full min-w-0 flex-col items-center justify-center gap-1 overflow-hidden whitespace-normal break-words px-1 py-2 text-center text-xs leading-tight sm:w-auto sm:flex-row sm:gap-2 sm:overflow-visible sm:whitespace-nowrap sm:px-4';

export function ProductionDashboardHeader({
  mobileSection,
  onMobileSectionChange,
  canEditBom,
  canExecuteBom,
  onNewBom,
  onExecuteBatch,
  onScrollToCatalog,
  onPrintLabels,
  labelPrintEnabled = false,
  syncing = false,
  wasteKpiRefreshError = null,
}: ProductionDashboardHeaderProps) {
  const changeSection = (section: ProductionMobileSection) => {
    onMobileSectionChange(section);
    if (window.matchMedia('(max-width: 1023px)').matches) {
      window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    }
  };

  return (
    <>
      <header className="relative z-40 mb-3 rounded-2xl border border-slate-800/90 bg-slate-900/60 p-3 sm:p-5">
        <div className="flex min-w-0 flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0">
            <p className="text-xs font-bold uppercase tracking-widest text-emerald-200">
              Production Operations
            </p>
            <h1 className="text-lg font-black tracking-tight text-white sm:text-2xl lg:text-3xl">
              Production Dashboard
            </h1>
          </div>
          <div className="min-w-0 lg:max-w-xl lg:justify-end">
            <div
              role="toolbar"
              aria-label="Production actions"
              className="grid w-full min-w-0 grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-nowrap sm:items-center sm:justify-end"
            >
              {canEditBom ? (
                <Button
                  type="button"
                  variant="secondary"
                  className={cn(actionClass, 'border-emerald-500/40 bg-slate-950 font-bold text-emerald-300')}
                  onClick={onNewBom}
                >
                  <Plus className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden />
                  <span className="max-w-full">New BOM</span>
                </Button>
              ) : null}
              {canExecuteBom ? (
                <Button
                  type="button"
                  variant="secondary"
                  className={cn(actionClass, 'border-amber-500/40 bg-amber-400/90 font-black text-slate-950')}
                  onClick={onExecuteBatch}
                >
                  <ChefHat className="h-4 w-4 shrink-0" aria-hidden />
                  <span className="max-w-full">Execute batch</span>
                </Button>
              ) : null}
              {labelPrintEnabled && onPrintLabels ? (
                <Button
                  type="button"
                  variant="secondary"
                  className={cn(
                    actionClass,
                    'col-span-2 border-emerald-500/35 bg-emerald-500/10 font-bold text-emerald-200 sm:col-span-1'
                  )}
                  onClick={onPrintLabels}
                >
                  <Printer className="h-4 w-4 shrink-0" aria-hidden />
                  <span className="max-w-full">Print labels</span>
                </Button>
              ) : null}
              <Button
                type="button"
                variant="secondary"
                className={cn(actionClass, 'hidden font-bold sm:inline-flex')}
                onClick={onScrollToCatalog}
              >
                <BookOpen className="h-4 w-4 shrink-0" aria-hidden />
                <span className="max-w-full">Catalog</span>
              </Button>
            </div>
          </div>
        </div>
        {syncing ? (
          <p className="mt-2 text-xs text-slate-400">Syncing waste KPI…</p>
        ) : null}
        {wasteKpiRefreshError ? (
          <p className="mt-2 rounded-xl border border-amber-900/50 bg-amber-950/30 px-3 py-2 text-xs font-semibold text-amber-200">
            {wasteKpiRefreshError}
          </p>
        ) : null}
      </header>

      <div className="sticky top-14 z-30 -mx-3 border-b border-slate-800/80 bg-production-bg/95 px-3 pb-2 pt-1 backdrop-blur-md sm:-mx-6 sm:px-6 lg:static lg:mx-0 lg:border-0 lg:bg-transparent lg:p-0 lg:backdrop-blur-none">
        <ProductionMobileSectionNav active={mobileSection} onChange={changeSection} />
      </div>
    </>
  );
}