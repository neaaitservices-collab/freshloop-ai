import { NextRequest, NextResponse } from 'next/server';
import { apiErrorFromUnknown, handleApiRouteError } from '@/lib/domains/ai/apiError';
import { authErrorResponse } from '@/lib/auth/http';
import {
  requireInventoryManagerStaff,
  requireOperationalStaff,
  requireSharedCatalogEditor,
} from '@/lib/auth/guardRoute';
import { requireSessionUser } from '@/lib/auth/session';
import { parseJsonBody } from '@/lib/security/parseJsonBody';
import { inventoryLevelsPatchSchema } from '@/lib/security/schemas/inventory';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';
import { productIdSchema } from '@/lib/security/schemas/common';
import { hasAnyRole } from '@/lib/auth/effectiveRoles';
import { canManageInventory } from '@/lib/utils/roles';
import { canEditSharedCatalogSubject } from '@/lib/auth/sharedCatalogAccess';
import { parsePosSalesDaysParam } from '@/lib/domains/inventory/posSalesUnits';
import { paginateStockLevels, parseLevelsPagination } from '@/lib/domains/inventory/levelsList';
import { filterLevelsWithAnyStock } from '@/lib/domains/inventory/subInventoryView';
import { YieldPricingError } from '@/lib/domains/receiving/units';
import {
  applyRetailMarkdown,
  getStockLevel,
  getStockLevels,
  getStockLevelsWithPosSales,
  moveRetailStock,
  PAR_CASES,
  setParCases,
  setMinOnHandUnits,
  MinOnHandMigrationRequiredError,
  setStockCases,
  setSupplier,
  setProductBarcode,
  ProductBarcodeConflictError,
  setProductShelfLifeDays,
  clearProductShelfLifeOverride,
  setProductPluCode,
  assignInStoreBarcode,
  setInventoryLotExpiration,
  updateCase,
  updateProductCatalogMeta,
  getLastStockOverrideAudit,
  removeProductFromCatalog,
} from '@/lib/domains/inventory/stock';
import { NO_STORE_HEADERS } from '@/lib/domains/http/noStoreHeaders';
import { getOperationalStoreForRequest } from '@/lib/domains/stores/operationalStoreScope';
import {
  getOperationalStockLevel,
  getOperationalStockLevels,
  getOperationalStockLevelsWithPosSales,
} from '@/lib/domains/stores/operationalStockLevels';
import { attachPreviousCaseCost } from '@/lib/domains/inventory/previousCaseCost';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    await requireOperationalStaff();
    const opScope = await getOperationalStoreForRequest();
    const auditProductId = req.nextUrl.searchParams.get('auditProductId')?.trim();
    if (auditProductId) {
      const audit = await getLastStockOverrideAudit(auditProductId);
      return NextResponse.json({ success: true, audit });
    }
    const singleProductId = req.nextUrl.searchParams.get('productId')?.trim();
    if (singleProductId) {
      const level = opScope.multiStore
        ? await getOperationalStockLevel(opScope, singleProductId)
        : await getStockLevel(singleProductId);
      const [levelWithPrevious] = await attachPreviousCaseCost([level], opScope);
      return NextResponse.json({ success: true, level: levelWithPrevious ?? level });
    }
    const inStockOnly = req.nextUrl.searchParams.get('inStockOnly') === '1';
    const includePosSales = req.nextUrl.searchParams.get('includePosSales') === '1';
    const salesDays = parsePosSalesDaysParam(req.nextUrl.searchParams.get('salesDays'));
    let levels = includePosSales
      ? opScope.multiStore
        ? await getOperationalStockLevelsWithPosSales(opScope, salesDays, { bypassCache: true })
        : await getStockLevelsWithPosSales(salesDays, { bypassCache: true })
      : opScope.multiStore
        ? await getOperationalStockLevels(opScope, { bypassCache: true })
        : await getStockLevels({ bypassCache: true });
    if (inStockOnly) {
      levels = filterLevelsWithAnyStock(levels);
    }
    const low = levels.filter((row) => !row.isManufactured && row.low);
    const { limit, offset } = parseLevelsPagination(
      req.nextUrl.searchParams.get('limit'),
      req.nextUrl.searchParams.get('offset')
    );
    const { page, total, limit: appliedLimit, offset: appliedOffset } = paginateStockLevels(
      levels,
      limit,
      offset
    );
    const pageWithPrevious = await attachPreviousCaseCost(page, opScope);
    return NextResponse.json(
      {
        success: true,
        parCases: PAR_CASES,
        count: total,
        lowCount: low.length,
        orderCost: Number(low.reduce((sum, row) => sum + row.orderCost, 0).toFixed(2)),
        levels: pageWithPrevious,
        total,
        limit: appliedLimit,
        offset: appliedOffset,
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Stock levels could not be read.');
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const actor = await requireSessionUser();
    if (actor.role !== 'ADMIN') {
      return NextResponse.json(
        { success: false, error: 'Only an admin can remove items from the catalog.' },
        { status: 403 }
      );
    }
    const productIdRaw = req.nextUrl.searchParams.get('productId')?.trim() ?? '';
    const productId = productIdSchema.parse(productIdRaw);
    await removeProductFromCatalog(productId);
    return NextResponse.json({ success: true, productId });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'The item could not be removed from the catalog.');
  }
}

