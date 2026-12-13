import { Department, Prisma, UnitType } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import type { PosAdapter, PosCatalogItem } from '@/lib/domains/pos/adapter';
import {
  getStoreSquareConnection,
  readConnectionTokens,
  saveSquareTokens,
} from '@/lib/domains/pos/connections';
import { pickExternalName } from '@/lib/domains/pos/externalName';
import { createSquareAdapter } from '@/lib/domains/pos/square/adapter';
import { departmentIdColumns } from '@/lib/domains/catalog/departmentRef';
import { loadDepartmentCodeMap } from '@/lib/domains/catalog/departmentRefStore';
import { invalidateInventoryCaches } from '@/lib/domains/inventory/inventoryCache';
import { sanitizePlainText } from '@/lib/security/sanitize';

export type CatalogSyncConflict = {
  externalItemId: string;
  name: string;
  barcode: string | null;
  reason: string;
};

export type CatalogSyncResult = {
  dryRun: boolean;
  totalPosItems: number;
  created: number;
  updated: number;
  alreadyLinked: number;
  skipped: number;
  conflicts: CatalogSyncConflict[];
};

type CatalogProductRow = {
  id: string;
  name: string;
  barcode: string | null;
  retailPrice: number | null;
  regularRetailPrice: number | null;
};

type PosMatchRow = {
  externalItemId: string;
  productId: string | null;
  externalName: string | null;
};

export type CatalogSyncPlanAction =
  | { kind: 'skip'; reason: string }
  | { kind: 'create'; barcode: string | null; retailPrice: number | null }
  | { kind: 'link'; productId: string; touchProduct: boolean; barcode: string | null; retailPrice: number | null }
  | { kind: 'conflict'; reason: string };

function trimBarcode(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim().slice(0, 64);
  return trimmed || null;
}

function preferPosBarcode(item: PosCatalogItem): string | null {
  return trimBarcode(item.barcode) ?? trimBarcode(item.sku);
}

function needsPriceFill(value: number | null | undefined): boolean {
  return value === null || value === undefined || value <= 0;
}

function exactNameKey(name: string): string {
  return name.trim().toLowerCase();
}

function barcodeOwner(
  barcode: string,
  barcodeIndex: Map<string, string>,
  exceptProductId?: string
): string | null {
  const owner = barcodeIndex.get(barcode) ?? null;
  if (!owner) return null;
  if (exceptProductId && owner === exceptProductId) return null;
  return owner;
}

export function planPosCatalogItemSync(input: {
  item: PosCatalogItem;
  matchByExternal: Map<string, PosMatchRow>;
  productsById: Map<string, CatalogProductRow>;
  /** Active catalog barcodes used for matching only. */
  barcodeIndex: Map<string, string>;
  /** Active + inactive barcodes — used for create/update conflict checks. */
  barcodeReservedIndex: Map<string, string>;
  nameIndex: Map<string, string>;
}): CatalogSyncPlanAction {
  const sanitizedName = sanitizePlainText(input.item.name, 160);
  if (!sanitizedName) {
    return { kind: 'skip', reason: 'Missing item name.' };
  }

  const posBarcode = preferPosBarcode(input.item);
  const retailPrice =
    input.item.retailPrice != null && input.item.retailPrice > 0 ? input.item.retailPrice : null;

  const existingMatch = input.matchByExternal.get(input.item.externalItemId);
  if (existingMatch?.productId) {
    const product = input.productsById.get(existingMatch.productId);
    if (product) {
      return productSyncAction({
        product,
        posBarcode,
        retailPrice,
        barcodeReservedIndex: input.barcodeReservedIndex,
      });
    }
  }

  if (posBarcode) {
    const byBarcode = input.barcodeIndex.get(posBarcode);
    if (byBarcode) {
      const product = input.productsById.get(byBarcode);
      if (product) {
        return {
          kind: 'link',
          productId: product.id,
          touchProduct: productNeedsTouch(product, posBarcode, retailPrice),
          barcode: posBarcode,
          retailPrice,
        };
      }
    }
    const bySkuBarcode = trimBarcode(input.item.sku);
    if (bySkuBarcode && bySkuBarcode !== posBarcode) {
      const owner = input.barcodeIndex.get(bySkuBarcode);
      if (owner) {
        const product = input.productsById.get(owner);
        if (product) {
          return {
            kind: 'link',
            productId: product.id,
            touchProduct: productNeedsTouch(product, bySkuBarcode, retailPrice),
            barcode: bySkuBarcode,
            retailPrice,
          };
        }
      }
    }
  } else if (input.item.sku?.trim()) {
    const sku = trimBarcode(input.item.sku);
    if (sku) {
      const owner = input.barcodeIndex.get(sku);
      if (owner) {
        const product = input.productsById.get(owner);
        if (product) {
          return {
            kind: 'link',
            productId: product.id,
            touchProduct: productNeedsTouch(product, sku, retailPrice),
            barcode: sku,
            retailPrice,
          };
        }
      }
    }
  }

  const nameKey = exactNameKey(sanitizedName);
  const byName = input.nameIndex.get(nameKey);
  if (byName) {
    const product = input.productsById.get(byName);
    if (product) {
      return {
        kind: 'link',
        productId: product.id,
        touchProduct: productNeedsTouch(product, posBarcode, retailPrice),
        barcode: posBarcode,
        retailPrice,
      };
    }
  }

  if (posBarcode && barcodeOwner(posBarcode, input.barcodeReservedIndex)) {
    return {
      kind: 'create',
      barcode: null,
      retailPrice,
    };
  }

  return { kind: 'create', barcode: posBarcode, retailPrice };
}

