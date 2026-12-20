'use client';

import React, { useMemo, useState } from 'react';
import { ChevronDown, Pencil } from 'lucide-react';
import type { DepartmentRefRecord } from '@/lib/domains/catalog/departmentRef';
import type { RotationMode } from '@/lib/domains/inventory/rotationMode';
import { ModalBody, ModalFooter, ModalHeader, ModalShell, ScrollTable } from '@/components/ui/layout';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils/cn';
import { isBuiltInDepartmentCode } from '@/lib/domains/catalog/departmentDeleteRules';
import { partitionDepartmentsByActive } from '@/lib/domains/ui/collapsibleGroups';
import { DepartmentAddModal } from '@/components/features/admin/DepartmentAddModal';
import { invalidateDepartmentOptions } from '@/hooks/use-department-options';

const FIELD =
  'mt-1.5 w-full min-h-11 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-slate-100 outline-none focus:border-emerald-500/50';

type Editor = {
  id: string;
  code: string;
  name: string;
  defaultRotationMode: RotationMode | null;
  defaultShelfLifeDays: number | null;
  defaultPullDays: number | null;
  customShelf: string;
  customPull: string;
};

function ActivePill({ active }: { active: boolean }) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide',
        active
          ? 'bg-emerald-950/80 text-emerald-300'
          : 'border border-dashed border-slate-600 bg-slate-950/40 text-slate-400'
      )}
    >
      {active ? 'Active' : 'Inactive'}
    </span>
  );
}

