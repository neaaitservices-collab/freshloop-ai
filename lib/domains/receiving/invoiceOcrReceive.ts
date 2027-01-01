import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { InventoryLedgerError, prisma } from '@/lib/domains/inventory/ledger';
import { invalidateInventoryCaches } from '@/lib/domains/inventory/inventoryCache';
import { receivingDepartmentCode } from '@/lib/domains/inventory/receivingDepartment';
import { departmentCodeSchema } from '@/lib/security/schemas/departmentCode';
import {
  applyOcrDraftResolutions,
  draftPostingBlockers,
  isZeroDollarDraftLine,
  type OcrDraftResolution,
} from '@/lib/domains/receiving/invoiceOcrDraft';
import {
  type OcrDraftLine,
  type OcrDraftPayload,
} from '@/lib/domains/receiving/invoiceOcrCommit';
import { INVOICE_PRODUCT_RESOLUTION_HINT } from '@/lib/domains/receiving/invoiceLineReview';
import { packMeasureUnitFromChoice } from '@/lib/domains/receiving/invoiceNewItemFields';
import { draftLinePostingCatalog } from '@/lib/domains/receiving/draftLineReceivingFields';
import { postInvoiceReceiptBatch } from '@/lib/domains/receiving/invoiceReceiptBatch';
import {
  assertReceivingDepartmentsChosen,
  loadKnownReceivingDepartmentCodes,
  validateReceivingLogPostInput,
  ZERO_DOLLAR_REVIEW_REASON,
  type ReceivingLogPostInput,
  type ReceivingLogPostResult,
} from '@/lib/domains/receiving/receivingLogPost';
import { gateStoredOcrDraft } from '@/lib/domains/receiving/sampleReceivingGuard';
import {
  draftVisibleInOperationalStore,
  loadOperationalDraftScope,
} from '@/lib/domains/receiving/invoiceDraftStoreScope';
import { loadProductCatalog } from '@/lib/domains/catalog/productCatalog';
import {
  applySupplierMatchWrites,
  loadActiveSupplierProductLinks,
  planSupplierMatchWrites,
  reapplySupplierLinks,
  type SupplierProductLinkRef,
} from '@/lib/domains/receiving/supplierProductMatch';
import { getSupplierNameById } from '@/lib/domains/suppliers/suppliers';

const receiveResolutionsSchema = z
  .object({
    vendorName: z.string().trim().min(1).max(256).optional(),
    invoiceNumber: z.string().trim().min(1).max(128).optional(),
    invoiceDate: z.string().trim().min(1).max(32).optional(),
    lines: z
      .array(
        z
          .object({
            index: z.number().int().nonnegative().max(500),
            line_name: z.string().trim().min(1).max(256).optional(),
            quantity: z.number().finite().positive().max(1_000_000).optional(),
            department: departmentCodeSchema.optional(),
            unit_cost: z.number().finite().nonnegative().max(1_000_000).optional(),
            case_pack_size: z.number().finite().positive().max(1_000_000).optional(),
            packSize: z.number().finite().positive().max(1_000_000).optional(),
            splitFactor: z.number().finite().positive().max(1_000_000).optional(),
            product_id: z.preprocess(blankProductId, z.string().min(1).max(128).optional()),
            remember: z.boolean().optional(),
            unlink: z.boolean().optional(),
            create_new: z.boolean().optional(),
            retail_price: z.number().finite().nonnegative().max(1_000_000).optional(),
            pack_unit: z.string().trim().min(1).max(16).optional(),
            shelf_life_days: z.number().int().min(1).max(365).optional(),
          })
          .strict()
      )
      .max(500)
      .optional(),
  })
  .strict();

type ReceiveResolutions = z.infer<typeof receiveResolutionsSchema>;