function productNeedsTouch(
  product: CatalogProductRow,
  posBarcode: string | null,
  retailPrice: number | null
): boolean {
  const barcodeFill =
    posBarcode && !(product.barcode?.trim()) ? posBarcode : null;
  const priceFill =
    retailPrice != null && needsPriceFill(product.retailPrice) ? retailPrice : null;
  const regularFill =
    retailPrice != null && needsPriceFill(product.regularRetailPrice) ? retailPrice : null;
  return Boolean(barcodeFill || priceFill || regularFill);
}

function productSyncAction(input: {
  product: CatalogProductRow;
  posBarcode: string | null;
  retailPrice: number | null;
  barcodeReservedIndex: Map<string, string>;
}): CatalogSyncPlanAction {
  let barcodeToApply: string | null = null;
  if (input.posBarcode && !(input.product.barcode?.trim())) {
    const owner = barcodeOwner(input.posBarcode, input.barcodeReservedIndex, input.product.id);
    if (owner) {
      return { kind: 'conflict', reason: 'Barcode already assigned to another catalog item.' };
    }
    barcodeToApply = input.posBarcode;
  }
  const touch = productNeedsTouch(input.product, barcodeToApply ?? input.posBarcode, input.retailPrice);
  return {
    kind: 'link',
    productId: input.product.id,
    touchProduct: touch,
    barcode: barcodeToApply,
    retailPrice: input.retailPrice,
  };
}

function buildCatalogIndexes(products: CatalogProductRow[]): {
  productsById: Map<string, CatalogProductRow>;
  barcodeIndex: Map<string, string>;
  nameIndex: Map<string, string>;
} {
  const productsById = new Map<string, CatalogProductRow>();
  const barcodeIndex = new Map<string, string>();
  const nameIndex = new Map<string, string>();
  for (const product of products) {
    productsById.set(product.id, product);
    const bc = product.barcode?.trim();
    if (bc) barcodeIndex.set(bc, product.id);
    const key = exactNameKey(product.name);
    if (!nameIndex.has(key)) nameIndex.set(key, product.id);
  }
  return { productsById, barcodeIndex, nameIndex };
}

function buildBarcodeReservedIndex(
  activeBarcodeIndex: Map<string, string>,
  inactiveBarcodeRows: readonly { id: string; barcode: string | null }[]
): Map<string, string> {
  const reserved = new Map(activeBarcodeIndex);
  for (const row of inactiveBarcodeRows) {
    const bc = row.barcode?.trim();
    if (bc) reserved.set(bc, row.id);
  }
  return reserved;
}

function isBarcodeUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: string }).code === 'P2002'
  );
}

