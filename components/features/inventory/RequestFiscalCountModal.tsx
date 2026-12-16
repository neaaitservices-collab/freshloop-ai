'use client';

import React, { useMemo, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { ModalBody, ModalFooter, ModalHeader, ModalShell } from '@/components/ui/layout';
import { torontoToday } from '@/lib/domains/stats/storeTime';

const DEPARTMENTS = [
  'PRODUCE',
  'DAIRY',
  'BAKERY',
  'PANTRY',
  'DELI_KITCHEN',
  'GROCERY',
  'BEER_ALCOHOL',
] as const;

type DepartmentCode = (typeof DEPARTMENTS)[number];

type Props = {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
};

export function RequestFiscalCountModal({ open, onClose, onSaved }: Props) {
  const minDate = useMemo(() => torontoToday(), []);
  const [dueDate, setDueDate] = useState(minDate);
  const [scope, setScope] = useState<'STORE' | 'DEPARTMENTS'>('STORE');
  const [departments, setDepartments] = useState<DepartmentCode[]>([]);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const toggleDepartment = (code: DepartmentCode) => {
    setDepartments((current) =>
      current.includes(code) ? current.filter((value) => value !== code) : [...current, code]
    );
  };

  const reset = () => {
    setDueDate(minDate);
    setScope('STORE');
    setDepartments([]);
    setNote('');
    setError(null);
  };

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const payload =
        scope === 'STORE'
          ? { dueDate, scope, note: note.trim() ? note.trim() : null }
          : { dueDate, scope, departments, note: note.trim() ? note.trim() : null };
      const response = await fetch('/api/count-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(json.error || 'Could not save count request.');
      reset();
      onSaved();
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not save count request.');
    } finally {
      setBusy(false);
    }
  };

  if (!open) return null;

  return (
    <ModalShell open onClose={onClose} width="md" label="Request fiscal count">
      <ModalHeader className="px-6 py-4">
        <h2 className="text-lg font-black text-white">Request fiscal count</h2>
      </ModalHeader>
      <ModalBody className="space-y-4 px-6 py-4">
        <label className="block text-xs font-bold uppercase tracking-wider text-slate-400">
          Count date (Toronto)
          <input
            type="date"
            min={minDate}
            value={dueDate}
            onChange={(event) => setDueDate(event.target.value)}
            className="mt-2 w-full min-h-11 rounded-xl border border-slate-700 bg-slate-900 px-3 text-sm text-white"
          />
        </label>
        <ScopePicker scope={scope} setScope={setScope} />
        {scope === 'DEPARTMENTS' ? (
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-slate-400">Departments</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {DEPARTMENTS.map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => toggleDepartment(code)}
                  className={`min-h-11 rounded-xl border px-3 text-xs font-bold ${
                    departments.includes(code)
                      ? 'border-emerald-500/50 bg-emerald-950/40 text-emerald-200'
                      : 'border-slate-800 text-slate-400'
                  }`}
                >
                  {code.replace('_', ' ')}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        <label className="block text-xs font-bold uppercase tracking-wider text-slate-400">
          Note (optional)
          <textarea
            maxLength={500}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            rows={3}
            className="mt-2 w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white"
          />
        </label>
        {error ? <p className="text-sm text-rose-300">{error}</p> : null}
      </ModalBody>
      <ModalFooter className="px-6 py-4">
        <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>
          Close
        </Button>
        <Button
          type="button"
          disabled={busy || (scope === 'DEPARTMENTS' && departments.length < 1)}
          onClick={() => void save()}
        >
          Save request
        </Button>
      </ModalFooter>
    </ModalShell>
  );
}

function ScopePicker(props: {
  scope: 'STORE' | 'DEPARTMENTS';
  setScope: (value: 'STORE' | 'DEPARTMENTS') => void;
}) {
  return (
    <div>
      <p className="text-xs font-bold uppercase tracking-wider text-slate-400">Scope</p>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        {(
          [
            ['STORE', 'Whole store'],
            ['DEPARTMENTS', 'Departments'],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            onClick={() => props.setScope(value)}
            className={`min-h-11 rounded-xl border px-3 py-2 text-left text-xs font-bold ${
              props.scope === value
                ? 'border-emerald-500/50 bg-emerald-950/40 text-emerald-200'
                : 'border-slate-800 text-slate-400'
            }`}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}