'use client';

import React, { useMemo, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { ModalBody, ModalFooter, ModalHeader, ModalShell } from '@/components/ui/layout';
import { countPickerDepartments } from '@/lib/domains/inventory/countSessions/countDepartmentChoices';
import { torontoToday } from '@/lib/domains/stats/storeTime';
import { useDepartmentOptions } from '@/hooks/use-department-options';

type Props = {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
};

export function RequestFiscalCountModal({ open, onClose, onSaved }: Props) {
  const minDate = useMemo(() => torontoToday(), []);
  const departmentOptions = useDepartmentOptions();
  const pickerDepartments = useMemo(() => countPickerDepartments(departmentOptions), [departmentOptions]);
  const [dueDate, setDueDate] = useState(minDate);
  const [scope, setScope] = useState<'STORE' | 'DEPARTMENTS'>('STORE');
  const [departments, setDepartments] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const toggleDepartment = (code: string) => {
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
      <ModalBody className="space-y-4 px-6 pb-2">
        <label className="block text-xs font-bold uppercase tracking-wide text-slate-400">
          Due date
          <input
            type="date"
            value={dueDate}
            min={minDate}
            onChange={(event) => setDueDate(event.target.value)}
            className="mt-1.5 w-full min-h-11 rounded-xl border border-slate-700 bg-slate-950 px-3 text-sm text-white"
          />
        </label>
        <fieldset className="space-y-2">
          <legend className="text-xs font-bold uppercase tracking-wide text-slate-400">Scope</legend>
          <label className="flex min-h-11 items-center gap-2 text-sm text-white">
            <input
              type="radio"
              name="count-scope"
              checked={scope === 'STORE'}
              onChange={() => setScope('STORE')}
            />
            Whole store
          </label>
          <label className="flex min-h-11 items-center gap-2 text-sm text-white">
            <input
              type="radio"
              name="count-scope"
              checked={scope === 'DEPARTMENTS'}
              onChange={() => setScope('DEPARTMENTS')}
            />
            Selected departments
          </label>
        </fieldset>
        {scope === 'DEPARTMENTS' ? (
          <ul className="max-h-48 space-y-1 overflow-y-auto rounded-xl border border-slate-800 p-2">
            {pickerDepartments.map((row) => (
              <li key={row.code}>
                <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-white">
                  <input
                    type="checkbox"
                    checked={departments.includes(row.code)}
                    onChange={() => toggleDepartment(row.code)}
                  />
                  {row.label}
                </label>
              </li>
            ))}
          </ul>
        ) : null}
        <label className="block text-xs font-bold uppercase tracking-wide text-slate-400">
          Note (optional)
          <textarea
            value={note}
            onChange={(event) => setNote(event.target.value)}
            className="mt-1.5 min-h-[4.5rem] w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
          />
        </label>
        {error ? <p className="text-sm text-rose-300">{error}</p> : null}
      </ModalBody>
      <ModalFooter className="px-6 pb-6">
        <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button
          type="button"
          disabled={busy || (scope === 'DEPARTMENTS' && departments.length === 0)}
          onClick={() => void save()}
        >
          Save request
        </Button>
      </ModalFooter>
    </ModalShell>
  );
}