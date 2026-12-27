'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/Button';
import {
  COUNT_WHOLE_STORE_VALUE,
  countPickerDepartments,
  defaultCountDepartment,
  parseCountDepartmentSelectValue,
} from '@/lib/domains/inventory/countSessions/countDepartmentChoices';
import {
  addCalendarDays,
  calendarMonthContaining,
  torontoToday,
} from '@/lib/domains/stats/storeTime';
import { useDepartmentOptions } from '@/hooks/use-department-options';
import { isRoleName, ROLE_LABELS } from '@/lib/utils/roles';

type StaffPickerUser = {
  id: string;
  name: string;
  role: string;
};

type Props = {
  staff: StaffPickerUser[];
  onCancel: () => void;
  onSaved: () => void;
};

function AssignEmployeesChecklist({
  staff,
  selectedIds,
  onChange,
}: {
  staff: StaffPickerUser[];
  selectedIds: string[];
  onChange: (ids: string[]) => void;
}) {
  const selected = useMemo(() => new Set(selectedIds), [selectedIds]);
  return (
    <fieldset className="mt-3">
      <legend className="text-xs font-bold text-slate-300">
        Assign employees (optional — leave unchecked for manager-only)
      </legend>
      <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto">
        {staff.map((member) => (
          <li key={member.id}>
            <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-white">
              <input
                type="checkbox"
                checked={selected.has(member.id)}
                onChange={(event) => {
                  const next = new Set(selectedIds);
                  if (event.target.checked) next.add(member.id);
                  else next.delete(member.id);
                  onChange([...next]);
                }}
              />
              <span className="truncate">
                {member.name}{' '}
                <span className="text-xs text-slate-500">
                  (
                  {isRoleName(member.role)
                    ? ROLE_LABELS[member.role]
                    : member.role.replace(/_/g, ' ')}
                  )
                </span>
              </span>
            </label>
          </li>
        ))}
      </ul>
    </fieldset>
  );
}

export function RequestDatedCountForm({ staff, onCancel, onSaved }: Props) {
  const minDate = useMemo(() => torontoToday(), []);
  const today = minDate;
  const tomorrow = useMemo(() => addCalendarDays(today, 1), [today]);
  const monthEnd = useMemo(() => calendarMonthContaining(today).to, [today]);
  const departmentOptions = useDepartmentOptions();
  const pickerDepartments = useMemo(
    () => countPickerDepartments(departmentOptions),
    [departmentOptions]
  );
  const [dueDate, setDueDate] = useState(today);
  const [showCalendar, setShowCalendar] = useState(false);
  const [departmentValue, setDepartmentValue] = useState<string>(
    () => defaultCountDepartment(pickerDepartments) ?? COUNT_WHOLE_STORE_VALUE
  );
  useEffect(() => {
    if (departmentValue === COUNT_WHOLE_STORE_VALUE) return;
    if (pickerDepartments.some((row) => row.code === departmentValue)) return;
    const first = defaultCountDepartment(pickerDepartments);
    if (first) setDepartmentValue(first);
  }, [pickerDepartments, departmentValue]);
  const [assignees, setAssignees] = useState<string[]>([]);
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const wholeStore = departmentValue === COUNT_WHOLE_STORE_VALUE;
      const deptCode = parseCountDepartmentSelectValue(departmentValue);
      const payload = wholeStore
        ? {
            dueDate,
            scope: 'STORE' as const,
            note: note.trim() ? note.trim() : null,
            ...(assignees.length > 0 ? { assignedStaffIds: assignees } : {}),
          }
        : {
            dueDate,
            scope: 'DEPARTMENTS' as const,
            departments: [deptCode],
            note: note.trim() ? note.trim() : null,
            ...(assignees.length > 0 ? { assignedStaffIds: assignees } : {}),
          };
      const response = await fetch('/api/count-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(json.error || 'Could not save count request.');
      onSaved();
      onCancel();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not save count request.');
    } finally {
      setBusy(false);
    }
  };

  const pillClass = (active: boolean) =>
    `min-h-11 rounded-xl border px-3 text-sm font-semibold ${
      active
        ? 'border-emerald-500 bg-emerald-950/40 text-emerald-200'
        : 'border-slate-700 bg-slate-900 text-slate-300'
    }`;

  return (
    <div className="mt-4 space-y-4 border-t border-slate-800 pt-4">
      <h2 className="text-sm font-black uppercase tracking-wide text-slate-400">
        Request dated count
      </h2>
      <div>
        <span className="text-xs font-bold uppercase tracking-wide text-slate-500">Due date</span>
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" className={pillClass(dueDate === today)} onClick={() => setDueDate(today)}>
            Today
          </button>
          <button
            type="button"
            className={pillClass(dueDate === tomorrow)}
            onClick={() => setDueDate(tomorrow)}
          >
            Tomorrow
          </button>
          <button
            type="button"
            className={pillClass(dueDate === monthEnd)}
            onClick={() => setDueDate(monthEnd)}
          >
            Month-end
          </button>
          <button
            type="button"
            className={pillClass(showCalendar)}
            onClick={() => setShowCalendar((open) => !open)}
          >
            Calendar
          </button>
        </div>
        {showCalendar ? (
          <input
            type="date"
            value={dueDate}
            min={minDate}
            onChange={(event) => setDueDate(event.target.value)}
            className="mt-2 w-full min-h-11 rounded-xl border border-slate-700 bg-slate-950 px-3 text-sm text-white"
          />
        ) : null}
      </div>
      <label className="block text-xs font-bold uppercase tracking-wide text-slate-500">
        Department
        <select
          value={departmentValue}
          onChange={(event) => setDepartmentValue(event.target.value)}
          className="mt-2 w-full min-h-11 rounded-xl border border-slate-700 bg-slate-900 px-3 text-sm text-white"
        >
          <option value={COUNT_WHOLE_STORE_VALUE}>Whole store</option>
          {pickerDepartments.map((row) => (
            <option key={row.code} value={row.code}>
              {row.label}
            </option>
          ))}
        </select>
      </label>
      <AssignEmployeesChecklist staff={staff} selectedIds={assignees} onChange={setAssignees} />
      {noteOpen ? (
        <label className="block text-xs font-bold uppercase tracking-wide text-slate-500">
          Note
          <textarea
            value={note}
            onChange={(event) => setNote(event.target.value)}
            className="mt-1.5 min-h-[4.5rem] w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
          />
        </label>
      ) : (
        <button
          type="button"
          className="text-xs font-semibold text-emerald-300 hover:underline"
          onClick={() => setNoteOpen(true)}
        >
          Add note
        </button>
      )}
      {error ? <p className="text-sm text-rose-300">{error}</p> : null}
      <div className="flex gap-2">
        <Button type="button" variant="ghost" className="flex-1" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
        <Button type="button" className="flex-1" disabled={busy} onClick={() => void save()}>
          Request count
        </Button>
      </div>
    </div>
  );
}