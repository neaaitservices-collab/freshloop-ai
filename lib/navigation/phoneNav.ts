/** Phone bar destinations, in the order the admin phone shows them. */
export const PHONE_BAR_IDS = ['account', 'receive', 'inventory', 'orders', 'production'] as const;

export type PhoneBarId = (typeof PHONE_BAR_IDS)[number];

/**
 * Destinations that used to sit on the phone bar or under More, and where they live now.
 * Suppliers is an Admin tab.
 */
export const PHONE_NAV_HOMES = {
  suppliers: '/admin/suppliers',
  orders: '/orders',
} as const;

/** The phone destinations the role is allowed to open. No overflow menu. */
export function phoneBarItems<T extends { id: string; href: string }>(items: readonly T[]): T[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  const accountItem = byId.get('account');
  const isProfileAccount = accountItem?.href === '/profile';
  const base = PHONE_BAR_IDS.flatMap((id) => {
    const item = byId.get(id);
    if (!item) return [];
    if (id === 'account' && item.href === '/profile') return [];
    return [item];
  });
  const suppliers = byId.get('suppliers');
  if (isProfileAccount && suppliers) {
    const receiveIndex = base.findIndex((item) => item.id === 'receive');
    if (receiveIndex >= 0 && !base.some((item) => item.id === 'suppliers')) {
      const next = [...base];
      next.splice(receiveIndex + 1, 0, suppliers);
      return next;
    }
  }
  return base;
}