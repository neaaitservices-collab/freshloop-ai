'use client';

import { useRef, useState } from 'react';
import { Trash2, X } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { ModalBody, ModalFooter, ModalHeader, ModalShell } from '@/components/ui/layout';
import { cn } from '@/lib/utils/cn';
import { formatCad } from '@/lib/utils/money';
import {
  bundleRecipeBodySchema,
  bundleRecipeUpdateBodySchema,
} from '@/lib/security/schemas/bundleRecipe';

export type BundleEditorComponent = {
  productId: string;
  name: string;
  quantity: number;
  unitType: string;
  unitCost: number | null;
};

export type BundleEditorRecord = {
  id: string;
  name: string;
  bundleSku: string;
  bundlePrice: number;
  isActive: boolean;
  componentCount: number;
  linkedSquareMatchCount: number;
  costTotal: number | null;
  costIncomplete: boolean;
  components: BundleEditorComponent[];
};

type SearchHit = {
  id: string;
  name: string;
  unitType: string;
  unitCost: number | null;
};

type SheetState = {
  id: string | null;
  name: string;
  bundleSku: string;
  bundlePrice: string;
  isActive: boolean;
  components: BundleEditorComponent[];
};

export interface BundleRecipeEditorModalProps {
  open: boolean;
  start: 'list' | 'create';
  bundles: BundleEditorRecord[];
  loading: boolean;
  onClose: () => void;
  onReload: () => Promise<void>;
  onSaved: (bundle: BundleEditorRecord, created: boolean) => Promise<void>;
  /** Open directly on this FreshLoop bundle's edit sheet. Absent keeps the list/create start. */
  editBundleId?: string | null;
}

const UNIT_LABELS: Record<string, string> = {
  UNIT: 'each',
  LBS: 'lbs',
  KG: 'kg',
  LITER: 'L',
  ML: 'ml',
  BUNCH: 'bunch',
  LOAF: 'loaf',
  TUB: 'tub',
  CASE: 'case',
};

function unitLabel(unitType: string): string {
  return UNIT_LABELS[unitType] ?? unitType.toLowerCase();
}

function emptySheet(): SheetState {
  return {
    id: null,
    name: '',
    bundleSku: '',
    bundlePrice: '',
    isActive: true,
    components: [],
  };
}

function sheetFromBundle(bundle: BundleEditorRecord): SheetState {
  return {
    id: bundle.id,
    name: bundle.name,
    bundleSku: bundle.bundleSku,
    bundlePrice: String(bundle.bundlePrice),
    isActive: bundle.isActive,
    components: bundle.components.map((component) => ({ ...component })),
  };
}

function previewCost(components: BundleEditorComponent[]): {
  total: number | null;
  incomplete: boolean;
} {
  let total = 0;
  for (const component of components) {
    if (component.unitCost == null) return { total: null, incomplete: true };
    total += component.unitCost * component.quantity;
  }
  return { total: Number(total.toFixed(4)), incomplete: false };
}

function clientValidationMessage(sheet: SheetState): string | null {
  const payload = {
    name: sheet.name,
    bundleSku: sheet.bundleSku,
    bundlePrice: sheet.bundlePrice,
    isActive: sheet.isActive,
    components: sheet.components.map((component) => ({
      productId: component.productId,
      quantity: component.quantity,
    })),
  };
  const parsed = sheet.id
    ? bundleRecipeUpdateBodySchema.safeParse(payload)
    : bundleRecipeBodySchema.safeParse(payload);
  if (parsed.success) return null;
  return parsed.error.issues[0]?.message ?? 'Check the bundle fields and try again.';
}

export async function loadBundleEditorRecords(): Promise<BundleEditorRecord[]> {
  const res = await fetch('/api/admin/bundles', { cache: 'no-store' });
  const json = (await res.json()) as { bundles?: BundleEditorRecord[]; error?: string };
  if (!res.ok) throw new Error(json.error ?? 'Could not load FreshLoop bundles.');
  return json.bundles ?? [];
}

