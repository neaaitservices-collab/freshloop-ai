import { NextRequest, NextResponse } from 'next/server';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import { authErrorResponse } from '@/lib/auth/http';
import { requireManagerStaff } from '@/lib/auth/guardRoute';
import {
  CATALOG_IMPORT_MAX_BYTES,
  importCatalogCsv,
} from '@/lib/domains/inventory/catalogCsvImport';
import { parseJsonBody } from '@/lib/security/parseJsonBody';
import { catalogImportBodySchema } from '@/lib/security/schemas/inventory';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const actor = await requireManagerStaff();
    const limited = assertMutationRateLimit(actor.id, 'catalog-import', 20);
    if (limited) return limited;
    const declared = Number(req.headers.get('content-length') ?? '0');
    if (declared > CATALOG_IMPORT_MAX_BYTES + 64_000) {
      return NextResponse.json(
        { success: false, error: 'That CSV is too large. The limit is 2 MB.' },
        { status: 413 }
      );
    }
    const body = await parseJsonBody(req, catalogImportBodySchema);
    const result = await importCatalogCsv({
      csv: body.csv,
      dryRun: body.dryRun === true,
    });
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    const message = error instanceof Error ? error.message : 'Catalog import failed.';
    const status = message.includes('too large') ? 413 : 400;
    if (status === 400) {
      return NextResponse.json({ success: false, error: message }, { status });
    }
    return apiErrorFromUnknown(error, message);
  }
}