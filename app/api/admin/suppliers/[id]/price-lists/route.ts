import { NextRequest, NextResponse } from 'next/server';
import { authErrorResponse } from '@/lib/auth/http';
import {
  requireInventoryManagerStaff,
  requireSharedCatalogEditor,
} from '@/lib/auth/guardRoute';
import { runWithAiScanContext } from '@/lib/domains/ai/aiScanContext';
import { apiErrorFromUnknown, logServerError } from '@/lib/domains/ai/apiError';
import { posStoreIdForAdminRequest } from '@/lib/domains/pos/operationalPosStore';
import {
  getOperationalStoreForRequest,
  type OperationalStoreScope,
} from '@/lib/domains/stores/operationalStoreScope';
import { operationalStoreOwnsRow } from '@/lib/domains/stores/operationalWriteStoreScope';
import { InventoryLedgerError } from '@/lib/domains/inventory/ledger';
import { matchPriceListRows } from '@/lib/domains/suppliers/priceListMatch';
import { parsePriceListUpload, type ParsedPriceListRow } from '@/lib/domains/suppliers/priceListParse';
import {
  isPriceListImageFileName,
  isPriceListPdfFileName,
  parsePriceListImageBuffer,
  parsePriceListPdfBuffer,
  PriceListOcrTimeoutError,
  priceListRowNeedsReview,
  priceListSourceUsesReviewFlow,
  type PdfParsedPriceListRow,
  validatePriceListLineEdit,
} from '@/lib/domains/suppliers/priceListPdf';
import { prisma } from '@/lib/db/prisma';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const MAX_CSV_BYTES = 5 * 1024 * 1024;
const MAX_PDF_BASE64_CHARS = 10 * 1024 * 1024 * 2;
const MAX_MULTI_UPLOAD_BYTES = 20 * 1024 * 1024;
const MAX_UPLOAD_FILES = 10;

const lineEditSchema = z
  .object({
    lineId: z.string().trim().min(1).max(128),
    rawName: z.string().trim().min(1).max(200),
    supplierSku: z.string().trim().max(64).nullable().optional(),
    packDescription: z.string().trim().max(120).nullable().optional(),
    unitCost: z.number().finite().min(0).max(999_999),
    unit: z.string().trim().min(1).max(24),
  })
  .strict();

const filePayloadSchema = z
  .object({
    fileName: z.string().trim().min(1).max(256),
    csvText: z.string().max(MAX_CSV_BYTES).optional(),
    fileBase64: z.string().max(MAX_PDF_BASE64_CHARS).optional(),
  })
  .strict();

const bodySchema = z
  .object({
    action: z.enum(['upload', 'activate', 'delete']),
    fileName: z.string().trim().min(1).max(256).optional(),
    csvText: z.string().max(MAX_CSV_BYTES).optional(),
    fileBase64: z.string().max(MAX_PDF_BASE64_CHARS).optional(),
    files: z.array(filePayloadSchema).min(1).max(MAX_UPLOAD_FILES).optional(),
    appendToListId: z.string().trim().max(128).optional(),
    listId: z.string().trim().max(128).optional(),
    lineEdits: z.array(lineEditSchema).max(500).optional(),
    excludedLineIds: z.array(z.string().trim().min(1).max(128)).max(500).optional(),
  })
  .strict()
  .superRefine((body, ctx) => {
    if (body.action === 'upload' && !body.files?.length && !body.fileName) {
      ctx.addIssue({
        code: 'custom',
        message: 'Upload requires fileName or files.',
        path: ['fileName'],
      });
    }
    if ((body.action === 'activate' || body.action === 'delete') && !body.listId) {
      ctx.addIssue({
        code: 'custom',
        message: 'listId is required for this action.',
        path: ['listId'],
      });
    }
  });

type RouteParams = { params: Promise<{ id: string }> };

type UploadFileInput = z.infer<typeof filePayloadSchema>;

function pdfUploadErrors(rows: PdfParsedPriceListRow[]): Array<{ line: number; error?: string; needsReview?: boolean }> {
  return rows
    .filter((row) => row.error || row.needsReview)
    .map((row) => ({ line: row.line, error: row.error, needsReview: row.needsReview }));
}

function csvUploadErrors(rows: ParsedPriceListRow[]): Array<{ line: number; error?: string }> {
  return rows.filter((row) => row.error).map((row) => ({ line: row.line, error: row.error }));
}

function combineSourceFileNames(fileNames: string[]): string {
  const joined = fileNames.join(' + ');
  if (joined.length <= 256) return joined;
  const suffix = '…';
  return joined.slice(0, 256 - suffix.length) + suffix;
}