export function BundleRecipeEditorModal({
  open,
  start,
  bundles,
  loading,
  onClose,
  onReload,
  onSaved,
  editBundleId = null,
}: BundleRecipeEditorModalProps) {
  const [view, setView] = useState<'list' | 'sheet'>(start === 'create' ? 'sheet' : 'list');
  const [sheet, setSheet] = useState<SheetState>(emptySheet);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [seenOpen, setSeenOpen] = useState(false);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  if (open && !seenOpen) {
    setSeenOpen(true);
    const editing = editBundleId
      ? bundles.find((bundle) => bundle.id === editBundleId)
      : undefined;
    if (editing) {
      setView('sheet');
      setSheet(sheetFromBundle(editing));
    } else {
      setView(start === 'create' || Boolean(editBundleId) ? 'sheet' : 'list');
      setSheet(emptySheet());
    }
    setQuery('');
    setHits([]);
    setError(null);
  }
  if (open && editBundleId && sheet.id !== editBundleId) {
    const editing = bundles.find((bundle) => bundle.id === editBundleId);
    if (editing) {
      setView('sheet');
      setSheet(sheetFromBundle(editing));
    }
  }
  if (!open && seenOpen) {
    setSeenOpen(false);
  }

  const cost = previewCost(sheet.components);
  const priceNumber = Number(sheet.bundlePrice);
  const marginPct =
    !cost.incomplete && cost.total != null && Number.isFinite(priceNumber) && priceNumber > 0
      ? ((priceNumber - cost.total) / priceNumber) * 100
      : null;
  const deactivateWarning =
    sheet.id &&
    !sheet.isActive &&
    (bundles.find((bundle) => bundle.id === sheet.id)?.linkedSquareMatchCount ?? 0) > 0
      ? `${bundles.find((bundle) => bundle.id === sheet.id)?.linkedSquareMatchCount ?? 0} Square item(s) are linked. Their sales won't post until you relink them or reactivate this bundle.`
      : null;

  async function searchProducts(nextQuery: string) {
    setQuery(nextQuery);
    if (!nextQuery.trim()) {
      setHits([]);
      return;
    }
    const res = await fetch(
      `/api/admin/bundles/component-search?q=${encodeURIComponent(nextQuery.trim())}`,
      { cache: 'no-store' }
    );
    const json = (await res.json()) as { products?: SearchHit[]; error?: string };
    if (!res.ok) {
      setError(json.error ?? 'Could not search products.');
      return;
    }
    setHits(json.products ?? []);
  }

  function addComponent(hit: SearchHit) {
    setSheet((prev) => {
      if (prev.components.some((component) => component.productId === hit.id)) return prev;
      return {
        ...prev,
        components: [
          ...prev.components,
          {
            productId: hit.id,
            name: hit.name,
            quantity: 1,
            unitType: hit.unitType,
            unitCost: hit.unitCost,
          },
        ],
      };
    });
    setQuery('');
    setHits([]);
  }

  async function saveBundle() {
    const message = clientValidationMessage(sheet);
    if (message) {
      setError(message);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const payload = {
        name: sheet.name.trim(),
        bundleSku: sheet.bundleSku.trim(),
        bundlePrice: Number(sheet.bundlePrice),
        isActive: sheet.isActive,
        components: sheet.components.map((component) => ({
          productId: component.productId,
          quantity: component.quantity,
        })),
      };
      const res = await fetch(sheet.id ? `/api/admin/bundles/${sheet.id}` : '/api/admin/bundles', {
        method: sheet.id ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as { bundle?: BundleEditorRecord; error?: string };
      if (!res.ok || !json.bundle) throw new Error(json.error ?? 'Could not save FreshLoop bundle.');
      await onSaved(json.bundle, sheet.id == null);
      await onReload();
      if (start === 'create' && sheet.id == null) onClose();
      else setView('list');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save FreshLoop bundle.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      width="md"
      zIndexClass="z-[60]"
      panelClassName="flex max-h-[92vh] flex-col border-slate-800 bg-slate-950"
      labelledBy="bundle-recipe-editor-title"
    >
      <ModalHeader className="shrink-0 border-slate-800 px-4 py-3 sm:px-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-widest text-emerald-400">
              Square bundle · Admin
            </p>
            <h2 id="bundle-recipe-editor-title" className="text-lg font-black text-white">
              {view === 'sheet' ? (sheet.id ? 'Edit bundle' : 'New bundle') : 'Bundles'}
            </h2>
            <p className="mt-1 text-sm text-slate-400">
              {view === 'sheet'
                ? 'Parts deducted from stock when the linked Square item sells.'
                : 'FreshLoop bundles linked to Square items. Inactive bundles stay listed here.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-11 min-w-11 rounded-xl border border-slate-800 bg-slate-900 p-2 text-slate-400 hover:text-white"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </ModalHeader>
      <ModalBody className="min-h-0 flex-1 overflow-y-auto px-4 pb-5 pt-2 sm:px-5">
        {error ? (
          <p className="mb-4 rounded-xl border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-sm text-rose-200">
            {error}
          </p>
        ) : null}
        {view === 'list' ? (
          <div className="space-y-3">
            <Button
              type="button"
              variant="success"
              onClick={() => {
                setSheet(emptySheet());
                setView('sheet');
                setError(null);
              }}
            >
              + New bundle
            </Button>
            {loading ? <p className="text-sm text-slate-400">Loading…</p> : null}
            <ul className="space-y-2">
              {bundles.map((bundle) => (
                <li
                  key={bundle.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/50 p-3"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-white">{bundle.name}</p>
                    <p className="font-mono text-xs text-slate-500">
                      {bundle.bundleSku} · {formatCad(bundle.bundlePrice)} · {bundle.componentCount}{' '}
                      parts
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant={bundle.isActive ? 'success' : 'neutral'}>
                      {bundle.isActive ? 'Active' : 'Inactive'}
                    </Badge>
                    <button
                      type="button"
                      className="min-h-11 rounded-lg px-2 text-xs font-bold text-emerald-300 hover:bg-slate-800"
                      onClick={() => {
                        setSheet(sheetFromBundle(bundle));
                        setView('sheet');
                        setError(null);
                      }}
                    >
                      Edit
                    </button>
                  </div>
                </li>
              ))}
            </ul>
            {!loading && bundles.length === 0 ? (
              <p className="text-sm text-slate-500">No FreshLoop bundles yet.</p>
            ) : null}
          </div>
        ) : (
          <div className="space-y-4">
            <label className="block">
              <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Name</span>
              <Input
                className="mt-1"
                aria-label="Name"
                value={sheet.name}
                onChange={(e) => setSheet((prev) => ({ ...prev, name: e.target.value }))}
              />
            </label>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block">
                <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                  Square SKU (optional)
                </span>
                <Input
                  className="mt-1"
                  aria-label="Square SKU (optional)"
                  value={sheet.bundleSku}
                  onChange={(e) => setSheet((prev) => ({ ...prev, bundleSku: e.target.value }))}
                />
              </label>
              <label className="block">
                <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                  Selling price ($)
                </span>
                <Input
                  className="mt-1"
                  aria-label="Selling price ($)"
                  inputMode="decimal"
                  value={sheet.bundlePrice}
                  onChange={(e) => setSheet((prev) => ({ ...prev, bundlePrice: e.target.value }))}
                />
              </label>
            </div>
            <p className="text-xs text-slate-500">
              Same SKU as the Square item suggests this bundle when matching.
            </p>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Components</p>
              <Input
                className="mt-1"
                type="search"
                aria-label="Search product to add"
                placeholder="Search product to add…"
                value={query}
                onChange={(e) => {
                  const nextQuery = e.target.value;
                  setQuery(nextQuery);
                  if (searchTimer.current) clearTimeout(searchTimer.current);
                  searchTimer.current = setTimeout(() => {
                    void searchProducts(nextQuery);
                  }, 250);
                }}
              />
              {hits.length > 0 ? (
                <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto">
                  {hits.map((hit) => (
                    <li key={hit.id}>
                      <button
                        type="button"
                        className="min-h-11 w-full rounded-lg px-2 text-left text-sm text-emerald-300 hover:bg-slate-800"
                        onClick={() => addComponent(hit)}
                      >
                        {hit.name}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
              <ul className="mt-3 space-y-2">
                {sheet.components.map((component) => (
                  <li
                    key={component.productId}
                    className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-800 bg-slate-900/50 p-3"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-white">{component.name}</p>
                      <p className="text-xs text-slate-500">
                        {component.unitCost == null
                          ? 'cost unknown'
                          : `${formatCad(component.unitCost)} / ${unitLabel(component.unitType)}`}
                      </p>
                    </div>
                    <input
                      type="number"
                      min="0.0001"
                      step="any"
                      aria-label={`Quantity for ${component.name}`}
                      className="min-h-11 w-16 rounded-lg border border-slate-700 bg-slate-950 px-2 text-center text-sm text-white"
                      value={component.quantity}
                      onChange={(e) => {
                        const quantity = Number(e.target.value);
                        setSheet((prev) => ({
                          ...prev,
                          components: prev.components.map((row) =>
                            row.productId === component.productId ? { ...row, quantity } : row
                          ),
                        }));
                      }}
                    />
                    <span className="text-xs text-slate-400">{unitLabel(component.unitType)}</span>
                    <button
                      type="button"
                      className="min-h-11 min-w-11 rounded-lg p-2 text-slate-400 hover:bg-slate-800 hover:text-white"
                      aria-label={`Remove ${component.name}`}
                      onClick={() =>
                        setSheet((prev) => ({
                          ...prev,
                          components: prev.components.filter(
                            (row) => row.productId !== component.productId
                          ),
                        }))
                      }
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/60 px-3 py-2">
              <p className="text-sm font-bold tabular-nums text-white">
                {cost.incomplete || cost.total == null
                  ? 'Cost incomplete'
                  : marginPct == null
                    ? `Cost ${formatCad(cost.total)}`
                    : `Cost ${formatCad(cost.total)} · Margin ${marginPct.toFixed(1)}%`}
              </p>
            </div>
            <p className="text-xs text-slate-500">Changes apply to future sales only.</p>
            <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/50 px-3 py-2">
              <div>
                <p className="text-sm font-semibold text-white">Active</p>
                <p className="text-xs text-slate-500">
                  Inactive bundles are hidden from the Square bundle picker.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={sheet.isActive}
                aria-label="Active"
                className={cn(
                  'relative h-7 w-12 rounded-full transition',
                  sheet.isActive ? 'bg-emerald-500' : 'bg-slate-700'
                )}
                onClick={() => setSheet((prev) => ({ ...prev, isActive: !prev.isActive }))}
              >
                <span
                  className={cn(
                    'absolute top-0.5 h-6 w-6 rounded-full bg-white transition',
                    sheet.isActive ? 'left-5' : 'left-0.5'
                  )}
                />
              </button>
            </div>
            {deactivateWarning ? (
              <p
                role="alert"
                className="rounded-xl border border-amber-500/40 bg-amber-950/40 px-3 py-2 text-sm text-amber-100"
              >
                {deactivateWarning}
              </p>
            ) : null}
          </div>
        )}
      </ModalBody>
      {view === 'sheet' ? (
        <ModalFooter className="flex gap-2">
          <Button
            type="button"
            variant="secondary"
            className="flex-1"
            onClick={() => {
              if (start === 'create' && !sheet.id) onClose();
              else setView('list');
            }}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="success"
            className="flex-1 bg-emerald-500 text-slate-950 hover:bg-emerald-400"
            disabled={saving}
            onClick={() => void saveBundle()}
          >
            {saving ? 'Saving…' : 'Save bundle'}
          </Button>
        </ModalFooter>
      ) : null}
    </ModalShell>
  );
}