function blankProductId(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

export const OCR_CLIENT_COPY_REJECTED =
  'Stock was not posted. There is no accepted invoice scan on the server. The browser copy of the scan cannot add stock.';

export const OCR_DRAFT_NOT_ACCEPTED =
  'Stock was not posted. Accept the saved invoice scan before it can be received.';

export interface OcrDraftRecord {
  id: string;
  staffId: string;
  payload: unknown;
  expiresAt: Date;
  consumedAt: Date | null;
}

export interface InvoiceOcrReceiveFailure {
  ok: false;
  status: 400 | 404 | 409;
  error: string;
  code: string;
  details?: unknown;
}

export interface InvoiceOcrReceiveSuccess {
  ok: true;
  lines: ReceivingLogPostInput[];
  results: ReceivingLogPostResult[];
}

export interface InvoiceOcrPostEntry {
  line: ReceivingLogPostInput;
  draftLineIndex: number;
}

export interface InvoiceOcrReceiveDeps {
  findDraft: (id: string) => Promise<OcrDraftRecord | null>;
  postLines: (input: {
    draft: OcrDraftRecord;
    resolved: OcrDraftPayload;
    entries: InvoiceOcrPostEntry[];
    actorId: string;
    /** Draft indexes for $0 review lines. They are not stock posts, and they still count as covered. */
    skippedReviewIndexes?: number[];
  }) => Promise<ReceivingLogPostResult[]>;
  /** Present on the live receive path. Tests that stub postLines skip the lookup. */
  loadSupplierLinks?: (supplierId: string) => Promise<SupplierProductLinkRef[]>;
  loadCatalog?: () => Promise<Array<{ id: string; name: string }>>;
}

export function isInvoiceOcrReceiveRequest(body: unknown): boolean {
  if (!body || typeof body !== 'object') return false;
  const record = body as Record<string, unknown>;
  if (record.invoiceOcr === true) return true;
  if (typeof record.draftId === 'string' && record.draftId.trim().length > 0) return true;
  return record.acceptDraft !== undefined;
}

function failure(
  status: InvoiceOcrReceiveFailure['status'],
  error: string,
  code: string,
  details?: unknown
): InvoiceOcrReceiveFailure {
  return details === undefined ? { ok: false, status, error, code } : { ok: false, status, error, code, details };
}

/** Every stored line index is in postedLineIndexes. */
export function draftIsFullyPosted(payload: unknown): boolean {
  if (!payload || typeof payload !== 'object') return false;
  const lines = (payload as { lines?: unknown }).lines;
  if (!Array.isArray(lines) || lines.length === 0) return false;
  const posted = new Set([...postedLineIndexes(payload), ...skippedReviewIndexes(payload)]);
  return lines.every((_, index) => posted.has(index));
}

/** Expired, consumed, and sample drafts fail before any stock write. */
export function draftReceiveBlock(draft: {
  consumedAt: Date | null;
  expiresAt: Date;
  payload: unknown;
}): InvoiceOcrReceiveFailure | null {
  const payload =
    draft.payload && typeof draft.payload === 'object'
      ? (draft.payload as { invoiceNumber?: string | null; vendorName?: string | null })
      : {};
  if (draft.consumedAt) {
    if (draftIsFullyPosted(draft.payload)) {
      return failure(409, 'This scan was already received.', 'DRAFT_ALREADY_RECEIVED');
    }
    return failure(409, 'This scan was discarded.', 'OCR_DRAFT_DISCARDED');
  }
  const gate = gateStoredOcrDraft({ expiresAt: draft.expiresAt, payload });
  if (gate.ok) return null;
  const code = /expired/i.test(gate.error)
    ? 'OCR_DRAFT_EXPIRED'
    : gate.status === 404
      ? 'OCR_DRAFT_MISSING'
      : 'OCR_DRAFT_BLOCKED';
  return failure(gate.status, gate.error, code);
}

function draftPackSize(line: OcrDraftLine): number {
  const pack = Number(line.case_pack_size);
  if (Number.isFinite(pack) && pack > 0 && pack <= 1_000_000) return pack;
  return 1;
}

/** Writes pack and split onto the draft before the posting gate reads those lines. */
function applyPackResolutions(
  payload: OcrDraftPayload,
  edits: Map<number, { packSize?: number; splitFactor?: number }>
): OcrDraftPayload {
  if (edits.size === 0) return payload;
  return {
    ...payload,
    lines: payload.lines.map((line, index) => {
      const edit = edits.get(index);
      if (!edit) return line;
      const scannedPack = draftPackSize(line);
      const nextPack = edit.packSize ?? scannedPack;
      const nextSplit = edit.splitFactor ?? 1;
      if (nextPack === scannedPack && nextSplit === 1) return line;
      return {
        ...line,
        case_pack_size: nextPack,
        split_factor: nextSplit,
        pack_needs_manager: true,
        pack_edited_by: undefined,
      };
    }),
  };
}

function readPayload(raw: unknown): OcrDraftPayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const payload = raw as Partial<OcrDraftPayload>;
  if (!Array.isArray(payload.lines)) return null;
  return {
    vendorName: typeof payload.vendorName === 'string' ? payload.vendorName : '',
    invoiceNumber: typeof payload.invoiceNumber === 'string' ? payload.invoiceNumber : '',
    invoiceDate: typeof payload.invoiceDate === 'string' ? payload.invoiceDate : '',
    ...(payload.invoiceDateNeedsConfirm === true
      ? {
          invoiceDateNeedsConfirm: true,
          ...(typeof payload.invoiceDateConfirmReason === 'string' && payload.invoiceDateConfirmReason.trim()
            ? { invoiceDateConfirmReason: payload.invoiceDateConfirmReason }
            : {}),
        }
      : {}),
    totalAmount: Number(payload.totalAmount) || 0,
    departmentBreakdown:
      payload.departmentBreakdown && typeof payload.departmentBreakdown === 'object'
        ? payload.departmentBreakdown
        : {},
    lines: payload.lines as OcrDraftLine[],
  };
}

