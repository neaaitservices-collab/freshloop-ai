import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authErrorResponse } from '@/lib/auth/http';
import { requireInventoryManagerStaff } from '@/lib/auth/guardRoute';
import { apiError, apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import { formatDepartmentSummaryEmailBody } from '@/lib/domains/inventory/countSessions/countReportByDepartment';
import { loadCountReportData } from '@/lib/domains/inventory/countSessions/countReportData';
import {
  assertCountReportPdfSize,
  buildCountReportPdf,
  countReportPdfFilename,
} from '@/lib/domains/inventory/countSessions/countReportPdf';
import {
  resolveCountReportRecipients,
  sendCountReportEmail,
} from '@/lib/domains/inventory/countSessions/sendCountReportEmail';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';
import { countSessionIdSchema } from '@/lib/security/schemas/countSessions';
import { InvalidJsonBodyError } from '@/lib/security/parseJsonBody';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

type RouteParams = { params: Promise<{ id: string }> };

const emailBodySchema = z
  .object({
    to: z.string().max(1000).optional(),
    recipients: z.array(z.string().max(320)).max(5).optional(),
  })
  .strict()
  .optional();

async function parseOptionalEmailBody(req: NextRequest): Promise<z.infer<typeof emailBodySchema>> {
  const rawText = await req.text();
  if (!rawText.trim()) return undefined;
  let raw: unknown;
  try {
    raw = JSON.parse(rawText) as unknown;
  } catch {
    throw new InvalidJsonBodyError();
  }
  return emailBodySchema.parse(raw);
}

export async function POST(req: NextRequest, { params }: RouteParams) {
  try {
    const actor = await requireInventoryManagerStaff();
    const limited = assertMutationRateLimit(actor.id, 'countReportEmail', 12);
    if (limited) return limited;

    const { id } = await params;
    const sessionId = countSessionIdSchema.parse(id);
    const body = await parseOptionalEmailBody(req);
    const data = await loadCountReportData(sessionId);
    const resolved = resolveCountReportRecipients({
      to: body?.to,
      recipients: body?.recipients,
      defaultEmail: data.countReportEmail,
    });
    if (!resolved.ok) {
      return apiError(resolved.error, 400);
    }

    const pdfBytes = await buildCountReportPdf(data);
    assertCountReportPdfSize(pdfBytes);
    const filename = countReportPdfFilename({
      scopeLabel: data.departmentLabel,
      isoDate: data.countDate,
    });
    const emailBody = formatDepartmentSummaryEmailBody({
      storeName: data.storeName,
      departmentLabel: data.departmentLabel,
      status: data.session.status,
      countDate: data.countDate,
      submittedByName: data.submittedByName,
      submittedAt: data.session.submittedAt,
      approvedByName: data.approvedByName,
      approvedAt: data.session.approvedAt,
      summary: data.summary,
      departmentReport: data.departmentReport,
    });
    const subject = `Physical Count Report - ${data.departmentLabel} - ${data.countDate}`;

    const sent = await sendCountReportEmail({
      recipients: resolved.recipients,
      defaultEmail: data.countReportEmail,
      subject,
      text: emailBody.text,
      html: emailBody.html,
      filename,
      pdfBytes,
    });

    if (!sent.ok && sent.code === 'EMAIL_NOT_CONFIGURED') {
      return NextResponse.json({ success: false, error: "Email isn't set up." }, { status: 503 });
    }
    if (!sent.ok && sent.code === 'INVALID_RECIPIENTS') {
      return apiError(sent.error, 400);
    }
    if (!sent.ok && sent.code === 'PDF_TOO_LARGE') {
      return apiError(sent.error, 413);
    }
    if (!sent.ok) {
      return apiError('Could not send the count report.', 502);
    }

    return NextResponse.json({
      success: true,
      recipients: sent.recipients,
      filename,
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Could not email the count report.');
  }
}
