import { InventoryLocation, Prisma, type Role } from '@prisma/client';
import { canonicalDepartmentCode } from '@/lib/domains/inventory/inventoryCatalog';
import { invalidateInventoryCaches } from '@/lib/domains/inventory/inventoryCache';
import {
  CATALOG_MERGE_REF_PREFIX,
  getMovingAverageCost,
  prisma,
  transferOnHandForCatalogMerge,
  type prisma as prismaClient,
} from '@/lib/domains/inventory/ledger';
import { readLocationOnHand } from '@/lib/domains/inventory/lots';
import { catalogMergeUnitCostForStore } from '@/lib/domains/inventory/storeMovingAverageCost';
import { listStoresForCatalogWrite } from '@/lib/domains/stores/operationalAdminStoreScope';
import { readScopedLocationOnHand } from '@/lib/domains/stores/operationalWriteStoreScope';
import { isIndexedAutoPriceChange } from '@/lib/domains/catalog/supplierActivityMergeDedupe';

export type MergeTableCounts = Record<string, number>;

export class MergeProductsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MergeProductsError';
  }
}

const MERGE_ROLES = new Set<Role>(['ADMIN', 'STORE_MANAGER', 'INVENTORY_MANAGER']);

function assertMergeRole(role: Role): void {
  if (!MERGE_ROLES.has(role)) {
    throw new MergeProductsError('Only an admin or store manager can merge catalog products.');
  }
}

type DbClient = typeof prismaClient;

const CONSOL_TX = { maxWait: 15_000, timeout: 45_000 } as const;

const CONSOL_LOCATIONS: InventoryLocation[] = [
  InventoryLocation.Retail_Floor,
  InventoryLocation.Kitchen_Prep,
  InventoryLocation.Deli_Grab_N_Go,
  InventoryLocation.Main_Storage,
];

const LEDGER_SKIP_STOCK_TABLES = new Set(['inventory_lots', 'Inventory_Transactions']);

const mergeProductSelect = {
  id: true,
  name: true,
  unitType: true,
  barcode: true,
  pluCode: true,
  shelfLifeDays: true,
  shelfLifeSetAt: true,
  supplier: true,
  mergedIntoId: true,
  catalogActive: true,
} as const;

type MergeProductSnapshot = Prisma.ProductGetPayload<{ select: typeof mergeProductSelect }>;

export type CatalogProductPairArchiveStyle = 'lineage' | 'catalog_only';

export type ExecuteCatalogProductPairMergeOptions = {
  archiveStyle: CatalogProductPairArchiveStyle;
  postLedger?: {
    staffId: string;
    primaryName: string;
    sourceName: string;
    unitCost: number;
  };
  onBeforeFinalize?: (tx: Prisma.TransactionClient) => Promise<void>;
};

export type CatalogProductPairMergeResult = {
  moved: MergeTableCounts;
  droppedLinks: number;
  unitsMoved: number;
};