function readIndexList(raw: unknown, key: 'postedLineIndexes' | 'skippedReviewIndexes'): number[] {
  if (!raw || typeof raw !== 'object') return [];
  const value = (raw as Record<string, unknown>)[key];
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((entry): entry is number => Number.isInteger(entry) && entry >= 0))];
}

function postedLineIndexes(raw: unknown): number[] {
  return readIndexList(raw, 'postedLineIndexes');
}

function skippedReviewIndexes(raw: unknown): number[] {
  return readIndexList(raw, 'skippedReviewIndexes');
}

export interface PostedByRecord {
  index: number;
  actorId: string;
  at: string;
}

export function readPostedBy(raw: unknown): PostedByRecord[] {
  if (!raw || typeof raw !== 'object') return [];
  const value = (raw as { postedBy?: unknown }).postedBy;
  if (!Array.isArray(value)) return [];
  const records: PostedByRecord[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') continue;
    const row = entry as { index?: unknown; actorId?: unknown; at?: unknown };
    if (!Number.isInteger(row.index) || typeof row.actorId !== 'string' || typeof row.at !== 'string') continue;
    records.push({ index: row.index as number, actorId: row.actorId, at: row.at });
  }
  return records;
}

/** Stored JSON for a successful post. No new columns. */
export function payloadWithPostedLines(
  payload: OcrDraftPayload,
  raw: unknown,
  indexes: number[],
  actorId: string,
  at: string
): OcrDraftPayload & { postedLineIndexes: number[]; postedBy: PostedByRecord[] } {
  const postedBy = readPostedBy(raw);
  return {
    ...payload,
    postedLineIndexes: [...postedLineIndexes(raw), ...indexes],
    postedBy: [...postedBy, ...indexes.map((index) => ({ index, actorId, at }))],
  };
}

function requestItems(body: Record<string, unknown>): unknown[] {
  if (Array.isArray(body.items)) return body.items;
  return [body];
}

