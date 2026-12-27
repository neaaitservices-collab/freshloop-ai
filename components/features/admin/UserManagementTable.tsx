'use client';

import React, { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { useRole } from '@/components/auth/RoleProvider';
import { readApiError } from '@/lib/api/readApiError';
import {
  DEFAULT_HOURLY,
  hourlyRateInputString,
  parseHourlyRateInput,
} from '@/lib/utils/hourlyRateDisplay';
import { departmentLabel, houseForRole, positionForRole, positionForStaff, STAFF_POSITIONS } from '@/lib/utils/positions';
import { canManageStaff, canRemoveStaff } from '@/lib/auth/staffCapabilities';
import { hasAnyRole } from '@/lib/auth/effectiveRoles';
import { cn } from '@/lib/utils/cn';
import { type StaffUser } from '@/lib/utils/roles';
import { Button } from '@/components/ui/Button';
import { ModalBody, ModalFooter, ModalHeader, ModalShell } from '@/components/ui/layout';
import {
  StaffEmployeeModal,
  type StaffEmployeeFormValues,
} from '@/components/features/admin/StaffEmployeeModal';
import { StaffRosterCards, StaffRosterSkeleton } from '@/components/features/admin/StaffRosterCards';
import { StaffRosterErrorBoundary } from '@/components/features/admin/StaffRosterErrorBoundary';

const EMPTY_FORM: StaffEmployeeFormValues = {
  name: '',
  email: '',
  position: STAFF_POSITIONS[3].label,
  role: 'FLOOR_STAFF',
  hourlyRate: hourlyRateInputString(DEFAULT_HOURLY),
  currentPassword: '',
  storeId: undefined,
  extraRoles: [],
};

function StaffRoster({
  embedded = false,
  hideHeader = false,
}: {
  embedded?: boolean;
  hideHeader?: boolean;
}) {
  const { users, activeUser, loading, refresh, rosterError, applyStaffUser } = useRole();
  const canManage = Boolean(
    activeUser &&
      (canManageStaff(activeUser.role) || hasAnyRole(activeUser, ['ADMIN', 'STORE_MANAGER']))
  );
  const isAdmin = activeUser?.role === 'ADMIN';
  const [staffStores, setStaffStores] = useState<{ id: string; name: string }[]>([]);
  const multiStore = staffStores.length >= 2;
  const defaultStoreId = staffStores[0]?.id;
  const canRemove = Boolean(activeUser && canRemoveStaff(activeUser.role));
  const canAssignRole = canRemove;
  const canManageWage = canManage;

  const [modalMode, setModalMode] = useState<'closed' | 'add' | 'edit'>('closed');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<StaffEmployeeFormValues>(EMPTY_FORM);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);
  const [showInactive, setShowInactive] = useState(false);
  const [inactiveIncluded, setInactiveIncluded] = useState<StaffUser[] | null>(null);
  const [listLoading, setListLoading] = useState(false);
  const [pendingDeactivate, setPendingDeactivate] = useState<StaffUser | null>(null);
  const [setupUrl, setSetupUrl] = useState<string | null>(null);
  const [setupEmailSent, setSetupEmailSent] = useState<boolean | null>(null);
  const [generatingSetupLink, setGeneratingSetupLink] = useState(false);
  const confirmTitleId = useId();

  useEffect(() => {
    if (!isAdmin) return;
    let cancelled = false;
    void fetch('/api/admin/stores', { cache: 'no-store' })
      .then((response) => response.json())
      .then((json) => {
        if (cancelled || !json?.success || !Array.isArray(json.stores)) return;
        setStaffStores(
          json.stores.map((store: { id: string; name: string }) => ({
            id: store.id,
            name: store.name,
          }))
        );
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [isAdmin]);

  const storeNamesById = useMemo(
    () => new Map(staffStores.map((store) => [store.id, store.name])),
    [staffStores]
  );

  const closeModal = useCallback(() => {
    setModalMode('closed');
    setEditingId(null);
    setForm(EMPTY_FORM);
    setError(null);
    setSetupUrl(null);
    setSetupEmailSent(null);
    setGeneratingSetupLink(false);
  }, []);

  const loadInactive = useCallback(async () => {
    setListLoading(true);
    try {
      const response = await fetch('/api/users?includeInactive=1', { cache: 'no-store' });
      const json = await response.json();
      if (!response.ok || !json.success || !Array.isArray(json.users)) {
        setError(readApiError(json, 'Could not load inactive staff.'));
        return;
      }
      setInactiveIncluded(json.users as StaffUser[]);
    } catch {
      setError('Could not load inactive staff.');
    } finally {
      setListLoading(false);
    }
  }, []);

  const reload = useCallback(async () => {
    await refresh();
    if (showInactive || inactiveIncluded !== null) await loadInactive();
  }, [refresh, showInactive, loadInactive, inactiveIncluded]);

  const toggleInactive = () => {
    const next = !showInactive;
    setShowInactive(next);
    setError(null);
    if (next) void loadInactive();
  };

  const roster = showInactive && inactiveIncluded ? inactiveIncluded : users;
  const visible = roster.filter((user) => showInactive || !user.deactivatedAt);
  const activeOwnerCount = roster.filter((user) => user.role === 'ADMIN' && !user.deactivatedAt).length;
  const editing = roster.find((user) => user.id === editingId) ?? null;

  const openAdd = () => {
    setEditingId(null);
    setForm({
      ...EMPTY_FORM,
      storeId: undefined,
    });
    setError(null);
    setSetupUrl(null);
    setSetupEmailSent(null);
    setModalMode('add');
  };

  const openEdit = (user: StaffUser) => {
    setEditingId(user.id);
    setSetupUrl(null);
    setSetupEmailSent(null);
    setForm({
      name: user.name,
      email: user.email,
      position: positionForStaff(user.position, user.role).label,
      role: user.role,
      hourlyRate: hourlyRateInputString(user.hourlyRate),
      currentPassword: '',
      storeId:
        (user.role === 'INVENTORY_MANAGER' || (user.extraRoles ?? []).includes('INVENTORY_MANAGER')) &&
        user.storeId === null
          ? undefined
          : (user.storeId ?? defaultStoreId),
      extraRoles: user.extraRoles ?? [],
    });
    setError(null);
    setModalMode('edit');
  };

  const changeForm = (patch: Partial<StaffEmployeeFormValues>) => {
    setForm((current) => {
      const next = { ...current, ...patch };
      if (patch.role && patch.role !== current.role) {
        next.position = positionForRole(patch.role).label;
        next.extraRoles = (next.extraRoles ?? []).filter((role) => role !== patch.role);
        const holdsIm =
          patch.role === 'INVENTORY_MANAGER' ||
          (next.extraRoles ?? []).includes('INVENTORY_MANAGER');
        if (isAdmin && multiStore) {
          if (patch.role === 'ADMIN' || holdsIm) {
            next.storeId = undefined;
          } else if (modalMode === 'add' && next.storeId === undefined && defaultStoreId) {
            next.storeId = defaultStoreId;
          }
        } else if (
          patch.role !== 'ADMIN' &&
          !holdsIm &&
          next.storeId === undefined &&
          defaultStoreId
        ) {
          next.storeId = defaultStoreId;
        }
      }
      return next;
    });
  };

  const save = async () => {
    let hourlyRate: number | undefined;
    if (canManageWage) {
      const parsed = parseHourlyRateInput(form.hourlyRate);
      if (parsed == null) {
        setError('Enter a valid hourly wage greater than zero.');
        return;
      }
      hourlyRate = parsed;
    }
    setSaving(true);
    setError(null);
    try {
      const payload: Record<string, unknown> = {
        name: form.name.trim(),
        email: form.email.trim(),
        position: form.position,
      };
      if ((modalMode === 'add' || canAssignRole) && form.role) {
        payload.role = form.role;
      }
      if (canManageWage && hourlyRate != null) {
        payload.hourlyRate = hourlyRate;
      }
      if (isAdmin) {
        payload.extraRoles = form.extraRoles ?? [];
      }
      if (form.currentPassword.trim()) {
        payload.currentPassword = form.currentPassword;
      }
      if (isAdmin && multiStore) {
        const priorStoreId =
          (editing?.role === 'INVENTORY_MANAGER' ||
            (editing?.extraRoles ?? []).includes('INVENTORY_MANAGER')) &&
          editing?.storeId === null
            ? null
            : (editing?.storeId ?? defaultStoreId);
        const formHoldsIm =
          form.role === 'INVENTORY_MANAGER' ||
          (form.extraRoles ?? []).includes('INVENTORY_MANAGER');
        const nextStoreId =
          formHoldsIm && form.storeId === undefined
            ? null
            : (form.storeId ?? defaultStoreId ?? null);
        if (modalMode === 'add' || nextStoreId !== priorStoreId) {
          payload.storeId =
            form.role === 'ADMIN' && form.storeId === undefined && modalMode === 'add'
              ? undefined
              : formHoldsIm && form.storeId === undefined
                ? null
                : nextStoreId;
        }
      }
      const response = await fetch(editingId ? `/api/users/${editingId}` : '/api/users', {
        method: editingId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await response.json();
      if (!response.ok || !json.success) {
        setError(readApiError(json, 'Could not save that employee.'));
        return;
      }
      const newSetupUrl = typeof json.setupUrl === 'string' ? json.setupUrl : null;
      const newSetupEmailSent =
        typeof json.setupEmailSent === 'boolean' ? json.setupEmailSent : null;
      if (json.user && typeof json.user === 'object' && typeof json.user.id === 'string') {
        applyStaffUser(json.user as StaffUser);
      }
      if (!editingId && newSetupUrl) {
        setSetupUrl(newSetupUrl);
        setSetupEmailSent(newSetupEmailSent);
        setSaveSuccess(null);
        await reload();
        return;
      }
      closeModal();
      setSaveSuccess(
        newSetupUrl
          ? `Employee added. Send this one-time setup link: ${newSetupUrl}`
          : editingId
            ? 'Employee updated.'
            : 'Employee added.'
      );
      await reload();
    } catch {
      setError('Could not save that employee. Check your connection and try again.');
    } finally {
      setSaving(false);
    }
  };

  const deactivate = async () => {
    if (!pendingDeactivate) return;
    const target = pendingDeactivate;
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/users/${target.id}`, { method: 'DELETE' });
      const json = await response.json();
      if (!response.ok || !json.success) {
        setError(readApiError(json, 'Could not deactivate that employee.'));
        return;
      }
      applyStaffUser({ ...target, deactivatedAt: new Date().toISOString() });
      setPendingDeactivate(null);
      if (editingId === target.id) closeModal();
      setSaveSuccess(`${target.name} is deactivated. Their inventory history stays.`);
      await reload();
    } catch {
      setError('Could not deactivate that employee.');
    } finally {
      setSaving(false);
    }
  };

  const generateSetupLink = async () => {
    if (!editingId) return;
    setGeneratingSetupLink(true);
    setError(null);
    try {
      const response = await fetch(`/api/users/${editingId}/setup-link`, { method: 'POST' });
      const json = await response.json();
      if (!response.ok || !json.success) {
        setError(readApiError(json, 'Could not create a setup link.'));
        return;
      }
      if (typeof json.setupUrl === 'string') {
        setSetupUrl(json.setupUrl);
        setSetupEmailSent(typeof json.setupEmailSent === 'boolean' ? json.setupEmailSent : false);
      }
    } catch {
      setError('Could not create a setup link. Check your connection and try again.');
    } finally {
      setGeneratingSetupLink(false);
    }
  };

  const reactivate = async () => {
    if (!editing) return;
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/users/${editing.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reactivate: true }),
      });
      const json = await response.json();
      if (!response.ok || !json.success) {
        setError(readApiError(json, 'Could not reactivate that employee.'));
        return;
      }
      if (json.user && typeof json.user === 'object' && typeof json.user.id === 'string') {
        applyStaffUser(json.user as StaffUser);
      }
      closeModal();
      setSaveSuccess(`${editing.name} can sign in again.`);
      await reload();
    } catch {
      setError('Could not reactivate that employee.');
    } finally {
      setSaving(false);
    }
  };

  if (!canManage) {
    return null;
  }

  const isSelf = Boolean(editing && activeUser && editing.id === activeUser.id);
  const isInactive = Boolean(editing?.deactivatedAt);
  const lastOwner = Boolean(
    editing && editing.role === 'ADMIN' && !editing.deactivatedAt && activeOwnerCount <= 1
  );
  const selfOwner = Boolean(isSelf && editing?.role === 'ADMIN');
  const roleLocked = modalMode === 'edit' && (selfOwner || lastOwner || !canAssignRole);
  const roleLockReason =
    modalMode !== 'edit'
      ? null
      : !canAssignRole
        ? 'Only an owner can change a role.'
        : selfOwner
          ? 'You cannot remove your own owner role.'
          : lastOwner
            ? 'Keep at least one owner.'
            : null;

  const showSkeleton =
    (loading && users.length === 0 && !rosterError) ||
    (showInactive && listLoading && !inactiveIncluded);

  return (
    <section className={embedded ? '' : 'mt-10'}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        {hideHeader ? (
          <div className="min-w-0" />
        ) : (
          <div className="min-w-0">
            <h2 className="text-lg font-black tracking-tight text-white sm:text-xl">
              Staff Members
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Team roster and platform permissions by position.
            </p>
          </div>
        )}
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <button
            type="button"
            aria-pressed={showInactive}
            onClick={toggleInactive}
            className={cn(
              'inline-flex min-h-11 items-center justify-center rounded-xl border px-4 text-sm font-bold',
              showInactive
                ? 'border-emerald-500/50 text-emerald-200'
                : 'border-slate-700 text-slate-200 hover:border-slate-500'
            )}
          >
            Show inactive
          </button>
          <Button
            type="button"
            variant="success"
            className="min-h-11 shrink-0 border-emerald-500/45 bg-emerald-500 px-4 font-black text-slate-950 shadow-lg shadow-emerald-500/20 hover:bg-emerald-400"
            onClick={openAdd}
          >
            <Plus className="h-4 w-4" />
            Add New Employee
          </Button>
        </div>
      </div>

      {saveSuccess && modalMode === 'closed' ? (
        <p className="mt-3 rounded-xl border border-emerald-500/30 bg-emerald-950/30 px-3 py-2 text-xs font-semibold text-emerald-100">
          {saveSuccess}
        </p>
      ) : null}
      {error && modalMode === 'closed' && !pendingDeactivate ? (
        <p className="mt-3 rounded-xl border border-amber-500/30 bg-amber-950/30 px-3 py-2 text-xs font-semibold text-amber-100">
          {error}
        </p>
      ) : null}

      {rosterError ? (
        <p
          role="alert"
          className="mt-3 rounded-xl border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs font-semibold text-rose-100"
        >
          {rosterError}
        </p>
      ) : null}

      {showSkeleton ? <StaffRosterSkeleton /> : null}

      {!showSkeleton && !(visible.length === 0 && rosterError) ? (
        <StaffRosterCards
          users={visible}
          activeUserId={activeUser?.id}
          onOpen={openEdit}
          multiStore={multiStore}
          storeNamesById={storeNamesById}
        />
      ) : null}

      <StaffEmployeeModal
        open={modalMode !== 'closed'}
        mode={modalMode === 'add' ? 'add' : 'edit'}
        values={form}
        house={houseForRole(form.role)}
        department={departmentLabel(form.position, form.role)}
        saving={saving}
        error={modalMode === 'closed' ? null : error}
        onChange={changeForm}
        onClose={closeModal}
        onSubmit={() => void save()}
        showHourlyRate={canManageWage}
        askCurrentPassword={modalMode === 'edit' && editingId === activeUser?.id}
        roleEditable={modalMode === 'add' || (canAssignRole && !roleLocked)}
        roleLockReason={roleLockReason}
        showDeactivate={modalMode === 'edit' && canRemove && !isSelf && !lastOwner && !isInactive}
        showReactivate={modalMode === 'edit' && canRemove && isInactive}
        deactivateNote={
          modalMode === 'edit' && canRemove && isSelf
            ? 'You cannot deactivate your own account.'
            : modalMode === 'edit' && canRemove && lastOwner
              ? 'Keep at least one owner.'
              : null
        }
        onDeactivate={() => editing && setPendingDeactivate(editing)}
        onReactivate={() => void reactivate()}
        setupUrl={setupUrl}
        setupEmailSent={setupEmailSent}
        onGenerateSetupLink={modalMode === 'edit' && editingId ? () => void generateSetupLink() : undefined}
        generatingSetupLink={generatingSetupLink}
        stores={staffStores}
        multiStore={multiStore}
        storeSelectAdmin={isAdmin}
        extraRolesEditable={isAdmin}
      />

      <ModalShell
        open={pendingDeactivate !== null}
        onClose={() => {
          if (!saving) setPendingDeactivate(null);
        }}
        width="sm"
        zIndexClass="z-[70]"
        labelledBy={confirmTitleId}
      >
        <ModalHeader>
          <h2 id={confirmTitleId} className="text-lg font-black text-white">
            Deactivate {pendingDeactivate?.name}?
          </h2>
        </ModalHeader>
        <ModalBody>
          <p className="text-sm text-slate-300">
            They lose access immediately and disappear from the active roster. Inventory history
            stays attributed to them. You can reactivate them later.
          </p>
          {error ? (
            <p className="mt-3 rounded-xl border border-rose-900/50 bg-rose-950/40 px-3 py-2 text-xs font-semibold text-rose-200">
              {error}
            </p>
          ) : null}
        </ModalBody>
        <ModalFooter>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="secondary"
              className="w-full sm:w-auto"
              disabled={saving}
              onClick={() => setPendingDeactivate(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="danger"
              className="w-full sm:w-auto"
              disabled={saving}
              onClick={() => void deactivate()}
            >
              {saving ? 'Deactivating…' : 'Deactivate employee'}
            </Button>
          </div>
        </ModalFooter>
      </ModalShell>
    </section>
  );
}

export function UserManagementTable({
  embedded = false,
  hideHeader = false,
}: {
  embedded?: boolean;
  hideHeader?: boolean;
}) {
  const { refresh } = useRole();
  return (
    <StaffRosterErrorBoundary onRetry={() => refresh()}>
      <StaffRoster embedded={embedded} hideHeader={hideHeader} />
    </StaffRosterErrorBoundary>
  );
}