/** Reassign lots, stock, barcodes, references, and archive the loser in one transaction. */
export async function executeCatalogProductPairMerge(
  tx: Prisma.TransactionClient,
  source: MergeProductSnapshot,
  target: MergeProductSnapshot,
  options: ExecuteCatalogProductPairMergeOptions
): Promise<CatalogProductPairMergeResult> {
  const moved: MergeTableCounts = {};
  const bump = (table: string, count: number) => {
    if (count > 0) moved[table] = (moved[table] ?? 0) + count;
  };

  let droppedLinks = 0;
  let unitsMoved = 0;
  const skipStockRelink = Boolean(options.postLedger);

  const tables: Array<{
    key: string;
    run: () => Promise<number>;
  }> = [
    {
      key: 'inventory_lots',
      run: async () => {
        const result = await tx.inventoryLot.updateMany({
          where: { productId: source.id },
          data: { productId: target.id },
        });
        return result.count;
      },
    },
    {
      key: 'Inventory_Transactions',
      run: async () => {
        const result = await tx.inventoryTransaction.updateMany({
          where: { productId: source.id },
          data: { productId: target.id },
        });
        return result.count;
      },
    },
    {
      key: 'markdown_events',
      run: async () => {
        const result = await tx.markdownEvent.updateMany({
          where: { productId: source.id },
          data: { productId: target.id },
        });
        return result.count;
      },
    },
    {
      key: 'floor_bundle_promos',
      run: async () => {
        const result = await tx.floorBundlePromo.updateMany({
          where: { productId: source.id },
          data: { productId: target.id },
        });
        return result.count;
      },
    },
    {
      key: 'price_variance_logs',
      run: async () => {
        const result = await tx.priceVarianceLog.updateMany({
          where: { productId: source.id },
          data: { productId: target.id },
        });
        return result.count;
      },
    },
    {
      key: 'supplier_activities',
      run: async () => {
        const sourceRows = await tx.supplierActivity.findMany({
          where: { productId: source.id },
          select: {
            id: true,
            supplierId: true,
            productId: true,
            vendorInvoiceId: true,
            type: true,
            source: true,
            note: true,
            storeId: true,
          },
        });
        let movedCount = 0;
        for (const row of sourceRows) {
          if (isIndexedAutoPriceChange(row) && row.vendorInvoiceId !== null) {
            const clash = await tx.supplierActivity.findFirst({
              where: {
                supplierId: row.supplierId,
                productId: target.id,
                vendorInvoiceId: row.vendorInvoiceId,
                type: 'PRICE_CHANGE',
                source: 'AUTO',
                note: null,
                storeId: row.storeId,
              },
              select: { id: true },
            });
            if (clash) {
              await tx.supplierActivity.delete({ where: { id: row.id } });
              droppedLinks += 1;
              continue;
            }
          }
          await tx.supplierActivity.update({
            where: { id: row.id },
            data: { productId: target.id },
          });
          movedCount += 1;
        }
        return movedCount;
      },
    },
    {
      key: 'supplier_price_list_lines',
      run: async () => {
        const result = await tx.supplierPriceListLine.updateMany({
          where: { productId: source.id },
          data: { productId: target.id },
        });
        return result.count;
      },
    },
    {
      key: 'inventory_items',
      run: async () => {
        const result = await tx.inventoryItem.updateMany({
          where: { productId: source.id },
          data: { productId: target.id },
        });
        return result.count;
      },
    },
    {
      key: 'count_lines',
      run: async () => {
        const sourceLines = await tx.countLine.findMany({
          where: { productId: source.id },
          select: { id: true, sessionId: true, location: true },
        });
        let movedCount = 0;
        for (const line of sourceLines) {
          const clash = await tx.countLine.findFirst({
            where: {
              sessionId: line.sessionId,
              productId: target.id,
              location: line.location,
            },
            select: { id: true },
          });
          if (clash) {
            await tx.countLine.delete({ where: { id: line.id } });
            droppedLinks += 1;
          } else {
            await tx.countLine.update({
              where: { id: line.id },
              data: { productId: target.id },
            });
            movedCount += 1;
          }
        }
        return movedCount;
      },
    },
    {
      key: 'recipe_boms',
      run: async () => {
        const sourceLines = await tx.recipeBOM.findMany({
          where: { ingredientProductId: source.id },
          select: { id: true, recipeId: true },
        });
        let movedCount = 0;
        for (const line of sourceLines) {
          const clash = await tx.recipeBOM.findFirst({
            where: {
              recipeId: line.recipeId,
              ingredientProductId: target.id,
            },
            select: { id: true },
          });
          if (clash) {
            await tx.recipeBOM.delete({ where: { id: line.id } });
            droppedLinks += 1;
          } else {
            await tx.recipeBOM.update({
              where: { id: line.id },
              data: { ingredientProductId: target.id },
            });
            movedCount += 1;
          }
        }
        return movedCount;
      },
    },
    {
      key: 'recipes',
      run: async () => {
        const result = await tx.recipe.updateMany({
          where: { outputProductId: source.id },
          data: { outputProductId: target.id },
        });
        return result.count;
      },
    },
    {
      key: 'manufacturing_operations',
      run: async () => {
        const result = await tx.manufacturingOperation.updateMany({
          where: { outputProductId: source.id },
          data: { outputProductId: target.id },
        });
        return result.count;
      },
    },
    {
      key: 'receiving_deliveries',
      run: async () => {
        const byProduct = await tx.receivingDelivery.updateMany({
          where: { productId: source.id },
          data: { productId: target.id },
        });
        const byCatalog = await tx.receivingDelivery.updateMany({
          where: { catalogProductId: source.id },
          data: { catalogProductId: target.id },
        });
        return byProduct.count + byCatalog.count;
      },
    },
  ];

  for (const table of tables) {
    if (skipStockRelink && LEDGER_SKIP_STOCK_TABLES.has(table.key)) continue;
    bump(table.key, await table.run());
  }

  const sourceMatches = await tx.posItemMatch.findMany({
    where: { productId: source.id },
    select: { id: true, connectionId: true, externalItemId: true },
  });
  let posMoved = 0;
  for (const match of sourceMatches) {
    const clash = await tx.posItemMatch.findFirst({
      where: {
        connectionId: match.connectionId,
        externalItemId: match.externalItemId,
        productId: target.id,
      },
      select: { id: true },
    });
    if (clash) {
      await tx.posItemMatch.delete({ where: { id: match.id }, select: { id: true } });
      droppedLinks += 1;
    } else {
      await tx.posItemMatch.update({
        where: { id: match.id },
        data: { productId: target.id },
        select: { id: true },
      });
      posMoved += 1;
    }
  }
  bump('pos_item_matches', posMoved);

  const sourceSupplierMatches = await tx.supplierProductMatch.findMany({
    where: { productId: source.id },
    select: { id: true, supplierId: true, matchType: true, matchKey: true },
  });
  let supplierMoved = 0;
  for (const link of sourceSupplierMatches) {
    const clash = await tx.supplierProductMatch.findFirst({
      where: {
        supplierId: link.supplierId,
        matchType: link.matchType,
        matchKey: link.matchKey,
        productId: target.id,
      },
      select: { id: true },
    });
    if (clash) {
      await tx.supplierProductMatch.delete({ where: { id: link.id } });
      droppedLinks += 1;
    } else {
      await tx.supplierProductMatch.update({
        where: { id: link.id },
        data: { productId: target.id },
      });
      supplierMoved += 1;
    }
  }
  bump('supplier_product_matches', supplierMoved);

  const sourceBundleItems = await tx.bundleItem.findMany({
    where: { productId: source.id },
    select: { id: true, bundleId: true },
  });
  let bundleMoved = 0;
  for (const item of sourceBundleItems) {
    const clash = await tx.bundleItem.findFirst({
      where: { bundleId: item.bundleId, productId: target.id },
      select: { id: true },
    });
    if (clash) {
      await tx.bundleItem.delete({ where: { id: item.id } });
      droppedLinks += 1;
    } else {
      await tx.bundleItem.update({
        where: { id: item.id },
        data: { productId: target.id },
      });
      bundleMoved += 1;
    }
  }
  bump('bundle_items', bundleMoved);

  const posMappings = await tx.pOSMapping.updateMany({
    where: { productId: source.id },
    data: { productId: target.id },
  });
  bump('pos_mappings', posMappings.count);

  const poEmails = await tx.purchaseOrderEmail.findMany({
    where: { productIds: { has: source.id } },
    select: { id: true, productIds: true },
  });
  let poUpdated = 0;
  for (const row of poEmails) {
    const next = row.productIds.map((id) => (id === source.id ? target.id : id));
    const deduped = [...new Set(next)];
    await tx.purchaseOrderEmail.update({
      where: { id: row.id },
      data: { productIds: deduped },
      select: { id: true },
    });
    poUpdated += 1;
  }
  bump('purchase_order_emails', poUpdated);

  if (options.postLedger) {
    const { staffId, primaryName, sourceName, unitCost } = options.postLedger;
    const catalogStores = await listStoresForCatalogWrite(tx);
    for (const location of CONSOL_LOCATIONS) {
      if (catalogStores.length === 0) {
        const referenceId = catalogMergeReferenceId(target.id, source.id, location);
        const alreadyMoved = await tx.inventoryTransaction.findFirst({
          where: { referenceId },
          select: { id: true },
        });
        if (alreadyMoved) continue;

        const qty = await readLocationOnHand(tx, source.id, location);
        if (!(qty > 0.0001)) continue;

        await transferOnHandForCatalogMerge(tx, {
          staffId,
          sourceProductId: source.id,
          primaryProductId: target.id,
          sourceName,
          primaryName,
          location,
          qty,
          unitCost,
          referenceId,
        });

        unitsMoved = Number((unitsMoved + qty).toFixed(4));
        continue;
      }

      for (const { storeId, scope } of catalogStores) {
        const referenceId = `${catalogMergeReferenceId(target.id, source.id, location)}:${storeId}`;
        const alreadyMoved = await tx.inventoryTransaction.findFirst({
          where: { referenceId },
          select: { id: true },
        });
        if (alreadyMoved) continue;

        const qty = await readScopedLocationOnHand(tx, source.id, location, scope);
        if (!(qty > 0.0001)) continue;

        const sourceCost = await tx.product.findUnique({
          where: { id: source.id },
          select: { standardCost: true },
        });
        const storeUnitCost = await catalogMergeUnitCostForStore(
          source.id,
          sourceCost?.standardCost ?? null,
          scope,
          tx
        );
        await transferOnHandForCatalogMerge(tx, {
          staffId,
          sourceProductId: source.id,
          primaryProductId: target.id,
          sourceName,
          primaryName,
          location,
          qty,
          unitCost: storeUnitCost,
          referenceId,
          storeScope: scope,
          storeId,
        });

        unitsMoved = Number((unitsMoved + qty).toFixed(4));
      }
    }
  }

  await options.onBeforeFinalize?.(tx);

  const copyBarcode =
    !target.barcode?.trim() && Boolean(source.barcode?.trim()) ? source.barcode!.trim() : null;

  const targetPatch: Prisma.ProductUpdateInput = {};
  if (copyBarcode) {
    targetPatch.barcode = copyBarcode;
  }
  if (!target.pluCode?.trim() && source.pluCode?.trim()) {
    targetPatch.pluCode = source.pluCode.trim();
  }
  if (!target.shelfLifeSetAt && source.shelfLifeSetAt) {
    targetPatch.shelfLifeSetAt = source.shelfLifeSetAt;
    targetPatch.shelfLifeDays = source.shelfLifeDays;
  }
  if (!target.supplier?.trim() && source.supplier?.trim()) {
    targetPatch.supplier = source.supplier.trim();
  }

  if (copyBarcode) {
    await tx.product.update({
      where: { id: source.id },
      data: { barcode: null },
    });
  }

  if (Object.keys(targetPatch).length > 0) {
    await tx.product.update({
      where: { id: target.id },
      data: targetPatch,
    });
  }

  const archiveData =
    options.archiveStyle === 'lineage'
      ? { catalogActive: false, mergedIntoId: target.id, mergedAt: new Date() }
      : { catalogActive: false };

  await tx.product.update({
    where: { id: source.id },
    data: archiveData,
  });

  return { moved, droppedLinks, unitsMoved };
}