interface ClientReceiveLine {
  draftLineIndex?: number;
  externalLogId?: string;
  retailUnit?: string;
  marginMode?: string;
  customMarginPercent?: number;
  currentRetailPrice?: number;
  caseRetailPrice?: number | null;
  department?: string;
  screenDepartment?: string;
  category?: string;
  supplierId?: string;
}

function readClientLine(raw: unknown): ClientReceiveLine | null {
  if (!raw || typeof raw !== 'object') return null;
  const row = raw as Record<string, unknown>;
  const margin = row.marginMode;
  return {
    draftLineIndex: typeof row.draftLineIndex === 'number' ? row.draftLineIndex : undefined,
    externalLogId: typeof row.externalLogId === 'string' ? row.externalLogId : undefined,
    retailUnit: typeof row.retailUnit === 'string' ? row.retailUnit : undefined,
    marginMode: margin === '35' || margin === '40' || margin === 'custom' ? margin : undefined,
    customMarginPercent: typeof row.customMarginPercent === 'number' ? row.customMarginPercent : undefined,
    currentRetailPrice: typeof row.currentRetailPrice === 'number' ? row.currentRetailPrice : undefined,
    caseRetailPrice:
      typeof row.caseRetailPrice === 'number' || row.caseRetailPrice === null
        ? (row.caseRetailPrice as number | null)
        : undefined,
    department: typeof row.department === 'string' ? row.department : undefined,
    screenDepartment: typeof row.screenDepartment === 'string' ? row.screenDepartment : undefined,
    category: typeof row.category === 'string' ? row.category : undefined,
    supplierId: typeof row.supplierId === 'string' ? row.supplierId : undefined,
  };
}

function gapResolutions(
  payload: OcrDraftPayload,
  items: Array<{ index: number; department?: string }>,
  knownDepartmentCodes?: ReadonlySet<string>
): OcrDraftResolution {
  const lines: NonNullable<OcrDraftResolution['lines']> = [];
  for (const item of items) {
    const line = payload.lines[item.index];
    const department = receivingDepartmentCode(item.department, knownDepartmentCodes);
    if (!line || !department) continue;
    if (line.department_assumed || !line.department) {
      lines.push({ index: item.index, department });
    }
  }
  return lines.length > 0 ? { lines } : {};
}

function idempotentLine(entry: InvoiceOcrPostEntry): ReceivingLogPostResult {
  return {
    externalLogId: entry.line.externalLogId,
    itemName: entry.line.itemName,
    stock: {
      posted: true,
      idempotent: true,
      unitsAdded: 0,
      onHand: 0,
      productId: entry.line.productId ?? '',
      productName: entry.line.itemName,
      transactionId: '',
      reason: 'This invoice line was already received. Stock was not added again.',
    },
  };
}

function accountDraftLines(
  resolved: OcrDraftPayload,
  raw: unknown,
  postedNow: number[],
  skippedNow: number[],
  actorId: string,
  at: string
): OcrDraftPayload & { postedLineIndexes?: number[]; postedBy?: PostedByRecord[]; skippedReviewIndexes?: number[] } {
  const withPosted =
    postedNow.length > 0
      ? payloadWithPostedLines(resolved, raw, postedNow, actorId, at)
      : {
          ...resolved,
          postedLineIndexes: postedLineIndexes(raw),
          postedBy: readPostedBy(raw),
        };
  const skipped = [...new Set([...skippedReviewIndexes(raw), ...skippedNow])];
  return skipped.length > 0 ? { ...withPosted, skippedReviewIndexes: skipped } : withPosted;
}

