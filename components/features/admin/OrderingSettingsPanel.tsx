'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useRole } from '@/components/auth/RoleProvider';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { cn } from '@/lib/utils/cn';
import type { EffectiveOrderingSettings } from '@/lib/domains/inventory/orderSuggestion';
import type { OrderingSettingsPermissions } from '@/lib/domains/orders/orderingSettings';

type SettingsResponse = {
  success?: boolean;
  codeDefaults?: EffectiveOrderingSettings;
  globalDefaults?: EffectiveOrderingSettings;
  effective?: EffectiveOrderingSettings & {
    scopeKey?: string;
    storeId?: string | null;
    hasStoreOverride?: boolean;
  };
  stores?: Array<{ id: string; name: string }>;
  permissions?: OrderingSettingsPermissions;
  error?: string;
};

type DraftFields = {
  lookbackDays: string;
  slowLookbackDays: string;
  slowThreshold: string;
  deliveryDays: string;
  nextOrderDays: string;
  safetyDays: string;
  capPerishables: boolean;
};

function fieldsFromEffective(settings: EffectiveOrderingSettings): DraftFields {
  return {
    lookbackDays: String(settings.lookbackDays),
    slowLookbackDays: String(settings.slowLookbackDays),
    slowThreshold: String(settings.slowThreshold),
    deliveryDays: String(settings.deliveryDays),
    nextOrderDays: String(settings.nextOrderDays),
    safetyDays: String(settings.safetyDays),
    capPerishables: settings.capPerishables,
  };
}