export type MergeCatalogProductsOptions = {
  onBeforeFinalize?: (tx: Prisma.TransactionClient) => Promise<void>;
};

export async function mergeCatalogProducts(
  db: DbClient,
  input: {
    sourceProductId: string;
    targetProductId: string;
    actorRole: Role;
  },
  options?: MergeCatalogProductsOptions
): Promise<{ moved: MergeTableCounts; droppedLinks: number }> {
  assertMergeRole(input.actorRole);
  if (input.sourceProductId === input.targetProductId) {
    throw new MergeProductsError('Cannot merge a product into itself.');
  }

  let moved: MergeTableCounts = {};
  let droppedLinks = 0;

  await db.$transaction(async (tx) => {
    const [source, target] = await Promise.all([
      tx.product.findUnique({
        where: { id: input.sourceProductId },
        select: mergeProductSelect,
      }),
      tx.product.findUnique({
        where: { id: input.targetProductId },
        select: mergeProductSelect,
      }),
    ]);

    if (!source || !target) {
      throw new MergeProductsError('Source or target product was not found.');
    }
    if (source.mergedIntoId) {
      throw new MergeProductsError('This product was already merged into another SKU.');
    }
    if (target.mergedIntoId) {
      throw new MergeProductsError('Cannot merge into a product that was already merged away.');
    }
    if (!target.catalogActive) {
      throw new MergeProductsError('Cannot merge into an inactive catalog product.');
    }
    if (source.unitType !== target.unitType) {
      throw new MergeProductsError(
        'These products use different units. Merge only matching unit types.'
      );
    }

    const result = await executeCatalogProductPairMerge(tx, source, target, {
      archiveStyle: 'lineage',
      onBeforeFinalize: options?.onBeforeFinalize,
    });
    moved = result.moved;
    droppedLinks = result.droppedLinks;
  });

  return { moved, droppedLinks };
}

