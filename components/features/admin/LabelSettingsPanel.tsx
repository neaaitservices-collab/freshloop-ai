'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ImageIcon, Loader2, Trash2, Upload } from 'lucide-react';
import { useRole } from '@/components/auth/RoleProvider';
import { DeliLabelSurface } from '@/components/features/labels/DeliLabelSurface';
import { Button } from '@/components/ui/Button';
import { canSaveLabelFormat } from '@/lib/domains/auth/roleVisibility';
import { cn } from '@/lib/utils/cn';
import { SAMPLE_DELI_LABEL_RECIPE } from '@/lib/domains/labels/sampleLabelRecipe';
import { canShowDeliUnitPrice } from '@/lib/domains/labels/deliLabelUnitPrice';
import {
  DEFAULT_STORE_LABEL_SETTINGS,
  LABEL_FONT_SCALES,
  LABEL_LOGO_POSITIONS,
  LABEL_SIZE_PRESETS,
  LABEL_TEXT_ALIGNS,
  type StoreLabelSettingsResponse,
} from '@/lib/domains/labels/labelSettingsTypes';

function labelSettingsSnapshot(settings: StoreLabelSettingsResponse): string {
  const { logoSignedUrl: _signed, ...body } = settings;
  return JSON.stringify(body);
}

const TOGGLE_FIELDS: { key: keyof StoreLabelSettingsResponse; label: string }[] = [
  { key: 'showName', label: 'Product name & category' },
  { key: 'showPrice', label: 'Retail price' },
  { key: 'showUnitPrice', label: 'Unit price (per 100 g)' },
  { key: 'showIngredients', label: 'Ingredients list' },
  { key: 'showAllergens', label: 'Allergens' },
  { key: 'showMadeOn', label: 'Packed date & margin line' },
  { key: 'showBestBefore', label: 'Best-before date' },
  { key: 'showBatch', label: 'Batch code' },
  { key: 'showBarcode', label: 'Barcode bars' },
];

