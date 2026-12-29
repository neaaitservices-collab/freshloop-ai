import { storeIdForWrite } from "@/lib/domains/stores/storeStamp";
import type { Department, InventoryTransaction, Prisma, TransactionType, UnitType } from '@prisma/client';
import { InventoryLocation, ManufacturingOperationStatus } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { departmentIdColumns } from '@/lib/domains/catalog/departmentRef';
import { loadDepartmentCodeMap } from '@/lib/domains/catalog/departmentRefStore';
import { listCatalogUnits } from '@/lib/domains/catalog/unitCatalog';
import {
  InventoryLedgerError,
  getMovingAverageCostMap,
} from '@/lib/domains/inventory/ledger';
import {
  assertProductionBatchInStore,
  readScopedLocationOnHand,
  resolveOperationalWriteStoreContext,
} from '@/lib/domains/stores/operationalWriteStoreScope';
import { scopeForStoreId } from '@/lib/domains/stores/ledgerStoreScope';
import { getOperationalStoreForRequest } from '@/lib/domains/stores/operationalStoreScope';
import { invalidateInventoryCaches } from '@/lib/domains/inventory/inventoryCache';
import {
  ledgerQtyCasesFields,
  normalizeProductPackFields,
  productYieldSnapshot,
  signedCaseDeltaFromSellableQty,
} from '@/lib/domains/inventory/stock';
import {
  LotAllocationError,
  consumeLotsFifo,
  createLotOnReceive,
  lockProductInventory,
  openLotKey,
  prefetchOpenLots,
  type LotAllocation,
} from '@/lib/domains/inventory/lots';
import { buildExpiredLotWarnings, type ExpiredLotWarning } from '@/lib/domains/inventory/expiredLotWarning';
import { recordLotConsumptions } from '@/lib/domains/inventory/lotConsumptionLog';
import { bomUnitToAbbrev, casesFromSellableQty, sellableQtyFromBomQty } from '@/lib/domains/manufacturing/bomCaseConversion';
import {
  assertValidProductionOutputDepartment,
  batchConsumeLocationForDepartment,
} from '@/lib/domains/manufacturing/departmentStockLocation';
import { suggestRecipeRetailPrices } from '@/lib/domains/manufacturing/recipeCatalogProduct';
import { resolveExecutionLaborRate } from '@/lib/auth/staffHourlyRate';
import { computeScaledBatchCost } from '@/lib/domains/manufacturing/batchCost';
import {
  isFallbackRecipeId,
  type FallbackRecipeCatalogEntry,
} from '@/lib/domains/manufacturing/fallbackRecipes';
import {
  type ManufacturingPayloadInput,
} from '@/lib/domains/manufacturing/manufacturingPayload';
import { manufacturingPayloadHash } from '@/lib/domains/manufacturing/manufacturingPayloadHash';
import { manufacturingBatchReferenceId } from '@/lib/domains/manufacturing/batchReference';
import { ProductionBatchStateError } from '@/lib/domains/manufacturing/productionBatchLifecycle';
import { formatCadDigits } from '@/lib/utils/money';
import { apQtyFromEpQty, resolveEffectiveYieldPct } from '@/lib/domains/manufacturing/yieldMath';

const LOC_DELI = 'Deli_Grab_N_Go' as InventoryLocation;
const TX_PRODUCTION_CONSUME = 'Production_Consume' as TransactionType;
const TX_PRODUCTION_OUTPUT = 'Production_Output' as TransactionType;

function productionOutputNotes(input: {
  batchOutput: number;
  outputName: string;
  unitCost: number;
  ingredientCost: number;
  laborCost: number;
  packagingCost: number;
  staffNotes?: string;
}): string {
  const staffNotes = input.staffNotes?.trim() ?? '';
  if (staffNotes.length > 0) return staffNotes;
  return `Production output ${input.batchOutput} "${input.outputName}" → Deli at loaded unit cost ${formatCadDigits(input.unitCost, 4)} (ingredients ${formatCadDigits(input.ingredientCost, 4)}; labor ${formatCadDigits(input.laborCost, 4)}; packaging ${formatCadDigits(input.packagingCost, 4)} capitalized on this row)`;
}

function weightedFifoUnitCost(
  allocations: Array<{ qty: number; unitCost: number }>,
  fallback: number
): number {
  if (allocations.length === 0) return fallback;
  const totalQty = allocations.reduce((sum, row) => sum + row.qty, 0);
  if (!(totalQty > 0)) return fallback;
  const totalCost = allocations.reduce((sum, row) => sum + row.qty * row.unitCost, 0);
  return Number((totalCost / totalQty).toFixed(4));
}