export function DepartmentAdminTable({
  initialDepartments,
  canEdit,
}: {
  initialDepartments: DepartmentRefRecord[];
  canEdit: boolean;
}) {
  const [departments, setDepartments] = useState(initialDepartments);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activeOpen, setActiveOpen] = useState(true);
  const [inactiveOpen, setInactiveOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const { active, inactive } = useMemo(() => partitionDepartmentsByActive(departments), [departments]);

  const saveEditor = async () => {
    if (!editor) return;
    setSaving(true);
    setError(null);
    try {
      const response = await fetch('/api/admin/departments', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: editor.id,
          name: editor.name,
          defaultRotationMode: editor.defaultRotationMode,
          defaultShelfLifeDays: editor.customShelf.trim()
            ? Math.round(Number(editor.customShelf))
            : editor.defaultShelfLifeDays,
          defaultPullDays: editor.customPull.trim()
            ? Math.round(Number(editor.customPull))
            : editor.defaultPullDays,
        }),
      });
      const json = (await response.json()) as {
        success?: boolean;
        error?: string;
        department?: DepartmentRefRecord;
      };
      if (!response.ok || !json.success || !json.department) {
        throw new Error(json.error || 'Department could not be saved.');
      }
      const saved = json.department;
      setDepartments((current) => {
        const next = current.filter((row) => row.id !== saved.id);
        next.push(saved);
        return next.sort((a, b) => a.sortOrder - b.sortOrder || a.code.localeCompare(b.code));
      });
      setEditor(null);
      invalidateDepartmentOptions();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Department could not be saved.');
    } finally {
      setSaving(false);
    }
  };

  const setActive = async (row: DepartmentRefRecord, nextActive: boolean) => {
    setBusyId(row.id);
    setError(null);
    try {
      const response = await fetch('/api/admin/departments', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: row.id, active: nextActive }),
      });
      const json = (await response.json()) as {
        success?: boolean;
        error?: string;
        department?: DepartmentRefRecord;
      };
      if (!response.ok || !json.success || !json.department) {
        throw new Error(json.error || 'Department could not be saved.');
      }
      const saved = json.department;
      setDepartments((current) => current.map((item) => (item.id === saved.id ? saved : item)));
      invalidateDepartmentOptions();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Department could not be saved.');
    } finally {
      setBusyId(null);
    }
  };

  const openRename = (row: DepartmentRefRecord) => {
    setError(null);
    setEditor({
      id: row.id,
      code: row.code,
      name: row.name,
      defaultRotationMode: row.defaultRotationMode,
      defaultShelfLifeDays: row.defaultShelfLifeDays,
      defaultPullDays: row.defaultPullDays,
      customShelf: '',
      customPull: '',
    });
  };

  const deleteDepartment = async (row: DepartmentRefRecord) => {
    setBusyId(row.id);
    setError(null);
    try {
      const response = await fetch('/api/admin/departments', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: row.id }),
      });
      const json = (await response.json()) as { success?: boolean; error?: string };
      if (!response.ok || !json.success) {
        throw new Error(json.error || 'Department could not be deleted.');
      }
      setDepartments((current) => current.filter((item) => item.id !== row.id));
      setConfirmDeleteId(null);
      invalidateDepartmentOptions();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Department could not be deleted.');
    } finally {
      setBusyId(null);
    }
  };

  const renderActions = (row: DepartmentRefRecord, layout: 'card' | 'table') => {
    if (!canEdit) return null;
    const confirming = confirmDeleteId === row.id;
    const custom = !isBuiltInDepartmentCode(row.code);
    return (
      <div
        className={cn(
          'flex flex-wrap items-center gap-2',
          layout === 'card' ? 'mt-3' : 'justify-end'
        )}
      >
        {confirming ? (
          <div className={cn('flex flex-wrap items-center gap-2', layout === 'card' && 'w-full')}>
            <span className="text-sm text-slate-300">
              Delete <span className="font-semibold text-white">{row.name}</span>?
            </span>
            <button
              type="button"
              disabled={busyId === row.id}
              onClick={() => void deleteDepartment(row)}
              className="inline-flex min-h-11 items-center justify-center rounded-lg px-2 text-rose-300 hover:bg-slate-800 hover:text-rose-200 disabled:opacity-50"
            >
              Delete
            </button>
            <button
              type="button"
              onClick={() => setConfirmDeleteId(null)}
              className="inline-flex min-h-11 items-center justify-center rounded-lg px-2 text-slate-300 hover:bg-slate-800 hover:text-white"
            >
              Cancel
            </button>
          </div>
        ) : (
          <>
            <button
              type="button"
              onClick={() => openRename(row)}
              className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-2 text-slate-400 hover:bg-slate-800 hover:text-emerald-300"
              aria-label={`Rename ${row.name}`}
            >
              <Pencil className="h-4 w-4" />
              Rename
            </button>
            <button
              type="button"
              disabled={busyId === row.id}
              onClick={() => void setActive(row, !row.active)}
              className="inline-flex min-h-11 items-center justify-center rounded-lg px-2 text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-50"
            >
              {row.active ? 'Deactivate' : 'Reactivate'}
            </button>
            {custom ? (
              <button
                type="button"
                disabled={busyId === row.id}
                onClick={() => {
                  setConfirmDeleteId(row.id);
                  setError(null);
                }}
                className="inline-flex min-h-11 items-center justify-center rounded-lg px-2 text-rose-300 hover:bg-slate-800 hover:text-rose-200 disabled:opacity-50"
              >
                Delete
              </button>
            ) : null}
          </>
        )}
      </div>
    );
  };

  const renderCard = (row: DepartmentRefRecord) => (
    <li key={row.id} className="rounded-2xl border border-slate-800/90 bg-slate-950/50 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="break-words text-base font-bold text-white">{row.name}</p>
          <p className="mt-1 font-mono text-xs text-slate-400">{row.code}</p>
        </div>
        <ActivePill active={row.active} />
      </div>
      {renderActions(row, 'card')}
    </li>
  );

  const renderTableRows = (rows: DepartmentRefRecord[]) =>
    rows.map((row) => (
      <tr key={row.id} className="border-t border-slate-800/80 hover:bg-slate-900/40">
        <td className="px-4 py-3 font-mono text-slate-200">{row.code}</td>
        <td className="px-4 py-3 font-semibold text-slate-100">{row.name}</td>
        <td className="px-4 py-3">
          <ActivePill active={row.active} />
        </td>
        <td className="px-4 py-3 font-mono text-slate-400">{row.sortOrder}</td>
        {canEdit ? <td className="px-4 py-3">{renderActions(row, 'table')}</td> : null}
      </tr>
    ));

  const groupHeaderButton = (
    label: string,
    count: number,
    open: boolean,
    onToggle: () => void,
    controlsId: string,
    variant: 'card' | 'table'
  ) => (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={controlsId}
      onClick={onToggle}
      className={cn(
        'flex min-h-11 w-full items-center gap-2 text-left text-sm font-black text-slate-100',
        variant === 'card'
          ? 'rounded-2xl border border-slate-800/90 bg-slate-950/50 px-4'
          : 'rounded-lg px-1 text-xs uppercase tracking-wide text-slate-300'
      )}
    >
      <ChevronDown className={cn('h-4 w-4 shrink-0 text-slate-500 transition', open && 'rotate-180')} aria-hidden />
      {label}
      <span className="font-mono text-slate-500">({count})</span>
    </button>
  );

  return (
    <>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <p className="text-sm text-slate-400">
          {canEdit
            ? 'Add a custom department, rename a department, deactivate one, or delete an unused custom department.'
            : 'You can view departments. An admin can add, rename, deactivate, or delete unused custom departments.'}
        </p>
        {canEdit ? (
          <button
            type="button"
            onClick={() => setAddOpen(true)}
            className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-xl border border-emerald-500/40 bg-emerald-950/40 px-4 text-sm font-bold text-emerald-200 hover:bg-emerald-950/70"
          >
            Add department
          </button>
        ) : null}
      </div>
      {error && !editor ? <p className="mt-3 text-sm text-amber-200">{error}</p> : null}

      {departments.length === 0 ? (
        <p className="mt-4 rounded-2xl border border-dashed border-slate-800 px-4 py-10 text-center text-sm text-slate-500">
          No departments yet.
        </p>
      ) : (
        <>
          <div className="mt-4 space-y-4 md:hidden">
            <section>
              {groupHeaderButton(
                'Active',
                active.length,
                activeOpen,
                () => setActiveOpen((v) => !v),
                'dept-active-cards',
                'card'
              )}
              <ul id="dept-active-cards" hidden={!activeOpen} className="mt-3 space-y-3">
                {active.length === 0 ? (
                  <li className="px-1 text-sm text-slate-500">No active departments.</li>
                ) : (
                  active.map(renderCard)
                )}
              </ul>
            </section>
            {inactive.length > 0 ? (
              <section>
                {groupHeaderButton(
                  'Inactive',
                  inactive.length,
                  inactiveOpen,
                  () => setInactiveOpen((v) => !v),
                  'dept-inactive-cards',
                  'card'
                )}
                <ul id="dept-inactive-cards" hidden={!inactiveOpen} className="mt-3 space-y-3">
                  {inactive.map(renderCard)}
                </ul>
              </section>
            ) : null}
          </div>

          <ScrollTable className="mt-4 hidden md:block rounded-xl border border-slate-800">
            <table className="min-w-[720px] w-full text-left text-sm">
              <thead className="border-b border-slate-800 bg-slate-900/80 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-3">Code</th>
                  <th className="px-4 py-3">Name</th>
                  <th className="px-4 py-3">Active</th>
                  <th className="px-4 py-3">Sort</th>
                  {canEdit ? <th className="px-4 py-3 text-right">Actions</th> : null}
                </tr>
              </thead>
              <tbody>
                <tr className="bg-slate-950/60">
                  <td colSpan={canEdit ? 5 : 4} className="px-4 py-2">
                    {groupHeaderButton(
                      'Active',
                      active.length,
                      activeOpen,
                      () => setActiveOpen((v) => !v),
                      'dept-active-table',
                      'table'
                    )}
                  </td>
                </tr>
                {activeOpen ? (
                  active.length === 0 ? (
                    <tr id="dept-active-table">
                      <td colSpan={canEdit ? 5 : 4} className="px-4 py-6 text-center text-slate-500">
                        No active departments.
                      </td>
                    </tr>
                  ) : (
                    renderTableRows(active)
                  )
                ) : null}
                {inactive.length > 0 ? (
                  <>
                    <tr className="bg-slate-950/60">
                      <td colSpan={canEdit ? 5 : 4} className="px-4 py-2">
                        {groupHeaderButton(
                          'Inactive',
                          inactive.length,
                          inactiveOpen,
                          () => setInactiveOpen((v) => !v),
                          'dept-inactive-table',
                          'table'
                        )}
                      </td>
                    </tr>
                    {inactiveOpen ? renderTableRows(inactive) : null}
                  </>
                ) : null}
              </tbody>
            </table>
          </ScrollTable>
        </>
      )}

      <DepartmentAddModal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        onCreated={(department) => {
          setDepartments((current) => {
            const next = [...current, department];
            return next.sort((a, b) => a.sortOrder - b.sortOrder || a.code.localeCompare(b.code));
          });
          invalidateDepartmentOptions();
        }}
      />

      <ModalShell open={editor !== null} onClose={() => setEditor(null)} width="md" label="Department">
        <ModalHeader className="px-6 py-4">
          <h2 className="text-lg font-black text-white">Department settings</h2>
        </ModalHeader>
        <ModalBody className="space-y-4 px-6 py-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-slate-400">Code</p>
            <p className="mt-1.5 font-mono text-sm text-slate-200">{editor?.code}</p>
            <p className="mt-1 text-xs text-slate-500">The code stays the same.</p>
          </div>
          <label className="block text-xs font-bold uppercase tracking-wider text-slate-400">
            Name
            <input
              required
              value={editor?.name ?? ''}
              onChange={(event) =>
                setEditor((current) => (current ? { ...current, name: event.target.value } : current))
              }
              className={FIELD}
            />
          </label>
          <div className="border-t border-slate-800 pt-4">
            <p className="text-xs font-bold uppercase tracking-wider text-slate-400">Rotation (FIFO / FEFO)</p>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {(
                [
                  ['FRESHNESS_WINDOW', 'Freshness window (FIFO)'],
                  ['EXPIRATION_DATE', 'Expiration date (FEFO)'],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() =>
                    setEditor((current) =>
                      current ? { ...current, defaultRotationMode: mode } : current
                    )
                  }
                  className={cn(
                    'min-h-11 rounded-xl border px-3 py-2 text-left text-xs font-bold',
                    editor?.defaultRotationMode === mode
                      ? 'border-emerald-500/50 bg-emerald-950/40 text-emerald-200'
                      : 'border-slate-800 text-slate-400'
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-slate-400">Freshness window</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {[1, 2, 3, 4, 5, 6, 7].map((days) => (
                <button
                  key={days}
                  type="button"
                  onClick={() =>
                    setEditor((current) =>
                      current
                        ? {
                            ...current,
                            defaultShelfLifeDays: days,
                            customShelf: '',
                          }
                        : current
                    )
                  }
                  className={cn(
                    'min-h-11 min-w-11 rounded-xl border px-3 text-xs font-bold',
                    editor?.defaultShelfLifeDays === days && !editor.customShelf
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
              value={editor?.customShelf ?? ''}
              onChange={(event) =>
                setEditor((current) =>
                  current ? { ...current, customShelf: event.target.value } : current
                )
              }
              className={cn(FIELD, 'mt-2 max-w-[8rem]')}
            />
          </div>
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-slate-400">Flag N days before</p>
            <input
              type="number"
              min={0}
              max={30}
              placeholder="Custom"
              value={editor?.customPull ?? ''}
              onChange={(event) =>
                setEditor((current) =>
                  current
                    ? {
                        ...current,
                        customPull: event.target.value,
                        defaultPullDays: null,
                      }
                    : current
                )
              }
              className={cn(FIELD, 'mt-2 max-w-[8rem]')}
            />
            {editor?.defaultPullDays != null && !editor.customPull ? (
              <p className="mt-1 text-xs text-slate-500">Current: {editor.defaultPullDays}d</p>
            ) : null}
          </div>
          {error ? <p className="text-sm text-amber-200">{error}</p> : null}
        </ModalBody>
        <ModalFooter className="gap-3 px-6 py-4">
          <Button type="button" variant="ghost" className="min-h-11 flex-1" onClick={() => setEditor(null)}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="success"
            className="min-h-11 flex-1"
            disabled={saving || !editor}
            onClick={() => void saveEditor()}
          >
            {saving ? 'Saving…' : 'Save'}
          </Button>
        </ModalFooter>
      </ModalShell>
    </>
  );
}