export async function PATCH(req: NextRequest) {
  let actorId: string | undefined;
  let productId: string | undefined;
  try {
    const actor = await requireOperationalStaff();
    actorId = actor.id;
    const body = await parseJsonBody(req, inventoryLevelsPatchSchema);
    productId = body.productId;

    const limited = assertMutationRateLimit(
      actor.id,
      body.casesOnHand !== undefined ? 'inventory-stock-override' : 'inventory-levels-patch',
      body.casesOnHand !== undefined ? 20 : 90
    );
    if (limited) return limited;

    if (body.action === 'generateInStoreBarcode') {
      await requireSharedCatalogEditor();
      const level = await assignInStoreBarcode(productId);
      return NextResponse.json({ success: true, level });
    }
    if (body.action === 'setLotExpiration') {
      await requireInventoryManagerStaff();
      if (!body.lotId) {
        return NextResponse.json({ success: false, error: 'lotId is required.' }, { status: 400 });
      }
      const opScope = await getOperationalStoreForRequest();
      await setInventoryLotExpiration({
        lotId: body.lotId,
        productId,
        expirationDate: body.lotExpirationDate ?? null,
      });
      const level = opScope.multiStore
        ? await getOperationalStockLevel(opScope, productId)
        : await getStockLevel(productId);
      return NextResponse.json({ success: true, level });
    }

    const isPricingOrCatalogPatch =
      body.packSize !== undefined ||
      body.parCases !== undefined ||
      body.minOnHandUnits !== undefined ||
      body.name !== undefined ||
      body.barcode !== undefined ||
      body.department !== undefined ||
      body.origin !== undefined ||
      body.pullSensitivityDays !== undefined ||
      body.rotationMode !== undefined ||
      body.clearRotationOverride !== undefined ||
      body.clearShelfLifeOverride !== undefined ||
      body.shelfLifeDays !== undefined ||
      body.pluCode !== undefined ||
      body.yieldPct !== undefined ||
      typeof body.supplier === 'string';

    if (isPricingOrCatalogPatch && !canEditSharedCatalogSubject(actor)) {
      return NextResponse.json(
        {
          success: false,
          error: 'Only an admin or inventory manager can change catalog pricing and metadata.',
        },
        { status: 403 }
      );
    }

    if (body.action === 'markdown') {
      await requireInventoryManagerStaff();
      const discountPct =
        typeof body.discountPct === 'number' && Number.isFinite(body.discountPct)
          ? body.discountPct
          : 30;
      const marked = await applyRetailMarkdown(productId, actor.id, discountPct);
      return NextResponse.json({ success: true, action: 'markdown', level: marked.level });
    }
    if (body.action === 'rescue' || body.action === 'waste') {
      if (!(typeof body.quantity === 'number' && body.quantity > 0)) {
        return NextResponse.json(
          { success: false, error: 'Quantity is required.' },
          { status: 400 }
        );
      }
      const moved = await moveRetailStock(
        productId,
        body.action,
        actor.id,
        body.quantity,
        body.clientMutationId
      );
      return NextResponse.json({
        success: true,
        action: body.action,
        level: moved.level,
        units: moved.units,
        retailFloorQty: moved.level.onHand,
        kitchenPrepQty: moved.level.kitchenPrepQty,
      });
    }

    if (body.casesOnHand !== undefined) {
      if (!(canManageInventory(actor.role) || hasAnyRole(actor, ['ADMIN', 'STORE_MANAGER', 'INVENTORY_MANAGER']))) {
        return NextResponse.json(
          { success: false, error: 'Only an admin or store manager can change stock.' },
          { status: 403 }
        );
      }
      const casesOnHand = body.casesOnHand;
      if (casesOnHand === undefined || !Number.isFinite(casesOnHand) || casesOnHand < 0) {
        return NextResponse.json(
          { success: false, error: "Count can't be negative." },
          { status: 400 }
        );
      }
      const opScope = await getOperationalStoreForRequest();
      const { level, audit } = await setStockCases(
        productId,
        casesOnHand,
        actor.id,
        actor.name,
        body.clientMutationId
      );
      const responseLevel = opScope.multiStore
        ? await getOperationalStockLevel(opScope, productId)
        : level;
      return NextResponse.json({ success: true, level: responseLevel, audit });
    }
    if (
      body.name !== undefined ||
      body.barcode !== undefined ||
      body.department !== undefined ||
      body.origin !== undefined ||
      body.pullSensitivityDays !== undefined ||
      body.rotationMode !== undefined ||
      body.clearRotationOverride !== undefined ||
      body.clearShelfLifeOverride !== undefined ||
      body.shelfLifeDays !== undefined ||
      body.pluCode !== undefined ||
      body.parCases !== undefined ||
      body.minOnHandUnits !== undefined
    ) {
      let level =
        body.name !== undefined ||
        body.department !== undefined ||
        body.origin !== undefined ||
        body.pullSensitivityDays !== undefined ||
        body.rotationMode !== undefined ||
        body.clearRotationOverride !== undefined ||
        typeof body.supplier === 'string'
          ? await updateProductCatalogMeta({
              productId,
              name: body.name,
              department: body.department,
              supplier: typeof body.supplier === 'string' ? body.supplier : undefined,
              origin: body.origin,
              pullSensitivityDays: body.pullSensitivityDays,
              rotationMode: body.rotationMode,
              clearRotationOverride: body.clearRotationOverride,
              actorId: actor.id,
            })
          : await getStockLevel(productId);
      if (body.barcode !== undefined) {
        level = await setProductBarcode(productId, body.barcode);
      }
      if (body.clearShelfLifeOverride) {
        level = await clearProductShelfLifeOverride(productId);
      } else if (body.shelfLifeDays !== undefined) {
        level = await setProductShelfLifeDays(productId, body.shelfLifeDays);
      }
      if (body.pluCode !== undefined) {
        level = await setProductPluCode(productId, body.pluCode);
      }
      if (body.parCases !== undefined) {
        const parCases = Number(body.parCases);
        if (!Number.isFinite(parCases)) {
          return NextResponse.json({ success: false, error: 'parCases must be a number.' }, { status: 400 });
        }
        level = await setParCases(productId, parCases);
      }
      if (body.minOnHandUnits !== undefined) {
        if (
          body.minOnHandUnits !== null &&
          (!Number.isFinite(body.minOnHandUnits) || body.minOnHandUnits < 0)
        ) {
          return NextResponse.json(
            { success: false, error: 'minOnHandUnits must be a finite number greater than or equal to 0.' },
            { status: 400 }
          );
        }
        level = await setMinOnHandUnits(productId, body.minOnHandUnits);
      }
      return NextResponse.json({ success: true, level });
    }
    if (typeof body.supplier === 'string') {
      const level = await setSupplier(productId, body.supplier);
      return NextResponse.json({ success: true, level });
    }
    if (body.packSize !== undefined) {
      const packSize = Number(body.packSize);
      const splitFactor = Number(body.splitFactor);
      if (![packSize, splitFactor].every(Number.isFinite) || packSize <= 0 || splitFactor <= 0) {
        return NextResponse.json({ success: false, error: 'Pack and split must be valid positive numbers.' }, { status: 400 });
      }
      let retailPrice: number | undefined;
      if (body.retailPrice !== undefined) {
        retailPrice = Number(body.retailPrice);
        if (!Number.isFinite(retailPrice)) {
          return NextResponse.json({ success: false, error: 'retailPrice must be a number.' }, { status: 400 });
        }
      }
      let caseRetailPrice: number | null | undefined;
      if (body.caseRetailPrice === null) {
        caseRetailPrice = null;
      } else if (body.caseRetailPrice !== undefined) {
        const parsed = Number(body.caseRetailPrice);
        if (!Number.isFinite(parsed)) {
          return NextResponse.json({ success: false, error: 'caseRetailPrice must be a number or null.' }, { status: 400 });
        }
        caseRetailPrice = parsed > 0 ? parsed : null;
      }
      let caseCost: number | undefined;
      if (body.caseCost !== undefined) {
        caseCost = Number(body.caseCost);
        if (!Number.isFinite(caseCost) || caseCost < 0) {
          return NextResponse.json({ success: false, error: 'caseCost must be zero or greater.' }, { status: 400 });
        }
      }
      const level = await updateCase({
        productId,
        packSize,
        splitFactor,
        retailUnit: body.retailUnit ?? 'units',
        ...(body.yieldMultiplier !== undefined ? { yieldMultiplier: body.yieldMultiplier } : {}),
        ...(body.packMeasureUnit !== undefined ? { packMeasureUnit: body.packMeasureUnit } : {}),
        ...(body.yieldMeasureUnit !== undefined ? { yieldMeasureUnit: body.yieldMeasureUnit } : {}),
        ...(body.countWeightFactor !== undefined ? { countWeightFactor: body.countWeightFactor } : {}),
        ...(body.confirmUnitCostChange ? { confirmUnitCostChange: true } : {}),
        ...(retailPrice !== undefined ? { retailPrice } : {}),
        ...(caseRetailPrice !== undefined ? { caseRetailPrice } : {}),
        ...(caseCost !== undefined ? { caseCost } : {}),
        ...(body.yieldPct !== undefined ? { yieldPct: body.yieldPct } : {}),
      });
      return NextResponse.json({ success: true, level });
    }
    if (body.yieldPct !== undefined) {
      const current = await getStockLevel(productId);
      const level = await updateCase({
        productId,
        packSize: current.receivePackSize > 0 ? current.receivePackSize : current.casePackSize,
        splitFactor: current.splitFactor > 0 ? current.splitFactor : 1,
        retailUnit: current.unitType || 'units',
        yieldPct: body.yieldPct,
      });
      return NextResponse.json({ success: true, level });
    }
    if (body.parCases !== undefined) {
      const parCases = Number(body.parCases);
      if (!Number.isFinite(parCases)) {
        return NextResponse.json({ success: false, error: 'parCases must be a number.' }, { status: 400 });
      }
      const level = await setParCases(productId, parCases);
      return NextResponse.json({ success: true, level });
    }
    if (body.minOnHandUnits !== undefined) {
      if (
        body.minOnHandUnits !== null &&
        (!Number.isFinite(body.minOnHandUnits) || body.minOnHandUnits < 0)
      ) {
        return NextResponse.json(
          { success: false, error: 'minOnHandUnits must be a finite number greater than or equal to 0.' },
          { status: 400 }
        );
      }
      const level = await setMinOnHandUnits(productId, body.minOnHandUnits);
      return NextResponse.json({ success: true, level });
    }

    return NextResponse.json(
      { success: false, error: 'Provide parCases, supplier, case fields, casesOnHand, or action (rescue|waste|markdown).' },
      { status: 400 }
    );
  } catch (error) {
    if (error instanceof ProductBarcodeConflictError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.statusCode });
    }
    if (error instanceof MinOnHandMigrationRequiredError) {
      return NextResponse.json({ success: false, error: error.message }, { status: 503 });
    }
    if (error instanceof YieldPricingError) {
      return NextResponse.json(
        { success: false, error: error.message, confirmRequired: error.confirmRequired },
        { status: error.statusCode }
      );
    }
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return handleApiRouteError(
      'PATCH /api/inventory/levels',
      error,
      'The alert level could not be saved.',
      {
        path: '/api/inventory/levels',
        actorId,
        productId,
        operation: 'level-patch',
      }
    );
  }
}