export function OrderingSettingsPanel({
  layout = 'embedded',
  onSaved,
}: {
  layout?: 'embedded' | 'compact';
  onSaved?: () => void;
}) {
  const { activeUser } = useRole();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [permissions, setPermissions] = useState<OrderingSettingsPermissions | null>(null);
  const [stores, setStores] = useState<Array<{ id: string; name: string }>>([]);
  const [scope, setScope] = useState<'defaults' | 'store'>('store');
  const [targetStoreId, setTargetStoreId] = useState('');
  const [draft, setDraft] = useState<DraftFields | null>(null);
  const [codeDefaults, setCodeDefaults] = useState<DraftFields | null>(null);
  const [globalDefaults, setGlobalDefaults] = useState<DraftFields | null>(null);

  const applyResponse = useCallback((json: SettingsResponse, nextScope: 'defaults' | 'store') => {
    if (!json.success || !json.effective) return false;
    setPermissions(json.permissions ?? null);
    setStores(json.stores ?? []);
    if (json.codeDefaults) setCodeDefaults(fieldsFromEffective(json.codeDefaults));
    if (json.globalDefaults) setGlobalDefaults(fieldsFromEffective(json.globalDefaults));
    setDraft(fieldsFromEffective(json.effective));
    if (nextScope === 'store') {
      if (json.effective.storeId) setTargetStoreId(json.effective.storeId);
      else if (json.stores?.length === 1) setTargetStoreId(json.stores[0]!.id);
    }
    return true;
  }, []);

  const load = useCallback(
    async (nextScope: 'defaults' | 'store', storeId: string) => {
      setLoading(true);
      setError(null);
      setMessage(null);
      try {
        const params =
          nextScope === 'defaults'
            ? '?view=defaults'
            : storeId
              ? `?storeId=${encodeURIComponent(storeId)}`
              : '';
        const res = await fetch(`/api/orders/settings${params}`, { cache: 'no-store' });
        const json = (await res.json()) as SettingsResponse;
        if (!res.ok || !applyResponse(json, nextScope)) {
          setError(json.error ?? 'Ordering settings could not be loaded.');
          return;
        }
      } catch {
        setError('Ordering settings could not be loaded.');
      } finally {
        setLoading(false);
      }
    },
    [applyResponse]
  );

  useEffect(() => {
    if (scope === 'defaults') {
      void load('defaults', '');
      return;
    }
    void load('store', targetStoreId);
  }, [load, scope, targetStoreId]);

  const canEditDefaults = permissions?.canEditDefaults === true;
  const canEditStore = permissions?.canEditStore === true;
  const showDefaultsScope =
    activeUser?.role === 'ADMIN' ||
    activeUser?.role === 'INVENTORY_MANAGER' ||
    activeUser?.role === 'STORE_MANAGER';

  const save = async () => {
    if (!draft) return;
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const body = {
        scope,
        ...(scope === 'store' ? { targetStoreId } : {}),
        lookbackDays: Number(draft.lookbackDays),
        slowLookbackDays: Number(draft.slowLookbackDays),
        slowThreshold: Number(draft.slowThreshold),
        deliveryDays: Number(draft.deliveryDays),
        nextOrderDays: Number(draft.nextOrderDays),
        safetyDays: Number(draft.safetyDays),
        capPerishables: draft.capPerishables,
      };
      const res = await fetch('/api/orders/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = (await res.json()) as SettingsResponse;
      if (!res.ok || !json.success) {
        setError(json.error ?? 'Ordering settings could not be saved.');
        return;
      }
      if (json.effective) setDraft(fieldsFromEffective(json.effective));
      setMessage('Saved.');
      onSaved?.();
    } catch {
      setError('Ordering settings could not be saved.');
    } finally {
      setSaving(false);
    }
  };

  const resetStore = async () => {
    if (!targetStoreId) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch('/api/orders/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope: 'store', targetStoreId, reset: true }),
      });
      const json = (await res.json()) as SettingsResponse;
      if (!res.ok || !json.success) {
        setError(json.error ?? 'Could not reset store ordering settings.');
        return;
      }
      if (json.effective) setDraft(fieldsFromEffective(json.effective));
      setMessage('Reset to defaults.');
      onSaved?.();
    } catch {
      setError('Could not reset store ordering settings.');
    } finally {
      setSaving(false);
    }
  };

  if (loading || !draft) {
    return (
      <p className={cn('text-sm text-slate-400', layout === 'compact' && 'px-1 py-2')}>
        <Loader2 className="mr-2 inline h-4 w-4 animate-spin" aria-hidden />
        Loading ordering settings…
      </p>
    );
  }

  const inheritedDefaults = scope === 'store' ? globalDefaults : codeDefaults;
  const placeholder = (field: keyof DraftFields) =>
    inheritedDefaults?.[field] != null ? String(inheritedDefaults[field]) : '';

  const editable = scope === 'defaults' ? canEditDefaults : canEditStore;

  return (
    <div className={cn('space-y-4', layout === 'compact' && 'px-1')}>
      {error ? (
        <p role="alert" className="text-sm text-rose-300">
          {error}
        </p>
      ) : null}
      {message ? <p className="text-sm text-emerald-300">{message}</p> : null}
      {showDefaultsScope ? (
        <ScopePicker
          scope={scope}
          onScope={setScope}
          stores={stores}
          targetStoreId={targetStoreId}
          onStore={setTargetStoreId}
          canPickStore={stores.length > 1}
        />
      ) : stores.length > 1 ? (
        <label className="block text-xs font-bold text-slate-400">
          Store
          <select
            className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
            value={targetStoreId}
            onChange={(event) => setTargetStoreId(event.target.value)}
          >
            {stores.map((store) => (
              <option key={store.id} value={store.id}>
                {store.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {scope === 'defaults' && !canEditDefaults ? (
        <p className="text-[11px] leading-relaxed text-slate-500">
          Defaults apply to all stores unless a store override is set. This view is read-only for your
          role.
        </p>
      ) : null}
      <div className="rounded-2xl border border-slate-800/80 bg-slate-900/40 p-4">
        <OrderingFields
          draft={draft}
          onChange={setDraft}
          placeholder={placeholder}
          disabled={!editable}
        />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="primary" className="text-xs" disabled={!editable || saving} onClick={save}>
          {saving ? 'Saving…' : 'Save'}
        </Button>
        {scope === 'store' && permissions?.canResetStore ? (
          <Button type="button" variant="secondary" className="text-xs" disabled={saving} onClick={resetStore}>
            Reset to defaults
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function ScopePicker({
  scope,
  onScope,
  stores,
  targetStoreId,
  onStore,
  canPickStore,
}: {
  scope: 'defaults' | 'store';
  onScope: (next: 'defaults' | 'store') => void;
  stores: Array<{ id: string; name: string }>;
  targetStoreId: string;
  onStore: (id: string) => void;
  canPickStore: boolean;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      <button
        type="button"
        className={cn(
          'min-h-11 rounded-xl border px-3 text-xs font-bold',
          scope === 'defaults'
            ? 'border-emerald-500/60 bg-emerald-950/40 text-emerald-100'
            : 'border-slate-700 text-slate-300'
        )}
        onClick={() => onScope('defaults')}
      >
        Defaults · all stores
      </button>
      <button
        type="button"
        className={cn(
          'min-h-11 rounded-xl border px-3 text-xs font-bold',
          scope === 'store'
            ? 'border-emerald-500/60 bg-emerald-950/40 text-emerald-100'
            : 'border-slate-700 text-slate-300'
        )}
        onClick={() => onScope('store')}
      >
        Per-store override
      </button>
      {scope === 'store' && canPickStore ? (
        <select
          className="min-h-11 rounded-xl border border-slate-700 bg-slate-950 px-3 text-xs text-slate-100"
          value={targetStoreId}
          onChange={(event) => onStore(event.target.value)}
        >
          {stores.map((store) => (
            <option key={store.id} value={store.id}>
              {store.name}
            </option>
          ))}
        </select>
      ) : null}
    </div>
  );
}

function OrderingFields({
  draft,
  onChange,
  placeholder,
  disabled,
}: {
  draft: DraftFields;
  onChange: (next: DraftFields) => void;
  placeholder: (field: keyof DraftFields) => string;
  disabled: boolean;
}) {
  const field = (key: keyof DraftFields, label: string) => (
    <label key={key} className="block text-xs font-bold text-slate-400">
      {label}
      <Input
        className="mt-1 font-mono tabular-nums"
        value={draft[key] as string}
        disabled={disabled}
        placeholder={placeholder(key)}
        onChange={(event) => onChange({ ...draft, [key]: event.target.value })}
      />
    </label>
  );
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {field('lookbackDays', 'Primary lookback (days)')}
      {field('slowLookbackDays', 'Slow lookback (days)')}
      {field('slowThreshold', 'Slow threshold (units/day)')}
      {field('deliveryDays', 'Delivery lead (days)')}
      {field('nextOrderDays', 'Next order interval (days)')}
      {field('safetyDays', 'Safety stock (days)')}
      <label className="flex min-h-11 items-center gap-2 text-sm font-semibold text-slate-200 sm:col-span-2">
        <input
          type="checkbox"
          className="h-4 w-4 rounded border-slate-600"
          checked={draft.capPerishables}
          disabled={disabled}
          onChange={(event) => onChange({ ...draft, capPerishables: event.target.checked })}
        />
        Cap perishable order qty by shelf life
      </label>
    </div>
  );
}