async function postDraftLines(input: {
  draft: OcrDraftRecord;
  resolved: OcrDraftPayload;
  entries: InvoiceOcrPostEntry[];
  actorId: string;
  skippedReviewIndexes?: number[];
}): Promise<ReceivingLogPostResult[]> {
  const supplierId = input.entries.find((entry) => entry.line.supplierId)?.line.supplierId;
  const supplierName = supplierId ? await getSupplierNameById(supplierId) : null;
  await assertReceivingDepartmentsChosen(
    input.entries.map((entry) => entry.line),
    supplierName
  );

  const results = await prisma.$transaction(
    async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{ payload: unknown; consumed_at: Date | null; expires_at: Date }>
      >`
        SELECT payload, consumed_at, expires_at FROM invoice_ocr_drafts WHERE id = ${input.draft.id} FOR UPDATE
      `;
      if (!locked[0]) {
        throw new InventoryLedgerError(
          'Invoice scan was not found. Scan the invoice again.',
          'OCR_DRAFT_MISSING',
          404
        );
      }
      const lockedPayload = readPayload(locked[0].payload);
      if (!lockedPayload) {
        throw new InventoryLedgerError(
          'The saved invoice scan could not be read. Scan the invoice again.',
          'OCR_DRAFT_UNREADABLE',
          409
        );
      }
      const blocked = draftReceiveBlock({
        consumedAt: locked[0].consumed_at ? new Date(locked[0].consumed_at) : null,
        expiresAt: new Date(locked[0].expires_at),
        payload: locked[0].payload,
      });
      if (blocked) {
        throw new InventoryLedgerError(blocked.error, blocked.code, blocked.status);
      }
      const already = new Set(postedLineIndexes(locked[0].payload));
      const skippedNow = input.skippedReviewIndexes ?? [];
      const rows: ReceivingLogPostResult[] = [];
      const postedNow: number[] = [];
      const pendingPost: InvoiceOcrPostEntry[] = [];
      for (const entry of input.entries) {
        if (already.has(entry.draftLineIndex)) {
          rows.push(idempotentLine(entry));
          continue;
        }
        pendingPost.push(entry);
      }
      if (pendingPost.length > 0) {
        const settled = await postInvoiceReceiptBatch(
          tx,
          pendingPost.map((entry) => entry.line),
          {
            staffId: input.actorId,
            supplierName,
            supplierId,
          }
        );
        for (let i = 0; i < pendingPost.length; i++) {
          const row = settled.postedRows[i];
          if (!row?.stock.posted) {
            throw new InventoryLedgerError(row?.stock.reason ?? 'Stock was not updated.', 'DELIVERY_CONFLICT', 409);
          }
          rows.push(row);
          postedNow.push(pendingPost[i]!.draftLineIndex);
        }
      }
      const covered = new Set([...already, ...postedNow, ...skippedReviewIndexes(locked[0].payload), ...skippedNow]);
      const fullyPosted =
        lockedPayload.lines.length > 0 && lockedPayload.lines.every((_, index) => covered.has(index));
      const skippedChanged = skippedNow.some((index) => !skippedReviewIndexes(locked[0].payload).includes(index));
      if (supplierId && postedNow.length > 0) {
        const remembered = postedNow
          .map((index) => input.resolved.lines[index])
          .filter((line): line is OcrDraftLine => Boolean(line));
        const rememberedIds = [
          ...new Set(remembered.map((line) => line.product_id.trim()).filter((id) => id.length > 0)),
        ];
        const rememberedProducts = rememberedIds.length
          ? await tx.product.findMany({
              where: { id: { in: rememberedIds } },
              select: { id: true, packMeasureUnit: true, receivePackSize: true, unitType: true },
            })
          : [];
        const rememberedById = new Map(rememberedProducts.map((row) => [row.id, row]));
        const rememberedWithPack = remembered.map((line) => {
          const product = rememberedById.get(line.product_id.trim());
          if (!product) return line;
          return {
            ...line,
            pack_measure_unit: product.packMeasureUnit,
            receive_pack_size: product.receivePackSize,
            unit_type: product.unitType,
          };
        });
        await applySupplierMatchWrites(
          tx,
          supplierId,
          input.actorId,
          planSupplierMatchWrites(rememberedWithPack, supplierId)
        );
      }
      if (postedNow.length > 0 || skippedChanged || fullyPosted) {
        await tx.invoiceOcrDraft.updateMany({
          where: { id: input.draft.id, consumedAt: null },
          data: {
            ...(postedNow.length > 0 || skippedChanged
              ? {
                  payload: accountDraftLines(
                    input.resolved,
                    locked[0].payload,
                    postedNow,
                    skippedNow,
                    input.actorId,
                    new Date().toISOString()
                  ) as unknown as Prisma.InputJsonValue,
                }
              : {}),
            ...(fullyPosted ? { consumedAt: new Date() } : {}),
          },
        });
      }
      return rows;
    },
    { timeout: 20_000 }
  );
  invalidateInventoryCaches();
  return results;
}

