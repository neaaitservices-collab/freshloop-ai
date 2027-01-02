import { UnitType } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import type { PosAdapter, PosCatalogItem } from '@/lib/domains/pos/adapter';
import {
  getStoreSquareConnection,
  readConnectionTokens,
  saveSquareTokens,
} from '@/lib/domains/pos/connections';
import { pickExternalName } from '@/lib/domains/pos/externalName';
import { planPosCatalogItemSync } from '@/lib/domains/pos/catalogSync';
import { POS_NAME_SUGGEST_THRESHOLD, rankCatalogNameSuggestions } from '@/lib/domains/pos/nameSuggest';
import { createSquareAdapter } from '@/lib/domains/pos/square/adapter';
import { getDefaultParCasesForStore } from '@/lib/domains/stores/storeSettingsForStore';
import { mapSquareCategoryToDepartment } from '@/lib/domains/pos/squareCategoryDepartment';
import {
  loadDepartmentWriteRefs,
  planDepartmentWrite,
} from '@/lib/domains/inventory/departmentWrite';
import { invalidateInventoryCaches } from '@/lib/domains/inventory/inventoryCache';
import { syncSquareConnectionForStore } from '@/lib/domains/pos/syncSquare';
import { POS_INITIAL_SYNC_WINDOW_MS } from '@/lib/domains/pos/syncWindow';
import { logServerError } from '@/lib/domains/ai/apiError';
import { sanitizePlainText } from '@/lib/security/sanitize';
import { isMissingPosItemMatchBundleColumn } from '@/lib/domains/pos/posItemMatchBundle';

export const POS_CATALOG_BULK_CREATE_LIMIT = 500;

export type PosCatalogBulkCreateMode = 'import_all' | 'create_unmatched';

export type BulkCreateBarcodeConflict = {
  externalItemId: string;
  name: string;
  barcode: string | null;
};

export type PosCatalogBulkCreateResult = {
  success: true;
  mode: PosCatalogBulkCreateMode;
  dryRun: boolean;
  created: number;
  skippedSuggested: number;
  skippedLinked: number;
  skippedNoName: number;
  departmentFromCategory: number;
  departmentFallback: number;
  fallbackDepartment: string;
  barcodeConflicts: BulkCreateBarcodeConflict[];
  activeProductsBefore: number;
  remaining?: number;
  backfill?:
    | { ok: true; posted: number; alreadyPosted: number; skippedUnmatched: number; refunds: number; failed: number }
    | { ok: false; error: string };
  itemErrors?: { externalItemId: string; message: string }[];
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
  bundleId?: string | null;
  externalName: string | null;
};

export type BulkCreateEligibility =
  | { kind: 'skippedNoName' }
  | { kind: 'skippedLinked' }
  | { kind: 'skippedAutoLink' }
  | { kind: 'skippedSuggested' }
  | { kind: 'skippedConflict' }
  | {
      kind: 'eligible';
      name: string;
      barcode: string | null;
      retailPrice: number | null;
      department: string;
      departmentFromCategory: boolean;
      barcodeConflict: boolean;
    };

function trimBarcode(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim().slice(0, 64);
  return trimmed || null;
}

function preferPosBarcode(item: PosCatalogItem): string | null {
  return trimBarcode(item.barcode) ?? trimBarcode(item.sku);
}