const OPERATION_ID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class ManufacturingRequestError extends Error {
  readonly code: string;
  readonly statusCode: number;

  constructor(message: string, code: string, statusCode: number) {
    super(message);
    this.name = 'ManufacturingRequestError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

class ManufacturingEarlyReplay extends Error {
  readonly result: ManufacturingExecutionResult;

  constructor(result: ManufacturingExecutionResult) {
    super('MANUFACTURING_EARLY_REPLAY');
    this.name = 'ManufacturingEarlyReplay';
    this.result = result;
  }
}

export class ManufacturingOperationConflictError extends Error {
  readonly code = 'MANUFACTURING_OPERATION_CONFLICT';
  readonly statusCode = 409;

  constructor() {
    super('This production id is already in use. Submit again to start a separate batch.');
    this.name = 'ManufacturingOperationConflictError';
  }
}

export interface ManufacturedIngredientConsumption {
  ingredient_product_id: string;
  ingredient_name: string;
  unit: UnitType;
  bom_standard_qty: number;
  actual_qty_deducted: number;
  variance_qty: number;
  moving_average_unit_cost: number;
  ingredient_line_cost: number;
  ledger_transaction_id: string;
}

export interface ManufacturingExecutionResult {
  success: true;
  batch_reference_id: string;
  recipe_id: string;
  recipe_name: string;
  output_product_id: string;
  output_product_name: string;
  output_department: Department;
  location: InventoryLocation;
  standard_batch_yield: number;
  actual_batch_output: number;
  total_batch_cost: number;
  unit_output_cost: number;
  target_retail_price: number;
  projected_gross_margin_pct: number;
  ingredients_consumed: ManufacturedIngredientConsumption[];
  output_transaction: InventoryTransaction;
  executed_by_staff_id: string;
  executed_by_role: string;
  timestamp: string;
  expiredLotWarnings?: ExpiredLotWarning[];
}

export interface ExecuteManufacturingBatchInput {
  operationId: string;
  staffId: string;
  staffRole: string;
  /** Omit both to post the confirmed snapshot saved for this operation. */
  recipeId?: string;
  batchOutput?: number;
  ingredientOverrides?: ManufacturingPayloadInput['ingredient_overrides'];
  enforceStockCheck?: boolean;
  notes?: string;
}

interface ResolvedManufacturingPost {
  recipeId: string;
  batchOutput: number;
  ingredientOverrides?: ManufacturingPayloadInput['ingredient_overrides'];
  enforceStockCheck?: boolean;
  notes?: string;
}

export interface ManufacturingBatchOutcome {
  idempotent: boolean;
  result: ManufacturingExecutionResult;
  expiredLotWarnings?: ExpiredLotWarning[];
}

export { manufacturingBatchReferenceId } from '@/lib/domains/manufacturing/batchReference';
export { manufacturingPayloadHash } from '@/lib/domains/manufacturing/manufacturingPayloadHash';

function confirmedBatchMatchesPost(response: unknown, payload: ManufacturingPayloadInput): boolean {
  if (!response || typeof response !== 'object') return false;
  const stored = (response as { payload?: Partial<ManufacturingPayloadInput> }).payload;
  if (!stored || typeof stored.recipe_id !== 'string' || typeof stored.batch_output !== 'number') {
    return false;
  }
  return (
    stored.recipe_id.trim() === payload.recipe_id.trim() && stored.batch_output === payload.batch_output
  );
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: string }).code === 'P2002'
  );
}

