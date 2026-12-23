import type { Prisma, PrismaClient } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { prismaErrorCode } from '@/lib/db/prismaErrorCode';

export class StoreAdminError extends Error {
  constructor(
    message: string,
    readonly code: 'VALIDATION' | 'DUPLICATE_SLUG' | 'NOT_FOUND',
    readonly status: 400 | 404 | 409
  ) {
    super(message);
    this.name = 'StoreAdminError';
  }
}

type Db = PrismaClient | Prisma.TransactionClient;

export function slugFromStoreName(name: string): string {
  const base = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return base.length > 0 ? base : 'store';
}

export function assertValidTimezone(timezone: string): void {
  const tz = timezone.trim();
  if (!tz) {
    throw new StoreAdminError('Timezone is required.', 'VALIDATION', 400);
  }
  const supported =
    typeof Intl.supportedValuesOf === 'function'
      ? Intl.supportedValuesOf('timeZone')
      : null;
  if (supported && !supported.includes(tz)) {
    throw new StoreAdminError('Timezone is not supported.', 'VALIDATION', 400);
  }
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
  } catch {
    throw new StoreAdminError('Timezone is not supported.', 'VALIDATION', 400);
  }
}

export type StoreListRow = {
  id: string;
  slug: string;
  name: string;
  timezone: string;
  hasRetailFloor: boolean;
  canTransferOut: boolean;
  createdAt: Date;
};

const storeSelect = {
  id: true,
  slug: true,
  name: true,
  timezone: true,
  hasRetailFloor: true,
  canTransferOut: true,
  createdAt: true,
} as const;

export async function listStores(db: Db = prisma): Promise<StoreListRow[]> {
  return db.store.findMany({
    select: storeSelect,
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
}

export async function createStore(
  input: {
    name: string;
    slug?: string;
    timezone?: string;
    hasRetailFloor?: boolean;
    canTransferOut?: boolean;
  },
  db: Db = prisma
): Promise<StoreListRow> {
  const name = input.name.trim();
  if (!name) {
    throw new StoreAdminError('Store name is required.', 'VALIDATION', 400);
  }
  const slug = (input.slug?.trim() || slugFromStoreName(name)).toLowerCase();
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(slug)) {
    throw new StoreAdminError(
      'Slug must use lowercase letters, numbers, and hyphens.',
      'VALIDATION',
      400
    );
  }
  const timezone = input.timezone?.trim() || 'America/Toronto';
  assertValidTimezone(timezone);

  const existing = await db.store.findUnique({ where: { slug }, select: { id: true } });
  if (existing) {
    throw new StoreAdminError('A store with that slug already exists.', 'DUPLICATE_SLUG', 409);
  }

  try {
    return await db.store.create({
      data: {
        name,
        slug,
        timezone,
        hasRetailFloor: input.hasRetailFloor ?? true,
        canTransferOut: input.canTransferOut ?? false,
      },
      select: storeSelect,
    });
  } catch (error) {
    if (prismaErrorCode(error) === 'P2002') {
      throw new StoreAdminError('A store with that slug already exists.', 'DUPLICATE_SLUG', 409);
    }
    throw error;
  }
}

export async function updateStore(
  id: string,
  patch: {
    name?: string;
    timezone?: string;
    hasRetailFloor?: boolean;
    canTransferOut?: boolean;
  },
  db: Db = prisma
): Promise<StoreListRow> {
  const storeId = id.trim();
  if (!storeId) {
    throw new StoreAdminError('Store id is required.', 'VALIDATION', 400);
  }

  const data: Prisma.StoreUpdateInput = {};
  if (patch.name !== undefined) {
    const name = patch.name.trim();
    if (!name) throw new StoreAdminError('Store name is required.', 'VALIDATION', 400);
    data.name = name;
  }
  if (patch.timezone !== undefined) {
    assertValidTimezone(patch.timezone);
    data.timezone = patch.timezone.trim();
  }
  if (patch.hasRetailFloor !== undefined) {
    data.hasRetailFloor = patch.hasRetailFloor;
  }
  if (patch.canTransferOut !== undefined) {
    data.canTransferOut = patch.canTransferOut;
  }

  if (Object.keys(data).length === 0) {
    const row = await db.store.findUnique({ where: { id: storeId }, select: storeSelect });
    if (!row) throw new StoreAdminError('Store not found.', 'NOT_FOUND', 404);
    return row;
  }

  try {
    return await db.store.update({
      where: { id: storeId },
      data,
      select: storeSelect,
    });
  } catch (error) {
    if (prismaErrorCode(error) === 'P2025') {
      throw new StoreAdminError('Store not found.', 'NOT_FOUND', 404);
    }
    throw error;
  }
}