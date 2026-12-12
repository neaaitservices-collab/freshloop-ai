'use client';

import React, { useEffect, useId, useMemo, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import {
  areAllGroupsOpen,
  collapseAll,
  expandAll,
  initialGroupState,
  initialMixedGroupState,
  isGroupOpen,
  syncGroupKeys,
  toggleGroup,
  type GroupCollapseState,
} from '@/lib/domains/ui/collapsibleGroups';

export function ExpandCollapseAllButton({
  allOpen,
  onExpandAll,
  onCollapseAll,
  className,
}: {
  allOpen: boolean;
  onExpandAll: () => void;
  onCollapseAll: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={allOpen ? onCollapseAll : onExpandAll}
      className={cn(
        'inline-flex min-h-11 items-center rounded-xl border border-slate-800/90 bg-slate-950/50 px-3 text-sm font-bold text-slate-200 hover:border-emerald-500/40 hover:text-emerald-100',
        className
      )}
    >
      {allOpen ? 'Collapse all' : 'Expand all'}
    </button>
  );
}

export function CollapsibleGroupHeader({
  controlsId,
  label,
  count,
  lowCount = 0,
  open,
  onToggle,
  className,
}: {
  controlsId: string;
  label: string;
  count: number;
  lowCount?: number;
  open: boolean;
  onToggle: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={controlsId}
      onClick={onToggle}
      className={cn(
        'flex min-h-11 w-full items-center gap-2 rounded-2xl border border-slate-800/90 bg-slate-950/50 px-4 text-left text-sm font-black text-slate-100',
        className
      )}
    >
      <ChevronDown
        className={cn('h-4 w-4 shrink-0 text-slate-500 transition', open && 'rotate-180')}
        aria-hidden
      />
      <span className="min-w-0 truncate">{label}</span>
      <span className="font-mono text-slate-500">({count})</span>
      {lowCount > 0 ? (
        <span className="ml-auto shrink-0 rounded-md bg-rose-950/80 px-1.5 py-0.5 text-[10px] font-bold text-rose-300">
          {lowCount} low
        </span>
      ) : null}
    </button>
  );
}

export type CollapsibleGroupItem = {
  key: string;
  label: string;
  count: number;
  lowCount?: number;
  defaultOpen?: boolean;
  children: React.ReactNode;
};

export function CollapsibleGroupList({
  groups,
  autoExpand = false,
  defaultOpen = false,
  showExpandAll = false,
  state: stateProp,
  onStateChange,
  className,
}: {
  groups: CollapsibleGroupItem[];
  autoExpand?: boolean;
  defaultOpen?: boolean;
  showExpandAll?: boolean;
  state?: GroupCollapseState;
  onStateChange?: (state: GroupCollapseState) => void;
  className?: string;
}) {
  const keys = useMemo(() => groups.map((group) => group.key), [groups]);
  const mixedDefaults = useMemo(
    () => groups.map((group) => ({ key: group.key, defaultOpen: group.defaultOpen ?? defaultOpen })),
    [groups, defaultOpen]
  );
  const [uncontrolled, setUncontrolled] = useState(() =>
    groups.some((group) => group.defaultOpen != null)
      ? initialMixedGroupState(mixedDefaults)
      : initialGroupState(keys, defaultOpen)
  );
  const controlled = stateProp !== undefined;
  const state = controlled ? stateProp : uncontrolled;
  const setState = (next: GroupCollapseState | ((current: GroupCollapseState) => GroupCollapseState)) => {
    const value = typeof next === 'function' ? next(state) : next;
    if (!controlled) setUncontrolled(value);
    onStateChange?.(value);
  };

  useEffect(() => {
    setState((current) => syncGroupKeys(current, keys));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the group key set changes
  }, [keys.join('\0')]);

  const listId = useId();
  const visuallyAllOpen = autoExpand || areAllGroupsOpen(syncGroupKeys(state, keys));

  return (
    <div className={cn('space-y-3', className)}>
      {showExpandAll && groups.length > 0 ? (
        <div className="flex justify-end">
          <ExpandCollapseAllButton
            allOpen={visuallyAllOpen}
            onExpandAll={() => setState((current) => expandAll(syncGroupKeys(current, keys)))}
            onCollapseAll={() => setState((current) => collapseAll(syncGroupKeys(current, keys)))}
          />
        </div>
      ) : null}
      {groups.map((group) => {
        const panelId = `${listId}-${group.key}`;
        const open = isGroupOpen(syncGroupKeys(state, keys), group.key, { autoExpand });
        return (
          <section key={group.key} className="min-w-0">
            <CollapsibleGroupHeader
              controlsId={panelId}
              label={group.label}
              count={group.count}
              lowCount={group.lowCount}
              open={open}
              onToggle={() => setState((current) => toggleGroup(syncGroupKeys(current, keys), group.key))}
            />
            <div id={panelId} hidden={!open} className="pt-2">
              {group.children}
            </div>
          </section>
        );
      })}
    </div>
  );
}