export function catalogMergeReferenceId(
  primaryId: string,
  sourceId: string,
  location: InventoryLocation
): string {
  return `${CATALOG_MERGE_REF_PREFIX}${primaryId}:${sourceId}:${location}`;
}

async function lockCatalogMergeProducts(tx: Prisma.TransactionClient, ids: string[]): Promise<void> {
  const unique = [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
  if (unique.length === 0) return;
  await tx.$queryRaw(Prisma.sql`SELECT id FROM products WHERE id IN (${Prisma.join(unique)}) FOR UPDATE`);
}

async function assertCatalogConsolidateAllowed(primaryId: string, sourceIds: string[]) {
  const ids = [primaryId, ...sourceIds];
  const products = await prisma.product.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true, isManufactured: true, department: true },
  });
  if (products.length !== ids.length) {
    throw new Error('One or more products were not found.');
  }
  if (products.some((p) => p.isManufactured)) {
    throw new Error('Manufactured SKUs cannot be consolidated.');
  }
  const primary = products.find((p) => p.id === primaryId);
  if (!primary) throw new Error('Primary product not found.');
  const dept = canonicalDepartmentCode(primary.department);
  if (products.some((p) => canonicalDepartmentCode(p.department) !== dept)) {
    throw new Error('Consolidation group must share the same department.');
  }
}