function isExecutionResult(value: unknown): value is ManufacturingExecutionResult {
  if (!value || typeof value !== 'object') return false;
  const row = value as Partial<ManufacturingExecutionResult>;
  return row.success === true && typeof row.batch_reference_id === 'string';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readConfirmedPayload(response: unknown): ManufacturingPayloadInput | null {
  if (!isRecord(response) || !isRecord(response.payload)) return null;
  const stored = response.payload;
  if (typeof stored.recipe_id !== 'string' || typeof stored.batch_output !== 'number') return null;
  const recipeId = stored.recipe_id.trim();
  if (!recipeId || !Number.isFinite(stored.batch_output) || stored.batch_output <= 0) return null;

  let ingredientOverrides: ManufacturingPayloadInput['ingredient_overrides'];
  if (stored.ingredient_overrides !== undefined) {
    if (!Array.isArray(stored.ingredient_overrides)) return null;
    const parsed: NonNullable<ManufacturingPayloadInput['ingredient_overrides']> = [];
    for (const entry of stored.ingredient_overrides) {
      if (!isRecord(entry)) return null;
      if (typeof entry.ingredient_product_id !== 'string' || typeof entry.actual_qty_used !== 'number') {
        return null;
      }
      if (!Number.isFinite(entry.actual_qty_used) || entry.actual_qty_used < 0) return null;
      parsed.push({
        ingredient_product_id: entry.ingredient_product_id,
        actual_qty_used: entry.actual_qty_used,
      });
    }
    ingredientOverrides = parsed;
  }

  if (stored.enforce_stock_check !== undefined && typeof stored.enforce_stock_check !== 'boolean') {
    return null;
  }
  if (stored.notes !== undefined && stored.notes !== null && typeof stored.notes !== 'string') {
    return null;
  }

  return {
    recipe_id: recipeId,
    batch_output: stored.batch_output,
    ingredient_overrides: ingredientOverrides,
    enforce_stock_check:
      typeof stored.enforce_stock_check === 'boolean' ? stored.enforce_stock_check : undefined,
    notes: typeof stored.notes === 'string' ? stored.notes : undefined,
  };
}

type LoadedPostTarget =
  | { kind: 'replay'; result: ManufacturingExecutionResult }
  | { kind: 'confirmed'; payload: ManufacturingPayloadInput };

function storedStaffId(result: ManufacturingExecutionResult): string {
  return typeof result.executed_by_staff_id === 'string' ? result.executed_by_staff_id.trim() : '';
}

/** Reload path: the client has the operation id and not the confirm form. */
async function loadUnspecifiedPostTarget(
  operationId: string,
  staffId: string
): Promise<LoadedPostTarget> {
  const requestScope = await getOperationalStoreForRequest();
  const row = await prisma.manufacturingOperation.findUnique({
    where: { id: operationId },
    select: { status: true, response: true, storeId: true },
  });
  if (!row) {
    throw new ProductionBatchStateError('Production batch was not found.', 'BATCH_NOT_FOUND', 404);
  }
  assertProductionBatchInStore(row.storeId, requestScope);
  if (row.status === ManufacturingOperationStatus.void) {
    throw new ProductionBatchStateError('This batch was voided.', 'BATCH_VOID', 409);
  }
  if (row.status === ManufacturingOperationStatus.posted) {
    if (!isExecutionResult(row.response)) {
      throw new InventoryLedgerError(
        'Manufacturing batch could not be written to the ledger.',
        'MFG_LEDGER_FAILED',
        500
      );
    }
    if (!storedStaffId(row.response) || storedStaffId(row.response) !== staffId) {
      throw new ManufacturingOperationConflictError();
    }
    return { kind: 'replay', result: row.response };
  }
  if (row.status !== ManufacturingOperationStatus.confirmed) {
    throw new ProductionBatchStateError(
      'Confirm ingredient quantities before posting this batch.',
      'BATCH_NOT_CONFIRMED',
      409
    );
  }
  const payload = readConfirmedPayload(row.response);
  if (!payload) {
    throw new ProductionBatchStateError(
      'Confirm ingredient quantities before posting this batch.',
      'BATCH_NOT_CONFIRMED',
      409
    );
  }
  return { kind: 'confirmed', payload };
}

function payloadFromInput(input: ResolvedManufacturingPost): ManufacturingPayloadInput {
  return {
    recipe_id: input.recipeId,
    batch_output: input.batchOutput,
    ingredient_overrides: input.ingredientOverrides,
    enforce_stock_check: input.enforceStockCheck,
    notes: input.notes,
  };
}

async function replayCompletedOperation(
  operationId: string,
  payloadHash: string,
  staffId: string
): Promise<ManufacturingBatchOutcome> {
  const requestScope = await getOperationalStoreForRequest();
  const existing = await prisma.manufacturingOperation.findUnique({
    where: { id: operationId },
    select: { payloadHash: true, response: true, storeId: true },
  });
  if (!existing) {
    throw new InventoryLedgerError(
      'Manufacturing batch could not be written to the ledger.',
      'MFG_LEDGER_FAILED',
      500
    );
  }
  assertProductionBatchInStore(existing.storeId, requestScope);
  if (existing.payloadHash !== payloadHash) {
    throw new ManufacturingOperationConflictError();
  }
  if (!isExecutionResult(existing.response)) {
    throw new InventoryLedgerError(
      'Manufacturing batch could not be written to the ledger.',
      'MFG_LEDGER_FAILED',
      500
    );
  }
  if (!storedStaffId(existing.response) || storedStaffId(existing.response) !== staffId.trim()) {
    throw new ManufacturingOperationConflictError();
  }
  return { idempotent: true, result: existing.response };
}

export async function executeManufacturingBatch(
  input: ExecuteManufacturingBatchInput
): Promise<ManufacturingBatchOutcome> {
  const operationId = input.operationId.trim();
  if (!OPERATION_ID_RE.test(operationId)) {
    throw new ManufacturingRequestError(
      'operation_id must be a UUID.',
      'INVALID_OPERATION_ID',
      400
    );
  }

  const clientRecipeId = input.recipeId?.trim() ?? '';
  const clientBatchOutput = input.batchOutput;
  let clientSuppliedPayload = false;
  let resolved: ResolvedManufacturingPost;
  if (
    clientRecipeId.length > 0 &&
    typeof clientBatchOutput === 'number' &&
    Number.isFinite(clientBatchOutput) &&
    clientBatchOutput > 0
  ) {
    clientSuppliedPayload = true;
    resolved = {
      recipeId: clientRecipeId,
      batchOutput: clientBatchOutput,
      ingredientOverrides: input.ingredientOverrides,
      enforceStockCheck: input.enforceStockCheck,
      notes: input.notes,
    };
  } else {
    const loaded = await loadUnspecifiedPostTarget(operationId, input.staffId.trim());
    if (loaded.kind === 'replay') {
      return { idempotent: true, result: loaded.result };
    }
    resolved = {
      recipeId: loaded.payload.recipe_id,
      batchOutput: loaded.payload.batch_output,
      ingredientOverrides: loaded.payload.ingredient_overrides,
      enforceStockCheck: loaded.payload.enforce_stock_check,
      notes: loaded.payload.notes ?? undefined,
    };
  }

  const payload = payloadFromInput(resolved);
  const payloadHash = manufacturingPayloadHash(payload);
  const recipeId = payload.recipe_id.trim();
  const batchOutput = payload.batch_output;

  if (!recipeId) {
    throw new ManufacturingRequestError(
      'Parameter "recipe_id" is required.',
      'MISSING_RECIPE_ID',
      400
    );
  }

  if (isFallbackRecipeId(recipeId)) {
    throw new ManufacturingRequestError('Recipe not found', 'RECIPE_NOT_FOUND', 404);
  }

  const dbRecipe = await prisma.recipe.findUnique({
    where: { id: recipeId },
    include: {
      outputProduct: {
        include: { packUnit: true, yieldUnit: true },
      },
      bomLines: {
        include: {
          ingredientProduct: {
            include: { packUnit: true, yieldUnit: true },
          },
        },
      },
    },
  });

  if (!dbRecipe) {
    throw new ManufacturingRequestError('Recipe not found', 'RECIPE_NOT_FOUND', 404);
  }

  const outputDepartment = dbRecipe.outputProduct.department;
  try {
    assertValidProductionOutputDepartment(outputDepartment);
  } catch {
    throw new ManufacturingRequestError(
      'Production output must belong to a valid catalog department.',
      'INVALID_OUTPUT_DEPARTMENT',
      422
    );
  }

  const recipeLaborHours = Number(dbRecipe.laborHours ?? 0);
  const recipeLaborRateFromDb =
    dbRecipe.laborRate != null && Number(dbRecipe.laborRate) > 0
      ? Number(dbRecipe.laborRate)
      : null;
  const recipePackagingPerUnit = Number(dbRecipe.packagingCostPerUnit ?? 0);
  const resolvedRecipe: FallbackRecipeCatalogEntry = {
    id: dbRecipe.id,
    aliases: [],
    name: dbRecipe.name,
    outputProductId: dbRecipe.outputProductId,
    outputProductName: dbRecipe.outputProduct.name,
    outputUnit: dbRecipe.outputProduct.unitType,
    outputShelfLifeDays: dbRecipe.outputProduct.shelfLifeDays || 3,
    batchYieldQty: Number(dbRecipe.yieldPortions ?? 0),
    targetRetailPrice: Number(dbRecipe.targetRetailPrice ?? 0),
    isActive: dbRecipe.status !== 'COMPLETED',
    bomItems: dbRecipe.bomLines.map((bi) => ({
      ingredientProductId: bi.ingredientProductId,
      ingredientName: bi.ingredientProduct.name,
      requiredQty: Number(bi.quantityRequired ?? 0),
      unit: (bi.unit as UnitType) ?? ('UNIT' as UnitType),
      allowVariance: bi.allowVariance,
      defaultMacCost: bi.ingredientProduct.standardCost ?? 2.0,
    })),
  };

  if (!resolvedRecipe.isActive) {
    throw new ManufacturingRequestError(
      `Recipe "${resolvedRecipe.name}" is currently marked inactive.`,
      'RECIPE_INACTIVE',
      422
    );
  }

  if (resolvedRecipe.bomItems.length === 0) {
    throw new ManufacturingRequestError(
      `Recipe "${resolvedRecipe.name}" has no RecipeBOM ingredients configured.`,
      'EMPTY_RECIPE_BOM',
      422
    );
  }

  const unitCatalog = await listCatalogUnits(false);

  const standardYield = resolvedRecipe.batchYieldQty > 0 ? resolvedRecipe.batchYieldQty : batchOutput;
  const batchScaleRatio = batchOutput / standardYield;

  const overrideMap = new Map<string, number>();
  if (Array.isArray(payload.ingredient_overrides)) {
    for (const ov of payload.ingredient_overrides) {
      if (
        ov &&
        typeof ov.ingredient_product_id === 'string' &&
        Number.isFinite(Number(ov.actual_qty_used)) &&
        Number(ov.actual_qty_used) >= 0
      ) {
        overrideMap.set(ov.ingredient_product_id.trim(), Number(ov.actual_qty_used));
      }
    }
  }

  const consumptionPlan: Array<{
    ingredientProductId: string;
    ingredientName: string;
  unit: UnitType;
    department: import('@prisma/client').Department;
    bomStandardQty: number;
    actualQtyToDeduct: number;
    actualSellableQty: number;
    actualQtyCases: number;
    varianceQty: number;
    unitMovingAvgCost: number;
    lineCost: number;
    fromLocation: InventoryLocation;
  }> = [];

  const ingredientById = new Map(
    dbRecipe.bomLines.map((row) => [row.ingredientProductId, row.ingredientProduct])
  );

  const macWriteCtx = await resolveOperationalWriteStoreContext();
  let macByProduct = new Map<string, number>();
  try {
    macByProduct = await getMovingAverageCostMap(
      resolvedRecipe.bomItems.map((bomItem) => bomItem.ingredientProductId),
      prisma,
      { includePositiveInflowFallback: true },
      macWriteCtx.storeScope
    );
  } catch {
    macByProduct = new Map();
  }

  for (const bomItem of resolvedRecipe.bomItems) {
    const ingredientRow = ingredientById.get(bomItem.ingredientProductId);
    const bomLine = dbRecipe.bomLines.find(
      (line) => line.ingredientProductId === bomItem.ingredientProductId
    );
    const scaledEpQty = Number((bomItem.requiredQty * batchScaleRatio).toFixed(4));
    const effectiveYieldPct = resolveEffectiveYieldPct({
      catalogYieldPct: ingredientRow?.yieldPct,
      lineYieldPctOverride: bomLine?.yieldPctOverride,
    });
    const scaledStandardQty = apQtyFromEpQty(scaledEpQty, effectiveYieldPct);
    const hasOverride = overrideMap.has(bomItem.ingredientProductId);
    if (hasOverride && !bomItem.allowVariance) {
      throw new ManufacturingRequestError(
        `Ingredient "${bomItem.ingredientName}" does not allow BOM quantity variance.`,
        'VARIANCE_NOT_ALLOWED',
        422
      );
    }

    const actualQtyToDeduct = hasOverride
      ? Number(overrideMap.get(bomItem.ingredientProductId)!.toFixed(4))
      : scaledStandardQty;

    let unitMovingAvgCost = bomItem.defaultMacCost;
    const dbMac = macByProduct.get(bomItem.ingredientProductId);
    if (dbMac != null && dbMac > 0) unitMovingAvgCost = dbMac;

    const sellableQty = ingredientRow
      ? sellableQtyFromBomQty({
          bomQty: actualQtyToDeduct,
          bomUnit: bomItem.unit,
          product: ingredientRow,
          units: unitCatalog,
        })
      : actualQtyToDeduct;
    const pack = ingredientRow
      ? normalizeProductPackFields({
          receivePackSize: ingredientRow.receivePackSize,
          splitFactor: ingredientRow.splitFactor,
          casePackSize: ingredientRow.casePackSize,
        })
      : { casePackSize: 1, receivePackSize: 1, splitFactor: 1 };
    const actualQtyCases = casesFromSellableQty(sellableQty, pack.casePackSize);
    const lineCost = Number((actualQtyToDeduct * unitMovingAvgCost).toFixed(4));
    const varianceQty = Number((actualQtyToDeduct - scaledStandardQty).toFixed(4));
    const department = ingredientRow?.department ?? 'PRODUCE';

    consumptionPlan.push({
      ingredientProductId: bomItem.ingredientProductId,
      ingredientName: bomItem.ingredientName,
      unit: bomItem.unit,
      department,
      bomStandardQty: scaledStandardQty,
      actualQtyToDeduct,
      actualSellableQty: sellableQty,
      actualQtyCases,
      varianceQty,
      unitMovingAvgCost,
      lineCost,
      fromLocation: batchConsumeLocationForDepartment(department),
    });
  }

  const ingredientQty = consumptionPlan.reduce((sum, item) => sum + item.actualQtyToDeduct, 0);
  if (!(ingredientQty > 0)) {
    throw new ManufacturingRequestError(
      'A batch must consume at least one ingredient. Zero-use overrides are not posted.',
      'ZERO_INGREDIENT_USE',
      422
    );
  }

  let ingredientBatchCost = Number(
    consumptionPlan.reduce((sum, item) => sum + item.lineCost, 0).toFixed(4)
  );
  const laborFromFallback = resolvedRecipe.laborHours ?? recipeLaborHours;
  // Recipe rate when set. Staff wage only when the recipe has no rate (see resolveLaborRate).
  const executionLaborRate = await resolveExecutionLaborRate(
    input.staffId,
    resolvedRecipe.laborRatePerHour ?? recipeLaborRateFromDb
  );
  const packagingFromFallback = resolvedRecipe.packagingCostPerUnit ?? recipePackagingPerUnit;
  const outputPack = normalizeProductPackFields({
    receivePackSize: dbRecipe.outputProduct.receivePackSize,
    splitFactor: dbRecipe.outputProduct.splitFactor,
    casePackSize: dbRecipe.outputProduct.casePackSize,
  });
  const outputSellableQty = Number(batchOutput.toFixed(4));
  const outputQtyCases = casesFromSellableQty(outputSellableQty, outputPack.casePackSize);
  const batchReferenceId = manufacturingBatchReferenceId(operationId);
  const expirationDate = new Date(
    Date.now() + (resolvedRecipe.outputShelfLifeDays || 3) * 24 * 60 * 60 * 1000
  );
  const recipeForBatch = resolvedRecipe;
  const staffId = input.staffId;

  // Replay is reached only after the recipe and BOM checks above succeed, and only
  // for the staff id stored on the original batch. A later recipe edit that fails
  // those checks does not return the stored result. Override order is part of the
  // payload hash, so a reordered override list is a different payload.
  const initialWriteCtx = await resolveOperationalWriteStoreContext();
  let uniqueRetries = 0;
  for (;;) {
  try {
    const stored = await prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{
          status: ManufacturingOperationStatus;
          payload_hash: string;
          staff_id: string | null;
          response: unknown;
          store_id: string | null;
        }>
      >`
        SELECT status, payload_hash, staff_id, response, store_id
        FROM manufacturing_operations
        WHERE id = ${operationId}
        FOR UPDATE
      `;
      const lockedOp = locked[0];
      if (lockedOp) {
        assertProductionBatchInStore(lockedOp.store_id, initialWriteCtx.requestScope);
      }
      let batchStoreId =
        initialWriteCtx.storeId ?? ((await storeIdForWrite()) ?? undefined);
      let batchStoreScope = initialWriteCtx.storeScope;
      if (lockedOp?.store_id) {
        batchStoreId = lockedOp.store_id;
        batchStoreScope = scopeForStoreId(lockedOp.store_id, initialWriteCtx.requestScope);
      }
      if (lockedOp?.status === ManufacturingOperationStatus.posted) {
        // A reload posts by operation id and does not resend the confirm payload.
        if (clientSuppliedPayload && lockedOp.payload_hash !== payloadHash) {
          throw new ManufacturingOperationConflictError();
        }
        if (!isExecutionResult(lockedOp.response)) {
          throw new InventoryLedgerError(
            'Manufacturing batch could not be written to the ledger.',
            'MFG_LEDGER_FAILED',
            500
          );
        }
        if (
          !storedStaffId(lockedOp.response) ||
          storedStaffId(lockedOp.response) !== staffId.trim()
        ) {
          throw new ManufacturingOperationConflictError();
        }
        throw new ManufacturingEarlyReplay(lockedOp.response);
      }
      if (lockedOp?.status === ManufacturingOperationStatus.void) {
        throw new ProductionBatchStateError('This batch was voided.', 'BATCH_VOID', 409);
      }
      if (lockedOp?.status === ManufacturingOperationStatus.draft) {
        throw new ProductionBatchStateError(
          'Confirm ingredient quantities before posting this batch.',
          'BATCH_NOT_CONFIRMED',
          409
        );
      }
      const operationWrite = {
        payloadHash,
        batchReferenceId,
        recipeId: recipeForBatch.id,
        outputProductId: recipeForBatch.outputProductId,
        outputQtyCases,
        staffId,
        status: ManufacturingOperationStatus.confirmed,
        response: { pending: true } as Prisma.InputJsonValue,
      };
      if (lockedOp) {
        if (
          lockedOp.payload_hash &&
          lockedOp.payload_hash !== payloadHash &&
          !confirmedBatchMatchesPost(lockedOp.response, payload)
        ) {
          throw new ManufacturingOperationConflictError();
        }
        if (lockedOp.staff_id && lockedOp.staff_id !== staffId.trim()) {
          const sameStoreHandoff =
            lockedOp.status === ManufacturingOperationStatus.confirmed &&
            (input.staffRole === 'ADMIN' ||
              input.staffRole === 'STORE_MANAGER' ||
              input.staffRole === 'DELI_CHEF');
          if (!sameStoreHandoff) {
            throw new ManufacturingOperationConflictError();
          }
        }
        const pendingResponse = JSON.stringify({ pending: true });
        const claimed = await tx.$executeRaw`
          UPDATE manufacturing_operations
          SET payload_hash = ${payloadHash},
              batch_reference_id = ${batchReferenceId},
              recipe_id = ${recipeForBatch.id},
              output_product_id = ${recipeForBatch.outputProductId},
              output_qty_cases = ${outputQtyCases},
              staff_id = ${staffId},
              status = 'confirmed'::"ManufacturingOperationStatus",
              response = ${pendingResponse}::jsonb
          WHERE id = ${operationId}
            AND status = 'confirmed'::"ManufacturingOperationStatus"
        `;
        if (claimed !== 1) {
          throw new ProductionBatchStateError(
            'Confirm ingredient quantities before posting this batch.',
            'BATCH_NOT_CONFIRMED',
            409
          );
        }
      } else {
        await tx.manufacturingOperation.create({
          data: {
            storeId: batchStoreId, id: operationId, ...operationWrite },
        });
      }

      const ingredientRows: InventoryTransaction[] = [];
      const consumptionAllocationsForWarnings: LotAllocation[] = [];
      const orderedPlan = [...consumptionPlan].sort((a, b) =>
        a.ingredientProductId.localeCompare(b.ingredientProductId)
      );
      const lotKeys: Array<{ productId: string; location: InventoryLocation }> = [];
      const seenLotKeys = new Set<string>();
      for (const item of orderedPlan) {
        const sellableQty = Number(Math.abs(item.actualSellableQty).toFixed(4));
        if (!(sellableQty > 0)) continue;
        const key = openLotKey(item.ingredientProductId, item.fromLocation);
        if (seenLotKeys.has(key)) continue;
        seenLotKeys.add(key);
        lotKeys.push({ productId: item.ingredientProductId, location: item.fromLocation });
      }
      for (const key of lotKeys) {
        await lockProductInventory(tx, key.productId, key.location);
      }
      const openLots = await prefetchOpenLots(tx, lotKeys, batchStoreScope);
      let fifoIngredientCost = 0;
      for (const item of orderedPlan) {
        const sellableQty = Number(Math.abs(item.actualSellableQty).toFixed(4));
        let fifoUnit = item.unitMovingAvgCost;
        let consumptionAllocations: Awaited<ReturnType<typeof consumeLotsFifo>> = [];
        if (sellableQty > 0) {
          consumptionAllocations = await consumeLotsFifo(tx, {
            productId: item.ingredientProductId,
            location: item.fromLocation,
            qty: sellableQty,
            allowShort: false,
            excludeExpired: false,
            skipLock: true,
            storeScope: batchStoreScope,
            prefetchedLots: openLots.get(openLotKey(item.ingredientProductId, item.fromLocation)),
          });
          if (consumptionAllocations.length > 0) {
            consumptionAllocationsForWarnings.push(...consumptionAllocations);
          }
          fifoUnit = weightedFifoUnitCost(consumptionAllocations, item.unitMovingAvgCost);
        }
        const lineCost = Number((sellableQty * fifoUnit).toFixed(4));
        fifoIngredientCost += lineCost;
        const ingredientProduct = ingredientById.get(item.ingredientProductId);
        const packFields = normalizeProductPackFields({
          receivePackSize: ingredientProduct?.receivePackSize,
          splitFactor: ingredientProduct?.splitFactor,
          casePackSize: ingredientProduct?.casePackSize,
        });
        const packAbbrev = bomUnitToAbbrev(item.unit);
        const snapshot = productYieldSnapshot({
          receivePackSize: packFields.receivePackSize,
          splitFactor: packFields.splitFactor,
          packUnit: packAbbrev,
        });
        const caseDelta = signedCaseDeltaFromSellableQty(-sellableQty, packFields, packAbbrev);
        const ingredientRow = await tx.inventoryTransaction.create({
          data: {
            storeId: batchStoreId,
            productId: item.ingredientProductId,
            staffId,
            qtyChange: -sellableQty,
            ...ledgerQtyCasesFields(caseDelta.qtyCases, snapshot),
            transactionType: TX_PRODUCTION_CONSUME,
            fromLocation: item.fromLocation,
            toLocation: item.fromLocation,
            unitCostAtTime: fifoUnit,
            referenceId: batchReferenceId,
            notes: `Production consume for "${recipeForBatch.name}" (${item.actualQtyToDeduct} ${item.unit})`,
          },
        });
        if (consumptionAllocations.length > 0) {
          await recordLotConsumptions(tx, {
            transactionId: ingredientRow.id,
            productId: item.ingredientProductId,
            storeId: batchStoreId ?? null,
            allocations: consumptionAllocations,
          });
        }
        ingredientRows.push(ingredientRow);
      }
      ingredientBatchCost = Number(fifoIngredientCost.toFixed(4));
      const fifoCostBreakdown = computeScaledBatchCost({
        ingredientCost: ingredientBatchCost,
        laborHours: laborFromFallback,
        laborRatePerHour: executionLaborRate,
        packagingCostPerUnit: packagingFromFallback,
        standardYield,
        actualBatchOutput: batchOutput,
      });
      const rowByProduct = new Map(ingredientRows.map((row) => [row.productId, row]));
      const orderedRows = consumptionPlan.map((item) => {
        const row = rowByProduct.get(item.ingredientProductId);
        if (!row) {
          throw new LotAllocationError(`Missing ledger row for ${item.ingredientName}.`);
        }
        return row;
      });

      // Consume rows stay at FIFO ingredient cost. This output row and its lot
      // store the loaded unit cost (ingredients + labor + packaging), already
      // rounded once in computeScaledBatchCost. There is no labor/overhead
      // absorption account, so conversion cost is capitalized here. The batch
      // balances as output value = ingredient value + labor + packaging.
      const postedUnitOutputCost = fifoCostBreakdown.unitCost;
      const outputSnapshot = productYieldSnapshot({
        receivePackSize: outputPack.receivePackSize,
        splitFactor: outputPack.splitFactor,
        packUnit: dbRecipe.outputProduct.yieldUnit?.abbreviation ?? 'each',
      });
      await lockProductInventory(tx, recipeForBatch.outputProductId, LOC_DELI);
      const priorDeliOnHand = await readScopedLocationOnHand(
        tx,
        recipeForBatch.outputProductId,
        LOC_DELI,
        batchStoreScope
      );
      const outputRow = await tx.inventoryTransaction.create({
        data: {
          storeId: batchStoreId,
          productId: recipeForBatch.outputProductId,
          staffId,
          qtyChange: outputSellableQty,
          ...ledgerQtyCasesFields(outputQtyCases, outputSnapshot),
          transactionType: TX_PRODUCTION_OUTPUT,
          fromLocation: InventoryLocation.Kitchen_Prep,
          toLocation: LOC_DELI,
          unitCostAtTime: postedUnitOutputCost,
          referenceId: batchReferenceId,
          expirationDate,
          notes: productionOutputNotes({
            batchOutput,
            outputName: recipeForBatch.outputProductName,
            unitCost: postedUnitOutputCost,
            ingredientCost: ingredientBatchCost,
            laborCost: fifoCostBreakdown.laborCost,
            packagingCost: fifoCostBreakdown.packagingCost,
            staffNotes: resolved.notes,
          }),
        },
      });
      await createLotOnReceive(tx, {
        productId: recipeForBatch.outputProductId,
        location: LOC_DELI,
        qty: outputSellableQty,
        priorOnHand: priorDeliOnHand,
        unitCostAtTime: postedUnitOutputCost,
        expirationDate,
        receiveReferenceId: batchReferenceId,
        receiveTransactionId: outputRow.id,
        skipLock: true,
        storeId: batchStoreId,
      });
      const departmentIds = await loadDepartmentCodeMap(tx);
      const suggestedPrices = suggestRecipeRetailPrices(postedUnitOutputCost);
      const syncedRetailPrice =
        recipeForBatch.targetRetailPrice > 0
          ? recipeForBatch.targetRetailPrice
          : dbRecipe.outputProduct.retailPrice && dbRecipe.outputProduct.retailPrice > 0
            ? dbRecipe.outputProduct.retailPrice
            : suggestedPrices.margin40 ?? undefined;
      await tx.product.update({
        where: { id: recipeForBatch.outputProductId },
        data: {
          isManufactured: true,
          catalogActive: true,
          department: outputDepartment,
          ...(dbRecipe.outputProduct.departmentId == null
            ? departmentIdColumns(outputDepartment, departmentIds)
            : {}),
          // A zero unit cost would make the 35% and 40% floors (cost / 0.65 and cost / 0.60) $0.
          ...(postedUnitOutputCost > 0 ? { standardCost: postedUnitOutputCost } : {}),
          ...(syncedRetailPrice !== undefined
            ? {
                retailPrice: syncedRetailPrice,
                ...(dbRecipe.outputProduct.regularRetailPrice == null
                  ? { regularRetailPrice: syncedRetailPrice }
                  : {}),
              }
            : {}),
        },
      });

      const projectedGrossMarginPct =
        recipeForBatch.targetRetailPrice > 0
          ? Number(
              (
                ((recipeForBatch.targetRetailPrice - postedUnitOutputCost) /
                  recipeForBatch.targetRetailPrice) *
                100
              ).toFixed(2)
            )
          : 0;

      const expiredLotWarnings = buildExpiredLotWarnings(consumptionAllocationsForWarnings);
      const result: ManufacturingExecutionResult = {
        success: true,
        batch_reference_id: batchReferenceId,
        recipe_id: recipeForBatch.id,
        recipe_name: recipeForBatch.name,
        output_product_id: recipeForBatch.outputProductId,
        output_product_name: recipeForBatch.outputProductName,
        output_department: outputDepartment,
        location: LOC_DELI,
        standard_batch_yield: recipeForBatch.batchYieldQty,
        actual_batch_output: batchOutput,
        total_batch_cost: fifoCostBreakdown.totalBatchCost,
        unit_output_cost: postedUnitOutputCost,
        target_retail_price: recipeForBatch.targetRetailPrice,
        projected_gross_margin_pct: projectedGrossMarginPct,
        ingredients_consumed: consumptionPlan.map((item, idx) => ({
          ingredient_product_id: item.ingredientProductId,
          ingredient_name: item.ingredientName,
          unit: item.unit,
          bom_standard_qty: item.bomStandardQty,
          actual_qty_deducted: item.actualQtyToDeduct,
          variance_qty: item.varianceQty,
          moving_average_unit_cost: item.unitMovingAvgCost,
          ingredient_line_cost: Number((item.actualSellableQty * item.unitMovingAvgCost).toFixed(2)),
          ledger_transaction_id: orderedRows[idx]!.id,
        })),
        output_transaction: outputRow,
        executed_by_staff_id: staffId,
        executed_by_role: input.staffRole,
        timestamp: new Date().toISOString(),
        ...(expiredLotWarnings.length > 0 ? { expiredLotWarnings } : {}),
      };
      const plain = JSON.parse(JSON.stringify(result)) as ManufacturingExecutionResult;
      const posted = await tx.manufacturingOperation.updateMany({
        where: {
          id: operationId,
          status: ManufacturingOperationStatus.confirmed,
        },
        data: {
          status: ManufacturingOperationStatus.posted,
          totalCost: fifoCostBreakdown.totalBatchCost,
          outputQtyCases,
          response: plain as unknown as Prisma.InputJsonValue,
        },
      });
      if (posted.count !== 1) {
        throw new ManufacturingOperationConflictError();
      }
      return plain;
    });

    invalidateInventoryCaches();
    const warnings =
      stored.expiredLotWarnings && stored.expiredLotWarnings.length > 0
        ? stored.expiredLotWarnings
        : undefined;
    return { idempotent: false, result: stored, expiredLotWarnings: warnings };
  } catch (error) {
    if (error instanceof ManufacturingEarlyReplay) {
      return { idempotent: true, result: error.result };
    }
    if (
      error instanceof ManufacturingOperationConflictError ||
      error instanceof ProductionBatchStateError
    ) {
      throw error;
    }
    if (isUniqueViolation(error) && uniqueRetries < 1) {
      uniqueRetries += 1;
      continue;
    }
    if (isUniqueViolation(error)) {
      return replayCompletedOperation(operationId, payloadHash, staffId);
    }
    if (error instanceof LotAllocationError || error instanceof InventoryLedgerError) {
      throw new InventoryLedgerError(error.message, 'INSUFFICIENT_KITCHEN_PREP_STOCK', 409);
    }
    throw new InventoryLedgerError(
      error instanceof Error
        ? error.message
        : 'Manufacturing batch could not be written to the ledger.',
      'MFG_LEDGER_FAILED',
      500
    );
  }
  }
}