async function reapplyChosenSupplierLinks(
  payload: OcrDraftPayload,
  supplierId: string,
  deps: InvoiceOcrReceiveDeps
): Promise<OcrDraftPayload> {
  if (!supplierId || !deps.loadSupplierLinks) return payload;
  const links = await deps.loadSupplierLinks(supplierId);
  const needsCatalog =
    links.length > 0 ||
    payload.lines.some(
      (line) =>
        line.unlink_match === true || line.match_source === 'code' || line.match_source === 'learned_name'
    );
  if (!needsCatalog) return payload;
  const catalog = deps.loadCatalog ? await deps.loadCatalog() : [];
  return { ...payload, lines: reapplySupplierLinks(payload.lines, links, catalog) };
}

const defaultDeps: InvoiceOcrReceiveDeps = {
  findDraft: async (id) => {
    const row = await prisma.invoiceOcrDraft.findUnique({
      where: { id },
      select: { id: true, staffId: true, payload: true, expiresAt: true, consumedAt: true, storeId: true },
    });
    if (!row) return null;
    const scope = await loadOperationalDraftScope();
    if (!draftVisibleInOperationalStore(row.storeId, scope)) return null;
    const { storeId: _storeId, ...rest } = row;
    void _storeId;
    return rest;
  },
  postLines: postDraftLines,
  loadSupplierLinks: loadActiveSupplierProductLinks,
  loadCatalog: loadProductCatalog,
};

/**
 * Posts an invoice scan from the stored draft.
 * Client quantities, costs, names, and product ids are not read.
 * Pack size comes from the stored line. A pack or split change is accepted only as a resolution.
 * Explicit `resolutions` are the only user edits applied to the stored scan.
 */
