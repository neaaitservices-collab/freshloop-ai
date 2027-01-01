import { NextRequest, NextResponse } from 'next/server';
import { authErrorResponse } from '@/lib/auth/http';
import { requireInventoryManagerStaff } from '@/lib/auth/guardRoute';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import { loadCountReportData } from '@/lib/domains/inventory/countSessions/countReportData';
import {
  assertCountReportPdfSize,
  buildCountReportPdf,
  countReportPdfFilename,
} from '@/lib/domains/inventory/countSessions/countReportPdf';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';
import { countSessionIdSchema } from '@/lib/security/schemas/countSessions';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

type RouteParams = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: RouteParams) {
  try {
    const actor = await requireInventoryManagerStaff();
    const limited = assertMutationRateLimit(actor.id, 'countReportPdf', 30);
    if (limited) return limited;
    const { id } = await params;
    const sessionId = countSessionIdSchema.parse(id);
    const data = await loadCountReportData(sessionId);
    const pdfBytes = await buildCountReportPdf(data);
    assertCountReportPdfSize(pdfBytes);
    const filename = countReportPdfFilename({
      scopeLabel: data.departmentLabel,
      isoDate: data.countDate,
    });
    return new NextResponse(Buffer.from(pdfBytes), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Could not generate the count report PDF.');
  }
}