function renumberRows<T extends { line: number }>(rows: T[], startAt: number): T[] {
  let line = startAt;
  return rows.map((row) => {
    line += 1;
    return { ...row, line };
  });
}

async function parseUploadFilePayload(
  payload: UploadFileInput
): Promise<{ rows: ParsedPriceListRow[] | PdfParsedPriceListRow[]; byteLength: number; reviewFlow: boolean }> {
  const { fileName, csvText, fileBase64 } = payload;
  if (isPriceListPdfFileName(fileName)) {
    if (!fileBase64) throw new Error('PDF upload requires file content.');
    const buffer = Buffer.from(fileBase64, 'base64');
    const parsed = await parsePriceListPdfBuffer(buffer);
    return { ...parsed, reviewFlow: true };
  }
  if (isPriceListImageFileName(fileName)) {
    if (!fileBase64) throw new Error('Image upload requires file content.');
    const buffer = Buffer.from(fileBase64, 'base64');
    const parsed = await parsePriceListImageBuffer(buffer);
    return { ...parsed, reviewFlow: true };
  }
  const parsed = await parsePriceListUpload({ fileName, csvText, fileBase64 });
  return { ...parsed, reviewFlow: false };
}

function uploadPayloadsFromBody(json: z.infer<typeof bodySchema>): UploadFileInput[] {
  if (json.files && json.files.length > 0) return json.files;
  if (json.fileName) {
    return [
      {
        fileName: json.fileName,
        csvText: json.csvText,
        fileBase64: json.fileBase64,
      },
    ];
  }
  return [];
}

function listErrorsForUpload(
  rows: Array<ParsedPriceListRow | PdfParsedPriceListRow>,
  reviewFlow: boolean
): Array<{ line: number; error?: string; needsReview?: boolean }> {
  if (reviewFlow) return pdfUploadErrors(rows as PdfParsedPriceListRow[]);
  return csvUploadErrors(rows as ParsedPriceListRow[]);
}

function priceListVisibleToRequest(
  list: { storeId: string },
  scope: OperationalStoreScope
): boolean {
  if (!scope.multiStore) return true;
  return operationalStoreOwnsRow(list.storeId, scope);
}

function storeFilterForLists(scope: OperationalStoreScope) {
  return scope.multiStore ? { storeId: scope.storeId } : {};
}

export async function GET(req: NextRequest, { params }: RouteParams) {
  try {
    await requireInventoryManagerStaff();
    const scope = await getOperationalStoreForRequest();
    const { id: supplierId } = await params;
    const listId = req.nextUrl.searchParams.get('listId')?.trim();
    if (listId) {
      const list = await prisma.supplierPriceList.findFirst({
        where: { id: listId, supplierId, ...storeFilterForLists(scope) },
        include: {
          lines: {
            orderBy: { createdAt: 'asc' },
            include: { product: { select: { id: true, name: true } } },
          },
        },
      });
      if (!list || !priceListVisibleToRequest(list, scope)) {
        return NextResponse.json({ success: false, error: 'Price list was not found.' }, { status: 404 });
      }
      const errors = list.lines
        .filter((line) => priceListRowNeedsReview(line))
        .map((line, index) => ({
          line: index + 1,
          error: 'Needs review',
          needsReview: true,
        }));
      return NextResponse.json({
        success: true,
        list,
        errors,
        reviewBlocked: priceListSourceUsesReviewFlow(list.sourceFileName, list.lines),
      });
    }
    const rows = await prisma.supplierPriceList.findMany({
      where: { supplierId, ...storeFilterForLists(scope) },
      orderBy: { createdAt: 'desc' },
      take: 12,
      select: {
        id: true,
        status: true,
        sourceFileName: true,
        effectiveFrom: true,
        createdAt: true,
        _count: { select: { lines: true } },
      },
    });
    return NextResponse.json({ success: true, lists: rows });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Price lists could not be loaded.');
  }
}