async function resolveAdapter(
  storeId: string,
  adapterOverride?: PosAdapter
): Promise<{ connectionId: string; adapter: PosAdapter }> {
  const connection = await getStoreSquareConnection(storeId);
  if (!connection || connection.status !== 'CONNECTED' || !connection.encryptedAccessToken) {
    throw new Error('Square is not connected for this store.');
  }
  if (adapterOverride) {
    return { connectionId: connection.id, adapter: adapterOverride };
  }
  const tokens = readConnectionTokens(connection);
  const adapter = createSquareAdapter({
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    storeId,
    resolveProduct: async () => null,
  });
  const refreshed = await adapter.refreshAccessToken();
  if (
    refreshed.accessToken !== tokens.accessToken ||
    refreshed.refreshToken !== tokens.refreshToken ||
    refreshed.expiresAt
  ) {
    await saveSquareTokens({
      storeId,
      accessToken: refreshed.accessToken,
      refreshToken: refreshed.refreshToken,
      expiresAt: refreshed.expiresAt,
      merchantId: connection.merchantId,
    });
  }
  return { connectionId: connection.id, adapter };
}

export async function syncPosCatalogForStore(input: {
  storeId: string;
  dryRun?: boolean;
  adapterOverride?: PosAdapter;
}): Promise<CatalogSyncResult> {
  const dryRun = input.dryRun === true;
  const { connectionId, adapter } = await resolveAdapter(input.storeId, input.adapterOverride);
  const catalog = await adapter.listCatalogItems();

  const [products, inactiveBarcodeRows, matches, departmentIds, storeDefaultPar] = await Promise.all([
    prisma.product.findMany({
      where: { catalogActive: true },
      select: {
        id: true,
        name: true,
        barcode: true,
        retailPrice: true,
        regularRetailPrice: true,
      },
    }),
    prisma.product.findMany({
      where: { catalogActive: false, barcode: { not: null } },
      select: { id: true, barcode: true },
    }),
    prisma.posItemMatch.findMany({
      where: { connectionId },
      select: { externalItemId: true, productId: true, externalName: true },
    }),
    loadDepartmentCodeMap(),
    prisma.storeSetting
      .findFirst({ orderBy: { updatedAt: 'desc' }, select: { defaultParCases: true } })
      .then((row) => row?.defaultParCases ?? 2),
  ]);

  const matchByExternal = new Map(matches.map((row) => [row.externalItemId, row]));
  const indexes = buildCatalogIndexes(products);
  const barcodeReservedIndex = buildBarcodeReservedIndex(indexes.barcodeIndex, inactiveBarcodeRows);

  let created = 0;
  let updated = 0;
  let alreadyLinked = 0;
  let skipped = 0;
  const conflicts: CatalogSyncConflict[] = [];

  const runCommit = !dryRun;

  for (const item of catalog) {
    const displayName = sanitizePlainText(item.name, 160) || item.externalItemId;
    const plan = planPosCatalogItemSync({
      item,
      matchByExternal,
      ...indexes,
      barcodeReservedIndex,
    });

    if (plan.kind === 'skip') {
      skipped += 1;
      continue;
    }

    if (plan.kind === 'conflict') {
      conflicts.push({
        externalItemId: item.externalItemId,
        name: displayName,
        barcode: preferPosBarcode(item),
        reason: plan.reason,
      });
      skipped += 1;
      continue;
    }

    if (plan.kind === 'create') {
      if (!runCommit) {
        created += 1;
        if (
          !plan.barcode &&
          preferPosBarcode(item) &&
          barcodeOwner(preferPosBarcode(item)!, barcodeReservedIndex)
        ) {
          conflicts.push({
            externalItemId: item.externalItemId,
            name: displayName,
            barcode: preferPosBarcode(item),
            reason: 'Barcode already assigned to another catalog item.',
          });
        }
        continue;
      }

      const name = sanitizePlainText(item.name, 160);
      if (!name) {
        skipped += 1;
        continue;
      }

      let barcode = plan.barcode;
      if (!barcode && preferPosBarcode(item)) {
        const candidate = preferPosBarcode(item)!;
        if (barcodeOwner(candidate, barcodeReservedIndex)) {
          conflicts.push({
            externalItemId: item.externalItemId,
            name: displayName,
            barcode: candidate,
            reason: 'Barcode already assigned to another catalog item.',
          });
        } else {
          barcode = candidate;
        }
      }

      const createData = {
        name,
        department: Department.PRODUCE,
        ...departmentIdColumns(Department.PRODUCE, departmentIds),
        unitType: UnitType.UNIT,
        catalogActive: true,
        barcode,
        ...(plan.retailPrice != null
          ? { retailPrice: plan.retailPrice, regularRetailPrice: plan.retailPrice }
          : {}),
        parCases: storeDefaultPar,
        casePackSize: 1,
        receivePackSize: 1,
        splitFactor: 1,
      };

      let product: {
        id: string;
        name: string;
        barcode: string | null;
        retailPrice: number | null;
        regularRetailPrice: number | null;
      };
      try {
        product = await prisma.product.create({
          data: createData,
          select: {
            id: true,
            name: true,
            barcode: true,
            retailPrice: true,
            regularRetailPrice: true,
          },
        });
      } catch (error) {
        if (isBarcodeUniqueViolation(error) && createData.barcode) {
          conflicts.push({
            externalItemId: item.externalItemId,
            name: displayName,
            barcode: createData.barcode,
            reason: 'Barcode already assigned to another catalog item.',
          });
          product = await prisma.product.create({
            data: { ...createData, barcode: null },
            select: {
              id: true,
              name: true,
              barcode: true,
              retailPrice: true,
              regularRetailPrice: true,
            },
          });
        } else {
          throw error;
        }
      }

      indexes.productsById.set(product.id, product);
      if (product.barcode?.trim()) {
        indexes.barcodeIndex.set(product.barcode.trim(), product.id);
        barcodeReservedIndex.set(product.barcode.trim(), product.id);
      }
      indexes.nameIndex.set(exactNameKey(product.name), product.id);

      await upsertPosMatch({
        connectionId,
        item,
        productId: product.id,
        matchByExternal,
      });
      created += 1;
      continue;
    }

    const touch = plan.touchProduct;
    const priorMatch = matchByExternal.get(item.externalItemId);
    const wasLinked = Boolean(priorMatch?.productId === plan.productId);

    if (runCommit && touch) {
      const product = indexes.productsById.get(plan.productId);
      if (product) {
        const data: Prisma.ProductUpdateInput = {};
        if (plan.barcode && !(product.barcode?.trim())) {
          data.barcode = plan.barcode;
        }
        if (plan.retailPrice != null && needsPriceFill(product.retailPrice)) {
          data.retailPrice = plan.retailPrice;
        }
        if (plan.retailPrice != null && needsPriceFill(product.regularRetailPrice)) {
          data.regularRetailPrice = plan.retailPrice;
        }
        if (Object.keys(data).length > 0) {
          try {
            const next = await prisma.product.update({
              where: { id: plan.productId },
              data,
              select: {
                id: true,
                name: true,
                barcode: true,
                retailPrice: true,
                regularRetailPrice: true,
              },
            });
            indexes.productsById.set(next.id, next);
            if (next.barcode?.trim()) indexes.barcodeIndex.set(next.barcode.trim(), next.id);
          } catch (error) {
            if (
              typeof error === 'object' &&
              error !== null &&
              'code' in error &&
              (error as { code?: string }).code === 'P2002'
            ) {
              conflicts.push({
                externalItemId: item.externalItemId,
                name: displayName,
                barcode: plan.barcode,
                reason: 'Barcode already assigned to another catalog item.',
              });
              skipped += 1;
              continue;
            }
            throw error;
          }
        }
      }
    }

    if (runCommit) {
      await upsertPosMatch({
        connectionId,
        item,
        productId: plan.productId,
        matchByExternal,
      });
    }

    if (wasLinked && !touch) {
      alreadyLinked += 1;
    } else {
      updated += 1;
    }
  }

  if (runCommit) {
    invalidateInventoryCaches();
  }

  return {
    dryRun,
    totalPosItems: catalog.length,
    created,
    updated,
    alreadyLinked,
    skipped,
    conflicts,
  };
}

async function upsertPosMatch(input: {
  connectionId: string;
  item: PosCatalogItem;
  productId: string;
  matchByExternal: Map<string, PosMatchRow>;
}): Promise<void> {
  const existing = input.matchByExternal.get(input.item.externalItemId);
  const externalName = existing
    ? pickExternalName({
        incoming: input.item.name,
        existing: existing.externalName,
        externalItemId: input.item.externalItemId,
      })
    : input.item.name;

  await prisma.posItemMatch.upsert({
    where: {
      connectionId_externalItemId: {
        connectionId: input.connectionId,
        externalItemId: input.item.externalItemId,
      },
    },
    create: {
      connectionId: input.connectionId,
      externalItemId: input.item.externalItemId,
      externalName,
      externalSku: input.item.sku,
      productId: input.productId,
    },
    update: {
      externalName,
      externalSku: input.item.sku,
      productId: input.productId,
    },
  });

  input.matchByExternal.set(input.item.externalItemId, {
    externalItemId: input.item.externalItemId,
    productId: input.productId,
    externalName,
  });
}