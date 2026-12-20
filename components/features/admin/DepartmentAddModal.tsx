'use client';

import React, { useEffect, useState } from 'react';
import type { DepartmentRefRecord } from '@/lib/domains/catalog/departmentRef';
import { ModalBody, ModalFooter, ModalHeader, ModalShell } from '@/components/ui/layout';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils/cn';
import { invalidateDepartmentOptions } from '@/hooks/use-department-options';

const FIELD =
  'mt-1.5 w-full min-h-11 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-slate-100 outline-none focus:border-emerald-500/50';

function codeFromName(name: string): string {
  return name
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '_')
    .replace(/[^A-Z0-9_]/g, '')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
}

export function DepartmentAddModal({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (department: DepartmentRefRecord) => void;
}) {
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [codeTouched, setCodeTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setName('');
      setCode('');
      setCodeTouched(false);
      setError(null);
      setSaving(false);
    }
  }, [open]);

  useEffect(() => {
    if (!codeTouched) {
      setCode(codeFromName(name));
    }
  }, [name, codeTouched]);

  const submit = async () => {
    setSaving(true);
    setError(null);
    try {
      const response = await fetch('/api/admin/departments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, name }),
      });
      const json = (await response.json()) as {
        success?: boolean;
        error?: string;
        department?: DepartmentRefRecord;
      };
      if (!response.ok || !json.success || !json.department) {
        throw new Error(json.error || 'Department could not be added.');
      }
      invalidateDepartmentOptions();
      onCreated(json.department);
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Department could not be added.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell open={open} onClose={onClose} width="md" label="Add department">
      <ModalHeader className="px-6 py-4">
        <h2 className="text-lg font-black text-white">Add department</h2>
      </ModalHeader>
      <ModalBody className="space-y-4 px-6 py-4">
        <label className="block text-xs font-bold uppercase tracking-wider text-slate-400">
          Name
          <input
            required
            value={name}
            onChange={(event) => setName(event.target.value)}
            className={FIELD}
          />
        </label>
        <label className="block text-xs font-bold uppercase tracking-wider text-slate-400">
          Code
          <input
            required
            value={code}
            onChange={(event) => {
              setCodeTouched(true);
              setCode(event.target.value);
            }}
            className={cn(FIELD, 'font-mono uppercase')}
          />
          <p className="mt-1 text-xs text-slate-500">The code stays the same after it is created.</p>
        </label>
        {error ? <p className="text-sm text-amber-200">{error}</p> : null}
      </ModalBody>
      <ModalFooter className="gap-3 px-6 py-4">
        <Button type="button" variant="ghost" className="min-h-11 flex-1" onClick={onClose}>
          Cancel
        </Button>
        <Button
          type="button"
          variant="success"
          className="min-h-11 flex-1"
          disabled={saving || !name.trim() || !code.trim()}
          onClick={() => void submit()}
        >
          {saving ? 'Adding…' : 'Add department'}
        </Button>
      </ModalFooter>
    </ModalShell>
  );
}