function exactNameKey(name: string): string {
  return name.trim().toLowerCase();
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

async function resolveSquareCatalogAdapter(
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

function barcodeOwner(
  barcode: string,
  barcodeReservedIndex: Map<string, string>
): string | null {
  return barcodeReservedIndex.get(barcode) ?? null;
}

export function evaluatePosCatalogBulkCreateItem(input: {
  item: PosCatalogItem;
  mode: PosCatalogBulkCreateMode;
  fallbackDepartment: string;
  matchByExternal: Map<string, PosMatchRow>;
  productsById: Map<string, CatalogProductRow>;
  barcodeIndex: Map<string, string>;
  barcodeReservedIndex: Map<string, string>;
  nameIndex: Map<string, string>;
  catalogNames: { id: string; name: string }[];
}): BulkCreateEligibility {
  const sanitizedName = sanitizePlainText(input.item.name, 160);
  if (!sanitizedName) {
    return { kind: 'skippedNoName' };
  }

  const existingMatch = input.matchByExternal.get(input.item.externalItemId);
  if (existingMatch?.productId || existingMatch?.bundleId) {
    return { kind: 'skippedLinked' };
  }

  const plan = planPosCatalogItemSync({
    item: input.item,
    matchByExternal: input.matchByExternal,
    productsById: input.productsById,
    barcodeIndex: input.barcodeIndex,
    barcodeReservedIndex: input.barcodeReservedIndex,
    nameIndex: input.nameIndex,
  });

  if (plan.kind === 'skip') {
    return { kind: 'skippedNoName' };
  }
  if (plan.kind === 'link') {
    return { kind: 'skippedAutoLink' };
  }
  if (plan.kind === 'conflict') {
    return { kind: 'skippedConflict' };
  }

  if (input.mode === 'create_unmatched') {
    const label = sanitizedName;
    const suggestions = rankCatalogNameSuggestions({
      posName: label,
      catalog: input.catalogNames,
    });
    if (suggestions.length > 0 && suggestions[0]!.score >= POS_NAME_SUGGEST_THRESHOLD) {
      return { kind: 'skippedSuggested' };
    }
  }

  const posBarcode = preferPosBarcode(input.item);
  const reservedConflict =
    plan.barcode === null &&
    Boolean(posBarcode && barcodeOwner(posBarcode, input.barcodeReservedIndex));
  const mapped = mapSquareCategoryToDepartment(input.item.categoryName);
  const department = mapped ? String(mapped) : input.fallbackDepartment;

  const retailPrice =
    plan.retailPrice != null && plan.retailPrice > 0 ? plan.retailPrice : null;

  return {
    kind: 'eligible',
    name: sanitizedName,
    barcode: plan.barcode,
    retailPrice,
    department,
    departmentFromCategory: mapped != null,
    barcodeConflict: reservedConflict,
  };
}

export async function bulkCreatePosCatalogForStore(input: {
  storeId: string;
  staffId: string;
  mode: PosCatalogBulkCreateMode;
  fallbackDepartment?: string;
  dryRun?: boolean;
  adapterOverride?: PosAdapter;
}): Promise<PosCatalogBulkCreateResult> {
  const dryRun = input.dryRun === true;
  const fallbackDepartment = input.fallbackDepartment ?? 'UNCATEGORIZED';
  const { connectionId, adapter } = await resolveSquareCatalogAdapter(
    input.storeId,
    input.adapterOverride
  );
  const catalog = await adapter.listCatalogItems();

  const activeProductsBefore = await prisma.product.count({
    where: { catalogActive: true, mergedIntoId: null },
  });

  if (input.mode === 'import_all' && activeProductsBefore > 0) {
    throw new Error('Catalog is not empty. Use Create all unmatched.');
  }

  const [products, inactiveBarcodeRows, matches] = await Promise.all([
    prisma.product.findMany({
      where: { catalogActive: true, mergedIntoId: null },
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
    loadBulkCreatePosMatches(connectionId),
  ]);

  const matchByExternal = new Map(matches.map((row) => [row.externalItemId, row]));
  const indexes = buildCatalogIndexes(products);
  const barcodeReservedIndex = buildBarcodeReservedIndex(indexes.barcodeIndex, inactiveBarcodeRows);
  const catalogNames = products.map((row) => ({ id: row.id, name: row.name }));

  const storeDefaultPar = await getDefaultParCasesForStore(input.storeId);

  let skippedSuggested = 0;
  let skippedLinked = 0;
  let skippedNoName = 0;
  let departmentFromCategory = 0;
  let departmentFallback = 0;
  const barcodeConflicts: BulkCreateBarcodeConflict[] = [];
  const eligible: {
    item: PosCatalogItem;
    evaluation: Extract<BulkCreateEligibility, { kind: 'eligible' }>;
  }[] = [];

  for (const item of catalog) {
    const evaluation = evaluatePosCatalogBulkCreateItem({
      item,
      mode: input.mode,
      fallbackDepartment,
      matchByExternal,
      productsById: indexes.productsById,
      barcodeIndex: indexes.barcodeIndex,
      barcodeReservedIndex,
      nameIndex: indexes.nameIndex,
      catalogNames,
    });

    switch (evaluation.kind) {
      case 'skippedNoName':
        skippedNoName += 1;
        break;
      case 'skippedLinked':
        skippedLinked += 1;
        break;
      case 'skippedAutoLink':
        skippedLinked += 1;
        break;
      case 'skippedSuggested':
        skippedSuggested += 1;
        break;
      case 'skippedConflict':
        skippedNoName += 1;
        break;
      case 'eligible':
        if (evaluation.barcodeConflict) {
          barcodeConflicts.push({
            externalItemId: item.externalItemId,
            name: evaluation.name,
            barcode: preferPosBarcode(item),
          });
        }
        eligible.push({ item, evaluation });
        break;
      default:
        break;
    }
  }

  const toCreate = eligible.slice(0, POS_CATALOG_BULK_CREATE_LIMIT);
  const remaining =
    eligible.length > POS_CATALOG_BULK_CREATE_LIMIT
      ? eligible.length - POS_CATALOG_BULK_CREATE_LIMIT
      : undefined;

  if (dryRun) {
    for (const row of toCreate) {
      if (row.evaluation.departmentFromCategory) departmentFromCategory += 1;
      else departmentFallback += 1;
    }
    return {
      success: true,
      mode: input.mode,
      dryRun: true,
      created: toCreate.length,
      skippedSuggested,
      skippedLinked,
      skippedNoName,
      departmentFromCategory,
      departmentFallback,
      fallbackDepartment,
      barcodeConflicts: barcodeConflicts.filter((row) =>
        toCreate.some((entry) => entry.item.externalItemId === row.externalItemId)
      ),
      activeProductsBefore,
      remaining,
    };
  }

  const departmentRefs = await loadDepartmentWriteRefs(prisma);
  let created = 0;
  const itemErrors: { externalItemId: string; message: string }[] = [];

  for (const row of toCreate) {
    if (row.evaluation.departmentFromCategory) departmentFromCategory += 1;
    else departmentFallback += 1;

    try {
      await prisma.$transaction(async (tx) => {
        const deptPlan = planDepartmentWrite(row.evaluation.department, departmentRefs);
        const product = await tx.product.create({
          data: {
            name: row.evaluation.name,
            barcode: row.evaluation.barcode,
            retailPrice: row.evaluation.retailPrice,
            regularRetailPrice: row.evaluation.retailPrice,
            department: deptPlan.department,
            departmentId: deptPlan.departmentId,
            unitType: UnitType.UNIT,
            catalogActive: true,
            parCases: storeDefaultPar,
            casePackSize: 1,
            receivePackSize: 1,
            splitFactor: 1,
          },
          select: { id: true, barcode: true, name: true },
        });

        const existing = matchByExternal.get(row.item.externalItemId);
        const externalName = existing
          ? pickExternalName({
              incoming: row.item.name,
              existing: existing.externalName,
              externalItemId: row.item.externalItemId,
            })
          : row.item.name;

        await tx.posItemMatch.upsert({
          where: {
            connectionId_externalItemId: {
              connectionId,
              externalItemId: row.item.externalItemId,
            },
          },
          create: {
            connectionId,
            externalItemId: row.item.externalItemId,
            externalName,
            externalSku: row.item.sku,
            productId: product.id,
          },
          update: {
            externalName,
            externalSku: row.item.sku,
            productId: product.id,
          },
          select: { id: true },
        });

        matchByExternal.set(row.item.externalItemId, {
          externalItemId: row.item.externalItemId,
          productId: product.id,
          externalName,
        });

        indexes.productsById.set(product.id, {
          id: product.id,
          name: product.name,
          barcode: product.barcode,
          retailPrice: row.evaluation.retailPrice,
          regularRetailPrice: row.evaluation.retailPrice,
        });
        if (product.barcode?.trim()) {
          indexes.barcodeIndex.set(product.barcode.trim(), product.id);
          barcodeReservedIndex.set(product.barcode.trim(), product.id);
        }
      });
      created += 1;
    } catch (error) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        (error as { code?: string }).code === 'P2002' &&
        row.evaluation.barcode
      ) {
        try {
          await prisma.$transaction(async (tx) => {
            const retryRefs = await loadDepartmentWriteRefs(tx);
            const retryDept = planDepartmentWrite(row.evaluation.department, retryRefs);
            const product = await tx.product.create({
              data: {
                name: row.evaluation.name,
                barcode: null,
                retailPrice: row.evaluation.retailPrice,
                regularRetailPrice: row.evaluation.retailPrice,
                department: retryDept.department,
                departmentId: retryDept.departmentId,
                unitType: UnitType.UNIT,
                catalogActive: true,
                parCases: storeDefaultPar,
                casePackSize: 1,
                receivePackSize: 1,
                splitFactor: 1,
              },
              select: { id: true, name: true, barcode: true },
            });
            const existing = matchByExternal.get(row.item.externalItemId);
            const externalName = existing
              ? pickExternalName({
                  incoming: row.item.name,
                  existing: existing.externalName,
                  externalItemId: row.item.externalItemId,
                })
              : row.item.name;
            await tx.posItemMatch.upsert({
              where: {
                connectionId_externalItemId: {
                  connectionId,
                  externalItemId: row.item.externalItemId,
                },
              },
              create: {
                connectionId,
                externalItemId: row.item.externalItemId,
                externalName,
                externalSku: row.item.sku,
                productId: product.id,
              },
              update: {
                externalName,
                externalSku: row.item.sku,
                productId: product.id,
              },
              select: { id: true },
            });
          });
          if (!barcodeConflicts.some((c) => c.externalItemId === row.item.externalItemId)) {
            barcodeConflicts.push({
              externalItemId: row.item.externalItemId,
              name: row.evaluation.name,
              barcode: row.evaluation.barcode,
            });
          }
          created += 1;
        } catch (retryError) {
          itemErrors.push({
            externalItemId: row.item.externalItemId,
            message: retryError instanceof Error ? retryError.message : 'Create failed.',
          });
        }
      } else {
        itemErrors.push({
          externalItemId: row.item.externalItemId,
          message: error instanceof Error ? error.message : 'Create failed.',
        });
      }
    }
  }

  if (created > 0) {
    invalidateInventoryCaches();
  }

  let backfill: PosCatalogBulkCreateResult['backfill'];
  if (created > 0) {
    try {
      const syncResult = await syncSquareConnectionForStore({
        storeId: input.storeId,
        staffId: input.staffId,
        sinceOverride: new Date(Date.now() - POS_INITIAL_SYNC_WINDOW_MS),
        advanceCursor: false,
      });
      backfill = {
        ok: true,
        posted: syncResult.posted,
        alreadyPosted: syncResult.alreadyPosted,
        skippedUnmatched: syncResult.skippedUnmatched,
        refunds: syncResult.refunds,
        failed: syncResult.failed.length,
      };
    } catch (error) {
      logServerError('bulkCreatePosCatalog.backfill', error, {
        storeId: input.storeId,
        connectionId,
      });
      backfill = {
        ok: false,
        error: 'Backfill did not run; it will retry on the next sync.',
      };
    }
  }

  return {
    success: true,
    mode: input.mode,
    dryRun: false,
    created,
    skippedSuggested,
    skippedLinked,
    skippedNoName,
    departmentFromCategory,
    departmentFallback,
    fallbackDepartment,
    barcodeConflicts,
    activeProductsBefore,
    remaining,
    backfill,
    ...(itemErrors.length > 0 ? { itemErrors } : {}),
  };
}

async function loadBulkCreatePosMatches(connectionId: string): Promise<PosMatchRow[]> {
  try {
    return await prisma.posItemMatch.findMany({
      where: { connectionId },
      select: { externalItemId: true, productId: true, bundleId: true, externalName: true },
    });
  } catch (error) {
    if (!isMissingPosItemMatchBundleColumn(error)) throw error;
    return prisma.posItemMatch.findMany({
      where: { connectionId },
      select: { externalItemId: true, productId: true, externalName: true },
    });
  }
}