'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { ModalShell } from '@/components/ui/layout/ModalShell';
import { catalogSearchSeedFromInvoiceName } from '@/lib/domains/receiving/invoiceMatchChoice';
import {
  isReceivePickerUnit,
  RECEIVE_PICKER_UNITS,
  type ReceivePickerUnit,
} from '@/lib/domains/receiving/invoiceUnitKind';
import {
  invoiceLineStrongCatalogMatch,
  rankCatalogCandidatesForInvoiceLine,
  shouldHideCreateNewSkuButton,
  type CatalogSuggestion,
} from '@/lib/domains/receiving/invoiceLineReview';

type MatchSource = 'code' | 'learned_name' | 'name';

export interface CatalogPick {
  id: string;
  name: string;
}

export interface CheckStep {
  label: string;
  onPrev: () => void;
  onNext: () => void;
  prevDisabled?: boolean;
  nextDisabled?: boolean;
}

/**
 * Product search and the remember toggle for one receive line.
 * The invoice review opens the search in a bottom sheet. The yield board keeps it inline.
 */
export function ReceiveLineProductMatch({
  productName,
  invoiceItemName,
  matchSource,
  matchPrintedValue,
  supplierName,
  supplierSaved,
  pickerOpen,
  remember,
  createNew,
  showRemember,
  onPick,
  onCreateNew,
  onChange,
  onUnlink,
  onRemember,
  onMatchExisting,
  presentation = 'inline',
  pill,
  onClose,
  checkStep,
  onMatchCheck,
  watchCatalog = false,
  receiveUnit,
  receiveUnitLowConfidence = false,
  receiveUnitConfirmed = false,
  onReceiveUnit,
  onConfirmReceiveUnit,
}: {
  productName: string | null;
  /** Printed invoice line name — used to seed catalog search when unmatched. */
  invoiceItemName?: string;
  matchSource?: MatchSource | null;
  matchPrintedValue?: string | null;
  supplierName?: string | null;
  supplierSaved: boolean;
  pickerOpen: boolean;
  remember: boolean;
  createNew: boolean;
  showRemember: boolean;
  onPick: (product: CatalogPick) => void;
  onCreateNew: () => void;
  onMatchExisting: () => void;
  onChange: () => void;
  onUnlink: () => void;
  onRemember: (value: boolean) => void;
  presentation?: 'inline' | 'sheet';
  pill?: string | null;
  onClose?: () => void;
  /** Set only when the sheet was opened from the Check chip. */
  checkStep?: CheckStep | null;
  /** Catalog check for this line. Pending until the search resolves or fails. */
  onMatchCheck?: (check: 'pending' | 'none' | 'strong' | 'failed') => void;
  /** Keep searching after create-new is set, so a late strong hit can be undone. */
  watchCatalog?: boolean;
  /** Unit actually received. Shown when the line can change it. */
  receiveUnit?: string;
  /** OCR confidence is under the review threshold. */
  receiveUnitLowConfidence?: boolean;
  receiveUnitConfirmed?: boolean;
  onReceiveUnit?: (unit: ReceivePickerUnit) => void;
  onConfirmReceiveUnit?: (confirmed: boolean) => void;
}) {
  const onMatchCheckRef = useRef(onMatchCheck);
  onMatchCheckRef.current = onMatchCheck;
  const searchId = useId();
  const titleId = useId();
  const lineLabel = invoiceItemName?.trim() || '';
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<CatalogPick[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [inlineSuggestions, setInlineSuggestions] = useState<CatalogSuggestion[]>([]);
  const [strongMatch, setStrongMatch] = useState<CatalogSuggestion | null>(null);
  const badge =
    matchSource === 'code'
      ? `Matched by code${matchPrintedValue ? ` · ${matchPrintedValue}` : ''}`
      : matchSource === 'learned_name'
        ? 'Matched by saved name'
        : null;
  const supplierLabel = supplierName?.trim() || 'this supplier';
  const unmatched = !productName && !createNew && !badge;
  const hideCreateNew = shouldHideCreateNewSkuButton(strongMatch, createNew);

  useEffect(() => {
    if (!lineLabel.trim() || productName || (createNew && !watchCatalog)) {
      setInlineSuggestions([]);
      setStrongMatch(null);
      return;
    }
    const controller = new AbortController();
    const seed = catalogSearchSeedFromInvoiceName(lineLabel);
    onMatchCheckRef.current?.('pending');
    const handle = window.setTimeout(() => {
      void fetch(`/api/inventory/catalog-search?q=${encodeURIComponent(seed || lineLabel)}`, {
        cache: 'no-store',
        signal: controller.signal,
      })
        .then(async (response) => {
          const json = (await response.json()) as {
            success?: boolean;
            products?: Array<CatalogPick & { supplier?: string | null }>;
          };
          if (!response.ok || !json.success || !Array.isArray(json.products)) {
            setInlineSuggestions([]);
            setStrongMatch(null);
            onMatchCheckRef.current?.('failed');
            return;
          }
          const catalog = json.products.filter((row) => row.id && row.name);
          const strong = invoiceLineStrongCatalogMatch(lineLabel, catalog, supplierName);
          setInlineSuggestions(rankCatalogCandidatesForInvoiceLine(lineLabel, catalog, 3, supplierName));
          setStrongMatch(strong);
          onMatchCheckRef.current?.(strong ? 'strong' : 'none');
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setInlineSuggestions([]);
            setStrongMatch(null);
            onMatchCheckRef.current?.('failed');
          }
        });
    }, 150);
    return () => {
      window.clearTimeout(handle);
      controller.abort();
    };
  }, [lineLabel, productName, createNew, supplierName, watchCatalog]);

  useEffect(() => {
    if (!pickerOpen) return;
    const seed = catalogSearchSeedFromInvoiceName(lineLabel);
    if (!seed) return;
    setQuery((current) => (current.trim() ? current : seed));
  }, [pickerOpen, lineLabel]);

  useEffect(() => {
    if (!pickerOpen) return;
    const controller = new AbortController();
    const handle = window.setTimeout(() => {
      setSearching(true);
      setSearchError(null);
      void fetch(`/api/inventory/catalog-search?q=${encodeURIComponent(query.trim())}`, {
        cache: 'no-store',
        signal: controller.signal,
      })
        .then(async (response) => {
          const json = (await response.json()) as { success?: boolean; products?: CatalogPick[]; error?: string };
          if (!response.ok || !json.success || !Array.isArray(json.products)) {
            setSearchError(json.error || 'The catalog could not be searched.');
            setResults([]);
            return;
          }
          setResults(json.products.filter((row) => row.id && row.name));
        })
        .catch((error: unknown) => {
          if (error instanceof DOMException && error.name === 'AbortError') return;
          setSearchError('The catalog could not be searched.');
          setResults([]);
        })
        .finally(() => {
          if (!controller.signal.aborted) setSearching(false);
        });
    }, 200);
    return () => {
      window.clearTimeout(handle);
      controller.abort();
    };
  }, [pickerOpen, query, lineLabel]);

  const unitPicker =
    onReceiveUnit && receiveUnit ? (
      <ReceiveUnitPicker
        value={receiveUnit}
        lowConfidence={receiveUnitLowConfidence}
        confirmed={receiveUnitConfirmed}
        onChange={onReceiveUnit}
        onConfirm={onConfirmReceiveUnit}
      />
    ) : null;

  const picker = (
    <div className={presentation === 'sheet' ? '' : 'rounded-2xl border border-slate-700 bg-slate-950/70 p-3'}>
      {unmatched ? (
        <p className="mb-2 text-xs font-semibold text-amber-200">
          Unmatched — pick an existing item or create new
        </p>
      ) : null}
      {unmatched && inlineSuggestions.length > 0 ? (
        <div className="mb-3 rounded-xl border border-slate-700 bg-slate-900/80 p-3">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Possible matches</p>
          <ul className="mt-2 space-y-1">
            {inlineSuggestions.map((row) => (
              <li key={row.id}>
                <button
                  type="button"
                  className="min-h-11 w-full rounded-xl px-3 text-left text-sm font-semibold text-emerald-100 hover:bg-emerald-500/10"
                  onClick={() => onPick({ id: row.id, name: row.name })}
                >
                  Use existing · {row.name}
                  <span className="ml-2 font-mono text-xs tabular-nums text-slate-400">{row.score}%</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {createNew && lineLabel ? (
        <p className="mb-2 rounded-xl border border-sky-500/40 bg-sky-500/10 px-3 py-2 text-xs text-sky-100">
          Will create new catalog item: <span className="font-semibold">{lineLabel}</span>
          {onMatchExisting ? (
            <button
              type="button"
              className="mt-2 block min-h-11 text-left text-xs font-bold text-sky-200 underline"
              onClick={onMatchExisting}
            >
              Match existing item instead
            </button>
          ) : null}
        </p>
      ) : null}
      <label htmlFor={searchId} className="text-sm font-semibold text-slate-100">
        Search the catalog
      </label>
      <input
        id={searchId}
        value={query}
        autoFocus
        onChange={(event) => setQuery(event.target.value)}
        placeholder={lineLabel ? `e.g. ${catalogSearchSeedFromInvoiceName(lineLabel)}` : 'Type a product name'}
        className="mt-2 min-h-11 w-full rounded-xl border border-slate-600 bg-slate-950 px-3 text-sm text-slate-100"
      />
      {searching ? <p className="mt-2 text-xs text-slate-400">Searching…</p> : null}
      {searchError ? <p className="mt-2 text-xs text-rose-200">{searchError}</p> : null}
      {results.length > 0 ? (
        <ul className="mt-2 max-h-48 space-y-1 overflow-y-auto">
          {results.map((product) => (
            <li key={product.id}>
              <button
                type="button"
                className="min-h-11 w-full rounded-xl px-3 text-left text-sm font-semibold text-white hover:bg-slate-800"
                onClick={() => onPick(product)}
              >
                {product.name}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {!createNew && !hideCreateNew ? (
        <button
          type="button"
          className="mt-3 min-h-11 w-full rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 text-left text-sm font-bold text-emerald-100"
          onClick={onCreateNew}
        >
          + Create new item
        </button>
      ) : null}
      {!createNew && hideCreateNew ? (
        <button
          type="button"
          className="mt-3 min-h-11 w-full rounded-xl border border-slate-600 px-3 text-left text-sm font-semibold text-slate-200"
          onClick={onCreateNew}
        >
          Create new item anyway
        </button>
      ) : null}
    </div>
  );

  const rememberBox = (
    <label className="mt-3 flex min-h-11 items-center gap-3 text-sm text-slate-100">
      <input type="checkbox" checked={remember} onChange={(event) => onRemember(event.target.checked)} />
      Remember for {supplierLabel}
    </label>
  );

  if (presentation === 'sheet') {
    return (
      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
        {unitPicker}
        {pill ? (
          <p className="rounded-full border border-slate-600 px-2.5 py-1 text-xs font-semibold text-slate-200">{pill}</p>
        ) : null}
        {unmatched && inlineSuggestions.length > 0 && !pickerOpen ? (
          <div className="mt-1 w-full space-y-1">
            {inlineSuggestions.slice(0, 2).map((row) => (
              <button
                key={row.id}
                type="button"
                className="min-h-11 w-full rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 text-left text-xs font-bold text-emerald-100"
                onClick={() => onPick({ id: row.id, name: row.name })}
              >
                Use existing · {row.name}
              </button>
            ))}
            {hideCreateNew ? (
              <button
                type="button"
                className="min-h-11 text-xs font-semibold text-slate-400 underline"
                onClick={onCreateNew}
              >
                Create new item anyway
              </button>
            ) : null}
          </div>
        ) : null}
        <button type="button" className="min-h-11 text-sm font-semibold text-slate-300 underline" onClick={onChange}>
          {unmatched || createNew ? 'Match product' : 'Change product'}
        </button>
        <ModalShell
          open={pickerOpen}
          onClose={() => onClose?.()}
          labelledBy={titleId}
          zIndexClass="z-[90]"
          width="sm"
          overlayClassName="bg-slate-950/60 p-0 backdrop-blur-[1px] sm:items-end sm:p-0"
          panelClassName="max-h-[min(92dvh,40rem)] max-w-md !rounded-b-none !rounded-t-[28px] border-slate-800 bg-slate-900 shadow-[0_-16px_40px_rgba(0,0,0,0.45)]"
        >
          <div className="min-h-0 overflow-y-auto px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-2">
            <div className="mx-auto mb-2.5 mt-1 h-1.5 w-11 rounded-full bg-slate-700" />
            {checkStep ? (
              <div className="mb-2 flex items-center justify-between gap-2">
                <button
                  type="button"
                  className="min-h-11 px-2 text-sm font-bold text-slate-200 disabled:text-slate-600"
                  onClick={checkStep.onPrev}
                  disabled={checkStep.prevDisabled}
                >
                  Prev
                </button>
                <p className="text-sm font-semibold text-slate-300">{checkStep.label}</p>
                <button
                  type="button"
                  className="min-h-11 px-2 text-sm font-bold text-slate-200 disabled:text-slate-600"
                  onClick={checkStep.onNext}
                  disabled={checkStep.nextDisabled}
                >
                  Next
                </button>
              </div>
            ) : null}
            <h2 id={titleId} className="mb-3 text-center text-base font-extrabold text-slate-50">
              {unmatched ? 'Match to catalog' : 'Change product'}
            </h2>
            {picker}
            {supplierSaved ? rememberBox : null}
          </div>
        </ModalShell>
      </div>
    );
  }

  return (
    <div className="space-y-3 px-4 pb-3 sm:px-5">
      {unitPicker}
      {lineLabel ? (
        <p className="text-sm text-slate-200">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Invoice </span>
          <span className="font-semibold text-white">{lineLabel}</span>
        </p>
      ) : null}
      {productName ? (
        <p className="text-sm text-slate-200">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Catalog </span>
          <span className="font-semibold text-white">{productName}</span>
        </p>
      ) : null}
      {badge ? (
        <div className="flex flex-wrap items-center gap-2">
          <p className="rounded-full border border-emerald-500/40 bg-emerald-500/10 px-3 py-1 text-xs font-semibold text-emerald-200">
            {badge}
          </p>
          <button type="button" className="min-h-11 rounded-xl px-3 text-sm font-bold text-slate-100" onClick={onChange}>
            Change
          </button>
          <button type="button" className="min-h-11 rounded-xl px-3 text-sm font-bold text-amber-200" onClick={onUnlink}>
            Unlink
          </button>
        </div>
      ) : productName && !pickerOpen ? (
        <button type="button" className="min-h-11 rounded-xl px-3 text-sm font-bold text-slate-100" onClick={onChange}>
          Change
        </button>
      ) : null}
      {createNew && !pickerOpen && lineLabel ? (
        <p className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-100">
          Will create new catalog item: <span className="font-semibold">{lineLabel}</span>
          <button
            type="button"
            className="mt-2 block min-h-11 text-left text-xs font-bold text-emerald-200 underline"
            onClick={onMatchExisting}
          >
            Match existing item instead
          </button>
        </p>
      ) : null}
      {unmatched && !pickerOpen ? (
        <button type="button" className="min-h-11 rounded-xl bg-amber-500/15 px-3 text-sm font-bold text-amber-100" onClick={onChange}>
          Match to catalog
        </button>
      ) : null}
      {pickerOpen ? picker : null}
      {showRemember && supplierSaved ? rememberBox : null}
    </div>
  );
}

function ReceiveUnitPicker({
  value,
  lowConfidence,
  confirmed,
  onChange,
  onConfirm,
}: {
  value: string;
  lowConfidence: boolean;
  confirmed: boolean;
  onChange: (unit: ReceivePickerUnit) => void;
  onConfirm?: (confirmed: boolean) => void;
}) {
  const selectId = useId();
  return (
    <div className="mt-2 w-full">
      <label htmlFor={selectId} className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
        Unit received
      </label>
      <select
        id={selectId}
        value={isReceivePickerUnit(value) ? value : 'each'}
        onChange={(event) => {
          const next = event.target.value;
          if (isReceivePickerUnit(next)) onChange(next);
        }}
        className="mt-1 min-h-11 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-sm font-semibold text-slate-100"
      >
        {RECEIVE_PICKER_UNITS.map((unit) => (
          <option key={unit} value={unit}>
            {unit}
          </option>
        ))}
      </select>
      {lowConfidence ? (
        <label className="mt-2 flex min-h-11 items-start gap-2 text-xs font-semibold text-amber-100">
          <input
            type="checkbox"
            className="mt-0.5 h-5 w-5"
            checked={confirmed}
            onChange={(event) => onConfirm?.(event.target.checked)}
          />
          <span>OCR unit is uncertain. Confirm the unit received before this line can post.</span>
        </label>
      ) : null}
    </div>
  );
}