export async function receiveAcceptedInvoiceOcr(input: {
  actorId: string;
  actorIsManager: boolean;
  body: Record<string, unknown>;
  deps?: InvoiceOcrReceiveDeps;
}): Promise<InvoiceOcrReceiveSuccess | InvoiceOcrReceiveFailure> {
  const deps = input.deps ?? defaultDeps;
  const body = input.body;
  const draftId = typeof body.draftId === 'string' ? body.draftId.trim() : '';
  if (!draftId) {
    return failure(400, OCR_CLIENT_COPY_REJECTED, 'OCR_DRAFT_REQUIRED');
  }

  const draft = await deps.findDraft(draftId);
  if (!draft) {
    return failure(404, 'Invoice scan was not found. Scan the invoice again.', 'OCR_DRAFT_MISSING');
  }
  if (body.acceptDraft !== true) {
    return failure(409, OCR_DRAFT_NOT_ACCEPTED, 'OCR_DRAFT_NOT_ACCEPTED');
  }

  const stored = readPayload(draft.payload);
  if (!stored) {
    return failure(409, 'The saved invoice scan could not be read. Scan the invoice again.', 'OCR_DRAFT_UNREADABLE');
  }
  const knownDepartmentCodes = await loadKnownReceivingDepartmentCodes();
  const blocked = draftReceiveBlock({
    consumedAt: draft.consumedAt,
    expiresAt: draft.expiresAt,
    payload: draft.payload,
  });
  if (blocked) return blocked;

  let resolutions: ReceiveResolutions = {};
  if (body.resolutions !== undefined) {
    const parsed = receiveResolutionsSchema.safeParse(body.resolutions);
    if (!parsed.success) {
      return failure(400, 'Those invoice corrections could not be read.', 'OCR_RESOLUTION_INVALID');
    }
    resolutions = parsed.data;
  }
  const packEdits = new Map<number, { packSize?: number; splitFactor?: number }>();
  for (const edit of resolutions.lines ?? []) {
    if (edit.packSize !== undefined || edit.splitFactor !== undefined) {
      packEdits.set(edit.index, { packSize: edit.packSize, splitFactor: edit.splitFactor });
    }
  }
  const draftResolutions: OcrDraftResolution = {
    vendorName: resolutions.vendorName,
    invoiceNumber: resolutions.invoiceNumber,
    invoiceDate: resolutions.invoiceDate,
    lines: resolutions.lines?.map((edit) => ({
      index: edit.index,
      line_name: edit.line_name,
      quantity: edit.quantity,
      department: edit.department
        ? receivingDepartmentCode(edit.department, knownDepartmentCodes) ?? undefined
        : undefined,
      unit_cost: edit.unit_cost,
      case_pack_size: edit.case_pack_size,
      product_id: edit.product_id,
      remember: edit.remember,
      unlink: edit.unlink,
      create_new: edit.create_new,
      retail_price: edit.retail_price,
      pack_unit: edit.pack_unit,
      shelf_life_days: edit.shelf_life_days,
    })),
  };

  const rawItems = requestItems(body);
  if (rawItems.length === 0) {
    return failure(400, 'Choose the invoice lines to receive from the saved scan.', 'OCR_LINES_REQUIRED');
  }
  const clientLines: ClientReceiveLine[] = [];
  for (const raw of rawItems) {
    const line = readClientLine(raw);
    if (!line) return failure(400, 'One invoice line could not be read.', 'OCR_LINE_UNREADABLE');
    clientLines.push(line);
  }
  const indexed: Array<ClientReceiveLine & { index: number }> = [];
  for (const line of clientLines) {
    if (typeof line.draftLineIndex !== 'number' || !Number.isInteger(line.draftLineIndex)) {
      return failure(400, 'A line in this request is not on the saved invoice scan.', 'OCR_LINE_NOT_ON_DRAFT');
    }
    indexed.push({ ...line, index: line.draftLineIndex });
  }
  const seen = new Set<number>();
  for (const line of indexed) {
    if (!Number.isInteger(line.index) || line.index < 0 || line.index >= stored.lines.length) {
      return failure(400, 'A line in this request is not on the saved invoice scan.', 'OCR_LINE_NOT_ON_DRAFT');
    }
    if (seen.has(line.index)) {
      return failure(400, 'The same saved invoice line was sent more than once.', 'OCR_LINE_DUPLICATE');
    }
    seen.add(line.index);
  }

  const actor = {
    actorIsManager: input.actorIsManager,
    manualReviewOverride: body.manualReviewOverride === true,
  };
  const resolvedBase = applyOcrDraftResolutions(
    applyOcrDraftResolutions(stored, gapResolutions(stored, indexed, knownDepartmentCodes), actor),
    draftResolutions,
    actor
  );
  const packed = applyPackResolutions(resolvedBase, packEdits);
  const supplierId = typeof body.supplierId === 'string' ? body.supplierId.trim() : '';
  const resolved = await reapplyChosenSupplierLinks(packed, supplierId, deps);
  const blockers = draftPostingBlockers(resolved, actor);
  if (blockers.length > 0) {
    return failure(409, blockers[0] ?? OCR_DRAFT_NOT_ACCEPTED, 'OCR_DRAFT_BLOCKED');
  }
  if (actor.actorIsManager) {
    for (const line of resolved.lines) {
      if (line.pack_needs_manager) line.pack_edited_by = input.actorId;
    }
  }

  const entries: InvoiceOcrPostEntry[] = [];
  const skipped: ReceivingLogPostResult[] = [];
  const skippedReviewIndexes: number[] = [];
  for (const client of indexed) {
    const line = resolved.lines[client.index];
    if (!line) {
      return failure(400, 'A line in this request is not on the saved invoice scan.', 'OCR_LINE_NOT_ON_DRAFT');
    }
    if (isZeroDollarDraftLine(line)) {
      skippedReviewIndexes.push(client.index);
      skipped.push({
        externalLogId: client.externalLogId,
        itemName: line.line_name?.trim() || 'Line',
        stock: { posted: false, reason: ZERO_DOLLAR_REVIEW_REASON },
      });
      continue;
    }
    if (!(line.quantity > 0)) {
      skipped.push({
        externalLogId: client.externalLogId,
        itemName: line.line_name?.trim() || 'Line',
        stock: { posted: false, reason: 'Quantity was not read, so this line was not posted.' },
      });
      continue;
    }
    if (!Number.isFinite(line.unit_cost) || line.unit_cost < 0 || line.unit_cost > 1_000_000) {
      return failure(409, 'The saved invoice scan has a cost that cannot be posted.', 'OCR_DRAFT_BLOCKED');
    }
    const posting = draftLinePostingCatalog(line);
    if (posting.blocked) {
      return failure(409, INVOICE_PRODUCT_RESOLUTION_HINT, 'PRODUCT_UNRESOLVED');
    }
    const splitFactor = line.split_factor ?? 1;
    const validated = validateReceivingLogPostInput({
      itemName: line.line_name?.trim() || 'Invoice line',
      productId: posting.productId,
      casesReceived: posting.casesReceived,
      caseCost: posting.caseCost,
      packSize: posting.packSize,
      splitFactor,
      catalogCreateNew: posting.catalogCreateNew,
      retailUnit: (line.create_new === true && line.pack_unit
        ? packMeasureUnitFromChoice(line.pack_unit)
        : client.retailUnit) as ReceivingLogPostInput['retailUnit'],
      marginMode: client.marginMode as ReceivingLogPostInput['marginMode'],
      customMarginPercent: client.customMarginPercent,
      currentRetailPrice:
        line.create_new === true && typeof line.retail_price === 'number'
          ? line.retail_price
          : client.currentRetailPrice,
      caseRetailPrice: client.caseRetailPrice,
      supplierId: supplierId || client.supplierId,
      ...(line.department_assumed
        ? { departmentAssumed: true }
        : line.department
          ? { department: line.department }
          : {}),
      ...(client.category ? { category: client.category } : {}),
      ...(client.screenDepartment ? { screenDepartment: client.screenDepartment } : {}),
      externalLogId: client.externalLogId,
      ...(line.unit?.trim() ? { originalUnitAbbrev: line.unit.trim() } : {}),
      ...(typeof body.packChangeChoice === 'string' ? { packChangeChoice: body.packChangeChoice } : {}),
      ...(typeof body.pack_change_choice === 'string' ? { pack_change_choice: body.pack_change_choice } : {}),
    }, knownDepartmentCodes);
    if (!validated.ok) return failure(400, validated.error, 'OCR_LINE_INVALID');
    entries.push({ line: validated.input, draftLineIndex: client.index });
  }

  if (entries.length === 0 && skippedReviewIndexes.length === 0) {
    return { ok: true, lines: [], results: skipped };
  }

  try {
    const posted = await deps.postLines({
      draft,
      resolved,
      entries,
      actorId: input.actorId,
      skippedReviewIndexes,
    });
    return { ok: true, lines: entries.map((entry) => entry.line), results: [...skipped, ...posted] };
  } catch (error) {
    if (error instanceof InventoryLedgerError && error.code === 'DEPARTMENT_REQUIRED') throw error;
    if (error instanceof InventoryLedgerError) {
      const status = error.statusCode === 404 ? 404 : error.statusCode === 409 ? 409 : 400;
      return failure(status, error.message, error.code, error.details);
    }
    throw error;
  }
}