export async function POST(req: NextRequest, { params }: RouteParams) {
  try {
    const actor = await requireSharedCatalogEditor();
    return await runWithAiScanContext(
      { feature: 'price_list_ocr', userId: actor.id, pageCount: null },
      async () => {
    const scope = await getOperationalStoreForRequest();
    const limited = assertMutationRateLimit(actor.id, 'supplier-price-list', 20);
    if (limited) return limited;
    const { id: supplierId } = await params;
    const supplier = await prisma.supplier.findUnique({ where: { id: supplierId }, select: { id: true } });
    if (!supplier) {
      return NextResponse.json({ success: false, error: 'Supplier was not found.' }, { status: 404 });
    }
    const json = bodySchema.parse(await req.json());

    if (json.action === 'delete' && json.listId) {
      const existing = await prisma.supplierPriceList.findFirst({
        where: { id: json.listId, supplierId, ...storeFilterForLists(scope) },
        select: { id: true, status: true, storeId: true },
      });
      if (!existing || !priceListVisibleToRequest(existing, scope)) {
        return NextResponse.json({ success: false, error: 'Price list was not found.' }, { status: 404 });
      }
      if (existing.status !== 'DRAFT') {
        return NextResponse.json(
          { success: false, error: 'Only draft price lists can be deleted.' },
          { status: 400 }
        );
      }
      await prisma.$transaction([
        prisma.supplierPriceListLine.deleteMany({ where: { listId: existing.id } }),
        prisma.supplierPriceList.delete({ where: { id: existing.id } }),
      ]);
      return NextResponse.json({ success: true });
    }

    if (json.action === 'upload') {
      const payloads = uploadPayloadsFromBody(json);
      if (payloads.length === 0) {
        return NextResponse.json({ success: false, error: 'No files to upload.' }, { status: 400 });
      }
      let totalBytes = 0;
      const parsedChunks: Array<{
        rows: Array<ParsedPriceListRow | PdfParsedPriceListRow>;
        byteLength: number;
        reviewFlow: boolean;
        fileName: string;
      }> = [];
      try {
        for (const payload of payloads) {
          const parsed = await parseUploadFilePayload(payload);
          const isPdf = isPriceListPdfFileName(payload.fileName);
          const isImage = isPriceListImageFileName(payload.fileName);
          const maxBytes = isPdf || isImage ? 10 * 1024 * 1024 : MAX_CSV_BYTES;
          const limitMessage = isPdf || isImage ? 'File exceeds 10 MB.' : 'File exceeds 5 MB.';
          if (parsed.byteLength > maxBytes) {
            return NextResponse.json({ success: false, error: limitMessage }, { status: 400 });
          }
          totalBytes += parsed.byteLength;
          parsedChunks.push({ ...parsed, fileName: payload.fileName });
        }
      } catch (cause) {
        if (cause instanceof PriceListOcrTimeoutError) {
          logServerError('price-list-pdf-ocr', cause, { supplierId });
          return NextResponse.json({ success: false, error: cause.message }, { status: 504 });
        }
        const message = cause instanceof Error ? cause.message : 'File could not be parsed.';
        return NextResponse.json({ success: false, error: message }, { status: 400 });
      }
      if (totalBytes > MAX_MULTI_UPLOAD_BYTES) {
        return NextResponse.json({ success: false, error: 'Combined upload exceeds 20 MB.' }, { status: 400 });
      }

      let lineOffset = 0;
      const combinedRows: Array<ParsedPriceListRow | PdfParsedPriceListRow> = [];
      let anyReviewFlow = false;
      for (const chunk of parsedChunks) {
        const numbered = renumberRows(chunk.rows, lineOffset);
        lineOffset = numbered.length > 0 ? numbered[numbered.length - 1]!.line : lineOffset;
        combinedRows.push(...numbered);
        anyReviewFlow = anyReviewFlow || chunk.reviewFlow;
      }
      const sourceFileName = combineSourceFileNames(parsedChunks.map((chunk) => chunk.fileName));
      const matches = await matchPriceListRows(prisma, supplierId, combinedRows);
      const matchByLine = new Map(matches.map((row) => [row.line, row]));
      const storeId = await posStoreIdForAdminRequest();

      if (json.appendToListId) {
        const draft = await prisma.supplierPriceList.findFirst({
          where: {
            id: json.appendToListId,
            supplierId,
            status: 'DRAFT',
            ...storeFilterForLists(scope),
          },
          include: { _count: { select: { lines: true } } },
        });
        if (!draft || !priceListVisibleToRequest(draft, scope)) {
          return NextResponse.json({ success: false, error: 'Draft list was not found.' }, { status: 404 });
        }
        const existingCount = await prisma.supplierPriceListLine.count({ where: { listId: draft.id } });
        const appendRows = renumberRows(
          parsedChunks.flatMap((chunk) => chunk.rows),
          existingCount
        );
        const appendMatches = await matchPriceListRows(prisma, supplierId, appendRows);
        const appendMatchByLine = new Map(appendMatches.map((row) => [row.line, row]));
        const mergedSource = combineSourceFileNames([
          draft.sourceFileName,
          ...parsedChunks.map((chunk) => chunk.fileName),
        ]);
        await prisma.supplierPriceListLine.createMany({
          data: appendRows.map((row) => ({
            listId: draft.id,
            supplierSku: row.supplierSku,
            rawName: row.rawName,
            packDescription: row.packDescription,
            unitCost: row.unitCost,
            unit: row.unit,
            productId: appendMatchByLine.get(row.line)?.productId ?? null,
          })),
        });
        const list = await prisma.supplierPriceList.update({
          where: { id: draft.id },
          data: { sourceFileName: mergedSource },
          include: {
            lines: {
              orderBy: { createdAt: 'asc' },
              include: { product: { select: { id: true, name: true } } },
            },
          },
        });
        const reviewFlow = priceListSourceUsesReviewFlow(list.sourceFileName, list.lines);
        const errors = list.lines
          .filter((line) => priceListRowNeedsReview(line))
          .map((line, index) => ({
            line: index + 1,
            error: 'Needs review',
            needsReview: true,
          }));
        const appendErrors = listErrorsForUpload(appendRows, parsedChunks.some((chunk) => chunk.reviewFlow));
        return NextResponse.json({
          success: true,
          list,
          matches: appendMatches,
          errors: appendErrors.length > 0 ? appendErrors : errors,
          reviewBlocked: reviewFlow,
        });
      }

      const list = await prisma.supplierPriceList.create({
        data: {
          storeId,
          supplierId,
          effectiveFrom: new Date(),
          uploadedBy: actor.id,
          status: 'DRAFT',
          sourceFileName,
          lines: {
            create: combinedRows.map((row) => ({
              supplierSku: row.supplierSku,
              rawName: row.rawName,
              packDescription: row.packDescription,
              unitCost: row.unitCost,
              unit: row.unit,
              productId: matchByLine.get(row.line)?.productId ?? null,
            })),
          },
        },
        include: {
          lines: {
            include: { product: { select: { id: true, name: true } } },
          },
        },
      });
      const errors = listErrorsForUpload(combinedRows, anyReviewFlow);
      return NextResponse.json({
        success: true,
        list,
        matches,
        errors,
        reviewBlocked: anyReviewFlow,
      });
    }

    if (json.action === 'activate' && json.listId) {
      const draft = await prisma.supplierPriceList.findFirst({
        where: { id: json.listId, supplierId, ...storeFilterForLists(scope) },
        include: { lines: true },
      });
      if (!draft || !priceListVisibleToRequest(draft, scope)) {
        return NextResponse.json({ success: false, error: 'Draft list was not found.' }, { status: 404 });
      }
      const reviewFlow = priceListSourceUsesReviewFlow(draft.sourceFileName, draft.lines);
      if (reviewFlow) {
        const excluded = new Set(json.excludedLineIds ?? []);
        if (excluded.size > 0) {
          await prisma.supplierPriceListLine.deleteMany({
            where: { listId: draft.id, id: { in: [...excluded] } },
          });
        }
        const edits = new Map((json.lineEdits ?? []).map((row) => [row.lineId, row]));
        const remaining = await prisma.supplierPriceListLine.findMany({ where: { listId: draft.id } });
        for (const line of remaining) {
          const edit = edits.get(line.id);
          if (!edit) continue;
          const validated = validatePriceListLineEdit(edit);
          if (!validated.ok) {
            return NextResponse.json({ success: false, error: validated.error }, { status: 400 });
          }
          await prisma.supplierPriceListLine.update({
            where: { id: line.id },
            data: {
              rawName: validated.row.rawName,
              supplierSku: validated.row.supplierSku,
              packDescription: validated.row.packDescription,
              unitCost: validated.row.unitCost,
              unit: validated.row.unit,
            },
          });
        }
        const refreshed = await prisma.supplierPriceListLine.findMany({ where: { listId: draft.id } });
        if (refreshed.length === 0) {
          return NextResponse.json(
            { success: false, error: 'Add at least one price list line before activating.' },
            { status: 400 }
          );
        }
        if (refreshed.some((line) => priceListRowNeedsReview(line))) {
          return NextResponse.json(
            {
              success: false,
              error: 'Resolve or exclude every flagged line before activating this list.',
            },
            { status: 400 }
          );
        }
      }
      await prisma.$transaction([
        prisma.supplierPriceList.updateMany({
          where: { supplierId, status: 'ACTIVE', ...storeFilterForLists(scope) },
          data: { status: 'SUPERSEDED' },
        }),
        prisma.supplierPriceList.update({
          where: { id: json.listId },
          data: { status: 'ACTIVE' },
        }),
      ]);
      const list = await prisma.supplierPriceList.findUnique({
        where: { id: json.listId },
        include: { lines: { include: { product: { select: { id: true, name: true } } } } },
      });
      return NextResponse.json({ success: true, list });
    }
    return NextResponse.json({ success: false, error: 'Invalid action.' }, { status: 400 });
      },
    );
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    if (error instanceof InventoryLedgerError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.statusCode });
    }
    return apiErrorFromUnknown(error, 'Price list request failed.');
  }
}