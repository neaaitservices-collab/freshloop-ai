export const SETTINGS_GROUP_IDS = ['STORE', 'CONNECTIONS', 'PRODUCTS', 'PEOPLE'] as const;

export type SettingsGroupId = (typeof SETTINGS_GROUP_IDS)[number];

export const SETTINGS_CARD_IDS = [
  'storeSettings',
  'ordering',
  'labels',
  'square',
  'unitCatalog',
  'staff',
  'profile',
] as const;

export type SettingsCardId = (typeof SETTINGS_CARD_IDS)[number];

export type SettingsGroup = {
  id: SettingsGroupId;
  cards: SettingsCardId[];
};

export type SettingsGroupInput = {
  role: string;
  labelPrintingEnabled: boolean;
};

/** Existing AccountPage legend style (`text-xs font-black uppercase tracking-wider text-slate-500`). */
export const SETTINGS_GROUP_HEADING_CLASS =
  'px-1 text-xs font-black uppercase tracking-wider text-slate-500';

const GROUP_CARDS: Record<SettingsGroupId, readonly SettingsCardId[]> = {
  STORE: ['storeSettings', 'ordering'],
  CONNECTIONS: ['square'],
  PRODUCTS: ['unitCatalog', 'labels'],
  PEOPLE: ['staff', 'profile'],
};

function canSeeOrdering(role: string): boolean {
  return role === 'ADMIN' || role === 'STORE_MANAGER' || role === 'INVENTORY_MANAGER';
}

function cardIsVisible(card: SettingsCardId, input: SettingsGroupInput): boolean {
  if (card === 'ordering') return canSeeOrdering(input.role);
  if (card === 'square') return input.role === 'ADMIN';
  if (card === 'labels') return input.role === 'ADMIN' && input.labelPrintingEnabled;
  return true;
}

/** Groups and cards that `/admin/settings` should render for this role and flag set. Empty groups are omitted. */
export function visibleSettingsGroups(input: SettingsGroupInput): SettingsGroup[] {
  return SETTINGS_GROUP_IDS.flatMap((id) => {
    const cards = GROUP_CARDS[id].filter((card) => cardIsVisible(card, input));
    if (cards.length === 0) return [];
    return [{ id, cards: [...cards] }];
  });
}

export function visibleSettingsCardOrder(input: SettingsGroupInput): SettingsCardId[] {
  return visibleSettingsGroups(input).flatMap((group) => group.cards);
}

export function settingsGroupIsVisible(groups: readonly SettingsGroup[], id: SettingsGroupId): boolean {
  return groups.some((group) => group.id === id);
}