async function resolveCatalogMergeUnitCost(productId: string, fallback: number | null): Promise<number> {
  try {
    const mac = await getMovingAverageCost(productId);
    if (mac > 0) return Number(mac.toFixed(4));
  } catch {
    /* use fallback */
  }
  if (fallback && fallback > 0) return Number(fallback.toFixed(4));
  return 0;
}

/** Move on-hand qty to the primary SKU via ledger transfer rows; archive duplicates. */
export async function mergeCatalogSkusWithLedger(input: {
  primaryId: string;
  mergeProductIds: string[];
  staffId: string;
}): Promise<{ primaryId: string; mergedIds: string[]; unitsMoved: number }> {
  const primaryId = input.primaryId.trim();
  const mergeProductIds = [...new Set(input.mergeProductIds.map((id) => id.trim()).filter(Boolean))].filter(
    (id) => id !== primaryId
  );
  if (mergeProductIds.length === 0) {
    throw new Error('Select at least one duplicate SKU to combine with the primary.');
  }

  await assertCatalogConsolidateAllowed(primaryId, mergeProductIds);

  const sources = await prisma.product.findMany({
    where: { id: { in: mergeProductIds } },
    select: { ...mergeProductSelect, standardCost: true },
  });
  if (sources.length !== mergeProductIds.length) {
    throw new Error('One or more duplicate SKUs were not found.');
  }
  const sourceById = new Map(sources.map((row) => [row.id, row]));
  const orderedSources = mergeProductIds.map((id) => {
    const row = sourceById.get(id);
    if (!row) throw new Error('One or more duplicate SKUs were not found.');
    return row;
  });

  const actor = input.staffId.trim() || 'staff-admin';
  let unitsMoved = 0;

  await prisma.$transaction(async (tx) => {
    await lockCatalogMergeProducts(tx, [primaryId, ...mergeProductIds]);

    for (const source of orderedSources) {
      const primary = await tx.product.findUniqueOrThrow({
        where: { id: primaryId },
        select: mergeProductSelect,
      });
      const unitCost = await resolveCatalogMergeUnitCost(source.id, source.standardCost);
      const pair = await executeCatalogProductPairMerge(tx, source, primary, {
        archiveStyle: 'catalog_only',
        postLedger: {
          staffId: actor,
          primaryName: primary.name,
          sourceName: source.name,
          unitCost,
        },
      });
      unitsMoved = Number((unitsMoved + pair.unitsMoved).toFixed(4));
    }

    await tx.product.update({
      where: { id: primaryId },
      data: { catalogActive: true },
    });
  }, CONSOL_TX);

  invalidateInventoryCaches();
  return { primaryId, mergedIds: mergeProductIds, unitsMoved };
}