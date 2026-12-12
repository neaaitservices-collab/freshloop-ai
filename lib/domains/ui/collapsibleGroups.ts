export type GroupExpanded = Set<string> | 'all' | 'none';

export type GroupCollapseState = {
  keys: readonly string[];
  expanded: GroupExpanded;
};

export function initialGroupState(keys: string[], defaultOpen: boolean): GroupCollapseState {
  return {
    keys: [...keys],
    expanded: defaultOpen ? 'all' : 'none',
  };
}

export function initialMixedGroupState(
  groups: Array<{ key: string; defaultOpen: boolean }>
): GroupCollapseState {
  const keys = groups.map((group) => group.key);
  const openKeys = groups.filter((group) => group.defaultOpen).map((group) => group.key);
  if (openKeys.length === 0) return { keys, expanded: 'none' };
  if (openKeys.length === keys.length) return { keys, expanded: 'all' };
  return { keys, expanded: new Set(openKeys) };
}

export function syncGroupKeys(state: GroupCollapseState, keys: string[]): GroupCollapseState {
  return { ...state, keys: [...keys] };
}

export function isGroupOpen(
  state: GroupCollapseState,
  key: string,
  options: { autoExpand: boolean }
): boolean {
  if (options.autoExpand) return true;
  if (state.expanded === 'all') return true;
  if (state.expanded === 'none') return false;
  return state.expanded.has(key);
}

export function toggleGroup(state: GroupCollapseState, key: string): GroupCollapseState {
  if (state.expanded === 'all') {
    return { keys: state.keys, expanded: new Set(state.keys.filter((item) => item !== key)) };
  }
  if (state.expanded === 'none') {
    return { keys: state.keys, expanded: new Set([key]) };
  }
  const next = new Set(state.expanded);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return { keys: state.keys, expanded: next };
}

export function expandAll(state: GroupCollapseState): GroupCollapseState {
  return { keys: state.keys, expanded: 'all' };
}

export function collapseAll(state: GroupCollapseState): GroupCollapseState {
  return { keys: state.keys, expanded: 'none' };
}

export function areAllGroupsOpen(state: GroupCollapseState): boolean {
  if (state.expanded === 'all') return true;
  if (state.expanded === 'none') return false;
  return state.keys.length > 0 && state.keys.every((key) => state.expanded instanceof Set && state.expanded.has(key));
}

export function partitionDepartmentsByActive<T extends { active: boolean }>(rows: T[]): {
  active: T[];
  inactive: T[];
} {
  const active: T[] = [];
  const inactive: T[] = [];
  for (const row of rows) {
    if (row.active) active.push(row);
    else inactive.push(row);
  }
  return { active, inactive };
}

export function summarizeGroup(rows: Array<{ low?: boolean; onHand?: number }>): {
  count: number;
  lowCount: number;
} {
  let lowCount = 0;
  for (const row of rows) {
    if (row.low === true && (row.onHand ?? 0) > 0) lowCount += 1;
  }
  return { count: rows.length, lowCount };
}

const HASH_TO_SECTION: Record<string, string> = {
  labels: 'labels',
  pos: 'pos',
  orders: 'orders',
  staff: 'staff',
  profile: 'profile',
  'store-settings': 'store-settings',
  'waste-pulls': 'store-settings',
  'kitchen-scrap': 'store-settings',
};

export function sectionForHash(hash: string): string | null {
  const key = hash.replace(/^#/, '').trim();
  if (!key) return null;
  return HASH_TO_SECTION[key] ?? null;
}