export function LabelSettingsPanel({
  layout = 'embedded',
  onDirtyChange,
  onSaved,
}: {
  layout?: 'embedded' | 'modal';
  onDirtyChange?: (dirty: boolean) => void;
  onSaved?: () => void;
}) {
  const { activeUser } = useRole();
  const isAdmin = activeUser?.role === 'ADMIN';
  const canEditLabels = Boolean(activeUser && canSaveLabelFormat(activeUser.role));
  const fileRef = useRef<HTMLInputElement>(null);

  const [draft, setDraft] = useState<StoreLabelSettingsResponse | null>(null);
  const [baseline, setBaseline] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [logoBusy, setLogoBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/settings/labels', { cache: 'no-store' });
      const json = (await res.json()) as {
        success?: boolean;
        settings?: StoreLabelSettingsResponse;
        error?: string;
      };
      if (!res.ok || !json.success || !json.settings) {
        setError(json.error ?? 'Label settings could not be loaded.');
        const fallback = { ...DEFAULT_STORE_LABEL_SETTINGS, logoSignedUrl: null };
        setDraft(fallback);
        setBaseline(labelSettingsSnapshot(fallback));
        return;
      }
      setDraft(json.settings);
      setBaseline(labelSettingsSnapshot(json.settings));
    } catch {
      setError('Label settings could not be loaded.');
      const fallback = { ...DEFAULT_STORE_LABEL_SETTINGS, logoSignedUrl: null };
      setDraft(fallback);
      setBaseline(labelSettingsSnapshot(fallback));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!draft || !baseline) {
      onDirtyChange?.(false);
      return;
    }
    onDirtyChange?.(labelSettingsSnapshot(draft) !== baseline);
  }, [draft, baseline, onDirtyChange]);

  const previewRecipe = SAMPLE_DELI_LABEL_RECIPE;
  const unitPriceAvailable = canShowDeliUnitPrice(previewRecipe);

  const patchDraft = (patch: Partial<StoreLabelSettingsResponse>) => {
    if (!canEditLabels) return;
    setDraft((current) => (current ? { ...current, ...patch } : current));
    setMessage(null);
  };

  const save = async () => {
    if (!draft || !canEditLabels) return;
    setSaving(true);
    setMessage(null);
    setError(null);
    try {
      const { logoSignedUrl: _drop, logoPath: _path, ...body } = draft;
      const res = await fetch('/api/admin/settings/labels', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = (await res.json()) as {
        success?: boolean;
        settings?: StoreLabelSettingsResponse;
        error?: string;
      };
      if (!res.ok || !json.success || !json.settings) {
        setError(json.error ?? 'Label settings could not be saved.');
        return;
      }
      setDraft(json.settings);
      setBaseline(labelSettingsSnapshot(json.settings));
      setMessage('Label format saved.');
      onSaved?.();
    } catch {
      setError('Label settings could not be saved.');
    } finally {
      setSaving(false);
    }
  };

  const uploadLogo = async (file: File) => {
    if (!isAdmin) return;
    setLogoBusy(true);
    setError(null);
    setMessage(null);
    try {
      const form = new FormData();
      form.set('file', file);
      const res = await fetch('/api/admin/settings/label-logo', { method: 'POST', body: form });
      const json = (await res.json()) as {
        success?: boolean;
        settings?: StoreLabelSettingsResponse;
        error?: string;
      };
      if (!res.ok || !json.success || !json.settings) {
        setError(json.error ?? 'Logo could not be uploaded.');
        return;
      }
      setDraft(json.settings);
      setBaseline(labelSettingsSnapshot(json.settings));
      setMessage('Store logo updated.');
    } catch {
      setError('Logo could not be uploaded.');
    } finally {
      setLogoBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const removeLogo = async () => {
    if (!isAdmin) return;
    setLogoBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/settings/label-logo', { method: 'DELETE' });
      const json = (await res.json()) as {
        success?: boolean;
        settings?: StoreLabelSettingsResponse;
        error?: string;
      };
      if (!res.ok || !json.success || !json.settings) {
        setError(json.error ?? 'Logo could not be removed.');
        return;
      }
      setDraft(json.settings);
      setBaseline(labelSettingsSnapshot(json.settings));
      setMessage('Store logo removed.');
    } catch {
      setError('Logo could not be removed.');
    } finally {
      setLogoBusy(false);
    }
  };

  if (loading && !draft) {
    return <p className="text-sm text-zinc-400">Loading label settings…</p>;
  }

  if (!draft) return null;

  const formBody = (
    <>
      {error ? <p className="text-sm font-semibold text-rose-400">{error}</p> : null}
      {message ? <p className="text-sm font-semibold text-emerald-400">{message}</p> : null}

      <div className={layout === 'modal' ? 'grid gap-6 lg:grid-cols-2' : 'mt-6 grid gap-6 lg:grid-cols-2'}>
        <div className="space-y-4">
          <fieldset disabled={!canEditLabels} className="rounded-xl border border-slate-800 bg-slate-950/80 p-4">
            <legend className="px-1 text-xs font-black uppercase tracking-wider text-slate-500">
              Store logo
            </legend>
            {isAdmin ? (
              <div className="mt-2 flex flex-wrap items-center gap-3">
                {draft.logoSignedUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={draft.logoSignedUrl}
                    alt="Store logo preview"
                    className="h-12 max-w-[120px] rounded border border-slate-700 bg-white object-contain p-1"
                  />
                ) : (
                  <div className="flex h-12 w-24 items-center justify-center rounded border border-dashed border-slate-700 text-slate-500">
                    <ImageIcon className="h-5 w-5" />
                  </div>
                )}
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/png,image/jpeg,image/svg+xml,.png,.jpg,.jpeg,.svg"
                  className="sr-only"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void uploadLogo(file);
                  }}
                />
                <Button
                  type="button"
                  variant="secondary"
                  disabled={logoBusy}
                  onClick={() => fileRef.current?.click()}
                >
                  {logoBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                  {draft.logoSignedUrl ? 'Replace logo' : 'Upload logo'}
                </Button>
                {draft.logoSignedUrl ? (
                  <Button type="button" variant="ghost" disabled={logoBusy} onClick={() => void removeLogo()}>
                    <Trash2 className="h-4 w-4" />
                    Remove
                  </Button>
                ) : null}
                <p className="w-full text-[11px] text-slate-500">PNG, JPG, or SVG · max 1 MB · admin only</p>
              </div>
            ) : (
              <p className="mt-2 text-sm text-slate-400">Only an owner can upload or change the store logo.</p>
            )}
          </fieldset>

          <fieldset disabled={!canEditLabels} className="rounded-xl border border-slate-800 bg-slate-950/80 p-4">
            <legend className="px-1 text-xs font-black uppercase tracking-wider text-slate-500">
              Tag size
            </legend>
            <label className="mt-2 block text-xs font-bold text-slate-400">
              Preset
              <select
                className="mt-1 w-full min-h-11 rounded-xl border border-slate-700 bg-slate-950 px-3 text-sm text-slate-100"
                value={draft.sizePreset}
                disabled={!canEditLabels}
                onChange={(e) =>
                  patchDraft({ sizePreset: e.target.value as StoreLabelSettingsResponse['sizePreset'] })
                }
              >
                {LABEL_SIZE_PRESETS.map((preset) => (
                  <option key={preset} value={preset}>
                    {preset === 'legacy'
                      ? 'Standard (legacy)'
                      : preset === 'custom'
                        ? 'Custom (mm)'
                        : `${preset.replace('x', '" × ')}"`}
                  </option>
                ))}
              </select>
            </label>
            {draft.sizePreset === 'custom' ? (
              <div className="mt-3 grid grid-cols-2 gap-3">
                <label className="text-xs font-bold text-slate-400">
                  Width (mm)
                  <input
                    type="number"
                    min={10}
                    max={500}
                    step={0.1}
                    disabled={!canEditLabels}
                    className="mt-1 w-full min-h-11 rounded-xl border border-slate-700 bg-slate-950 px-3 text-sm"
                    value={draft.customWidthMm ?? ''}
                    onChange={(e) =>
                      patchDraft({
                        customWidthMm: e.target.value === '' ? null : Number(e.target.value),
                      })
                    }
                  />
                </label>
                <label className="text-xs font-bold text-slate-400">
                  Height (mm)
                  <input
                    type="number"
                    min={10}
                    max={500}
                    step={0.1}
                    disabled={!canEditLabels}
                    className="mt-1 w-full min-h-11 rounded-xl border border-slate-700 bg-slate-950 px-3 text-sm"
                    value={draft.customHeightMm ?? ''}
                    onChange={(e) =>
                      patchDraft({
                        customHeightMm: e.target.value === '' ? null : Number(e.target.value),
                      })
                    }
                  />
                </label>
              </div>
            ) : null}
          </fieldset>

          <fieldset disabled={!canEditLabels} className="rounded-xl border border-slate-800 bg-slate-950/80 p-4">
            <legend className="px-1 text-xs font-black uppercase tracking-wider text-slate-500">
              Layout
            </legend>
            <div className="mt-2 grid gap-3 sm:grid-cols-3">
              <label className="text-xs font-bold text-slate-400">
                Logo position
                <select
                  className="mt-1 w-full min-h-11 rounded-xl border border-slate-700 bg-slate-950 px-3 text-sm"
                  value={draft.logoPosition}
                  disabled={!canEditLabels}
                  onChange={(e) =>
                    patchDraft({
                      logoPosition: e.target.value as StoreLabelSettingsResponse['logoPosition'],
                    })
                  }
                >
                  {LABEL_LOGO_POSITIONS.map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-xs font-bold text-slate-400">
                Font size
                <select
                  className="mt-1 w-full min-h-11 rounded-xl border border-slate-700 bg-slate-950 px-3 text-sm"
                  value={draft.fontScale}
                  disabled={!canEditLabels}
                  onChange={(e) =>
                    patchDraft({ fontScale: e.target.value as StoreLabelSettingsResponse['fontScale'] })
                  }
                >
                  {LABEL_FONT_SCALES.map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-xs font-bold text-slate-400">
                Text align
                <select
                  className="mt-1 w-full min-h-11 rounded-xl border border-slate-700 bg-slate-950 px-3 text-sm"
                  value={draft.textAlign}
                  disabled={!canEditLabels}
                  onChange={(e) =>
                    patchDraft({ textAlign: e.target.value as StoreLabelSettingsResponse['textAlign'] })
                  }
                >
                  {LABEL_TEXT_ALIGNS.map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </fieldset>

          <fieldset disabled={!canEditLabels} className="rounded-xl border border-slate-800 bg-slate-950/80 p-4">
            <legend className="px-1 text-xs font-black uppercase tracking-wider text-slate-500">
              Fields on tag
            </legend>
            <ul className="mt-2 space-y-2">
              {TOGGLE_FIELDS.map(({ key, label }) => {
                const unitPriceUnavailable = key === 'showUnitPrice' && !unitPriceAvailable;
                const disabled = !canEditLabels || unitPriceUnavailable;
                return (
                  <li key={key}>
                    <label
                      className={cn(
                        'flex min-h-11 items-center gap-3 text-sm',
                        disabled ? 'cursor-not-allowed text-slate-500' : 'cursor-pointer text-slate-200'
                      )}
                    >
                      <input
                        type="checkbox"
                        checked={Boolean(draft[key])}
                        disabled={disabled}
                        onChange={(e) =>
                          patchDraft({ [key]: e.target.checked } as Partial<StoreLabelSettingsResponse>)
                        }
                        className="h-4 w-4 rounded border-slate-600 disabled:opacity-40"
                      />
                      {label}
                    </label>
                    {unitPriceUnavailable ? (
                      <p className="ml-7 text-xs text-slate-500">
                        Add portion weight on the recipe to show price per 100 g.
                      </p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </fieldset>

          {canEditLabels ? (
            <Button type="button" variant="primary" className="w-full sm:w-auto" disabled={saving} onClick={() => void save()}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              Save label format
            </Button>
          ) : null}
        </div>

        <div>
          <p className="text-xs font-black uppercase tracking-wider text-slate-500">Live preview</p>
          <div className="mt-3 overflow-auto rounded-xl border border-slate-800 bg-slate-950 p-4">
            <DeliLabelSurface
              recipe={SAMPLE_DELI_LABEL_RECIPE}
              settings={draft}
              className="mx-auto"
            />
          </div>
        </div>
      </div>
    </>
  );

  if (layout === 'modal') {
    return formBody;
  }

  return (
    <section id="labels" className="mt-10 scroll-mt-24 rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
      <h2 className="text-lg font-black text-white">Labels</h2>
      <p className="mt-1 text-sm text-slate-400">
        Deli tag size, fields, and store logo for production printing. Times are America/Toronto; prices
        in CAD.
      </p>
      {formBody}
    </section>
  );
}