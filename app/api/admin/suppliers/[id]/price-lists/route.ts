import { NextRequest, NextResponse } from 'next/server';
import { authErrorResponse } from '@/lib/auth/http';
import { requireManagerStaff } from '@/lib/auth/guardRoute';
import { apiErrorFromUnknown, logServerError } from '@/lib/domains/ai/apiError';
import { callerStoreId } from '@/lib/domains/inventory/saleStoreScope';
import { InventoryLedgerError } from '@/lib/domains/inventory/ledger';
import { matchPriceListRows } from '@/lib/domains/suppliers/priceListMatch';
import { parsePriceListUpload, type ParsedPriceListRow } from '@/lib/domains/suppliers/priceListParse';
import {
  isPriceListPdfFileName,
  parsePriceListPdfBuffer,
  PriceListOcrTimeoutError,
  priceListRowNeedsReview,
  type PdfParsedPriceListRow,
  validatePriceListLineEdit,
} from '@/lib/domains/suppliers/priceListPdf';
import { prisma } from '@/lib/db/prisma';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const MAX_CSV_BYTES = 5 * 1024 * 1024;
const MAX_PDF_BASE64_CHARS = 10 * 1024 * 1024 * 2;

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

const bodySchema = z
  .object({
    action: z.enum(['upload', 'activate']),
    fileName: z.string().trim().min(1).max(256),
    csvText: z.string().max(MAX_CSV_BYTES).optional(),
    fileBase64: z.string().max(MAX_PDF_BASE64_CHARS).optional(),
    listId: z.string().trim().max(128).optional(),
    lineEdits: z.array(lineEditSchema).max(500).optional(),
    excludedLineIds: z.array(z.string().trim().min(1).max(128)).max(500).optional(),
  })
  .strict();

type RouteParams = { params: Promise<{ id: string }> };

function pdfUploadErrors(rows: PdfParsedPriceListRow[]): Array<{ line: number; error?: string; needsReview?: boolean }> {
  return rows
    .filter((row) => row.error || row.needsReview)
    .map((row) => ({ line: row.line, error: row.error, needsReview: row.needsReview }));
}

export async function GET(_req: NextRequest, { params }: RouteParams) {
  try {
    await requireManagerStaff();
    const { id: supplierId } = await params;
    const rows = await prisma.supplierPriceList.findMany({
      where: { supplierId },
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
    const actor = await requireManagerStaff();
    const limited = assertMutationRateLimit(actor.id, 'supplier-price-list', 20);
    if (limited) return limited;
    const { id: supplierId } = await params;
    const supplier = await prisma.supplier.findUnique({ where: { id: supplierId }, select: { id: true } });
    if (!supplier) {
      return NextResponse.json({ success: false, error: 'Supplier was not found.' }, { status: 404 });
    }
    const json = bodySchema.parse(await req.json());
    if (json.action === 'upload') {
      const isPdf = isPriceListPdfFileName(json.fileName);
      let parsed: { rows: ParsedPriceListRow[] | PdfParsedPriceListRow[]; byteLength: number };
      try {
        if (isPdf) {
          if (!json.fileBase64) throw new Error('PDF upload requires file content.');
          const buffer = Buffer.from(json.fileBase64, 'base64');
          parsed = await parsePriceListPdfBuffer(buffer);
        } else {
          parsed = parsePriceListUpload({
            fileName: json.fileName,
            csvText: json.csvText,
            fileBase64: json.fileBase64,
          });
        }
      } catch (cause) {
        if (cause instanceof PriceListOcrTimeoutError) {
          logServerError('price-list-pdf-ocr', cause, { supplierId });
          return NextResponse.json({ success: false, error: cause.message }, { status: 504 });
        }
        const message = cause instanceof Error ? cause.message : 'File could not be parsed.';
        return NextResponse.json({ success: false, error: message }, { status: 400 });
      }
      const maxBytes = isPdf ? 10 * 1024 * 1024 : MAX_CSV_BYTES;
      const limitMessage = isPdf ? 'File exceeds 10 MB.' : 'File exceeds 5 MB.';
      if (parsed.byteLength > maxBytes) {
        return NextResponse.json({ success: false, error: limitMessage }, { status: 400 });
      }
      const matches = await matchPriceListRows(prisma, supplierId, parsed.rows);
      const matchByLine = new Map(matches.map((row) => [row.line, row]));
      const storeId = await callerStoreId(prisma);
      const list = await prisma.supplierPriceList.create({
        data: {
          storeId,
          supplierId,
          effectiveFrom: new Date(),
          uploadedBy: actor.id,
          status: 'DRAFT',
          sourceFileName: json.fileName,
          lines: {
            create: parsed.rows.map((row) => ({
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
      if (isPdf) {
        const pdfRows = parsed.rows as PdfParsedPriceListRow[];
        const errors = pdfUploadErrors(pdfRows);
        return NextResponse.json({
          success: true,
          list,
          matches,
          errors,
          reviewBlocked: errors.length > 0,
        });
      }
      return NextResponse.json({
        success: true,
        list,
        matches,
        errors: parsed.rows
          .filter((row) => row.error)
          .map((row) => ({ line: row.line, error: row.error })),
      });
    }
    if (json.action === 'activate' && json.listId) {
      const draft = await prisma.supplierPriceList.findFirst({
        where: { id: json.listId, supplierId },
        include: { lines: true },
      });
      if (!draft) {
        return NextResponse.json({ success: false, error: 'Draft list was not found.' }, { status: 404 });
      }
      const isPdfDraft = isPriceListPdfFileName(draft.sourceFileName);
      if (isPdfDraft) {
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
              error: 'Resolve or exclude every flagged PDF line before activating this list.',
            },
            { status: 400 }
          );
        }
      }
      await prisma.$transaction([
        prisma.supplierPriceList.updateMany({
          where: { supplierId, status: 'ACTIVE' },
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
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    if (error instanceof InventoryLedgerError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.statusCode });
    }
    return apiErrorFromUnknown(error, 'Price list request failed.');
  }
}