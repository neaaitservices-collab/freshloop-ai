import { normalizeCountReportEmailInput } from '@/lib/domains/stats/countReportEmailInput';
import {
  COUNT_REPORT_PDF_MAX_BYTES,
  assertCountReportPdfSize,
} from '@/lib/domains/inventory/countSessions/countReportPdf';

export type CountReportEmailFetch = typeof fetch;

export const COUNT_REPORT_EMAIL_TIMEOUT_MS = 15_000;

export type SendCountReportEmailInput = {
  to?: string;
  recipients?: string[];
  defaultEmail: string | null;
  subject: string;
  text: string;
  html: string;
  filename: string;
  pdfBytes: Uint8Array;
  fetchImpl?: CountReportEmailFetch;
};

export type SendCountReportEmailResult =
  | { ok: true; recipients: string[] }
  | {
      ok: false;
      code: 'EMAIL_NOT_CONFIGURED' | 'INVALID_RECIPIENTS' | 'EMAIL_SEND_FAILED' | 'PDF_TOO_LARGE';
      error: string;
    };

function splitRecipientText(value: string): string[] {
  return value
    .split(/[,;]/)
    .map((part) => part.trim())
    .filter(Boolean);
}

export function resolveCountReportRecipients(input: {
  to?: string;
  recipients?: string[];
  defaultEmail: string | null;
}): { ok: true; recipients: string[] } | { ok: false; error: string } {
  const raw: string[] = [];
  if (input.recipients && input.recipients.length > 0) {
    for (const entry of input.recipients) {
      raw.push(...splitRecipientText(entry));
    }
  } else if (input.to?.trim()) {
    raw.push(...splitRecipientText(input.to));
  } else if (input.defaultEmail?.trim()) {
    raw.push(input.defaultEmail.trim());
  }

  if (raw.length === 0) {
    return { ok: false, error: 'Enter 1 to 5 valid email addresses.' };
  }

  const recipients: string[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    const normalized = normalizeCountReportEmailInput(entry);
    if (!normalized.ok || !normalized.value) {
      return { ok: false, error: 'Enter 1 to 5 valid email addresses.' };
    }
    const key = normalized.value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    recipients.push(normalized.value);
  }

  if (recipients.length < 1 || recipients.length > 5) {
    return { ok: false, error: 'Enter 1 to 5 valid email addresses.' };
  }
  return { ok: true, recipients };
}

export async function sendCountReportEmail(
  input: SendCountReportEmailInput
): Promise<SendCountReportEmailResult> {
  const resolved = resolveCountReportRecipients({
    to: input.to,
    recipients: input.recipients,
    defaultEmail: input.defaultEmail,
  });
  if (!resolved.ok) {
    return { ok: false, code: 'INVALID_RECIPIENTS', error: resolved.error };
  }

  try {
    assertCountReportPdfSize(input.pdfBytes);
  } catch {
    return {
      ok: false,
      code: 'PDF_TOO_LARGE',
      error: 'Count report PDF is too large to download or email.',
    };
  }

  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    return { ok: false, code: 'EMAIL_NOT_CONFIGURED', error: "Email isn't set up." };
  }

  const fetchImpl = input.fetchImpl ?? fetch;
  const from = process.env.EMAIL_FROM ?? 'FreshLoop <onboarding@resend.dev>';
  try {
    const response = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(COUNT_REPORT_EMAIL_TIMEOUT_MS),
      body: JSON.stringify({
        from,
        to: resolved.recipients,
        subject: input.subject,
        text: input.text,
        html: input.html,
        attachments: [
          {
            filename: input.filename,
            content: Buffer.from(input.pdfBytes).toString('base64'),
            content_type: 'application/pdf',
          },
        ],
      }),
    });

    if (!response.ok) {
      const detail = await response.text();
      console.error('[FreshLoop] Count report email provider error', {
        status: response.status,
        detail: detail.slice(0, 500),
      });
      return {
        ok: false,
        code: 'EMAIL_SEND_FAILED',
        error: 'Could not send the count report.',
      };
    }
  } catch (error) {
    console.error('[FreshLoop] Count report email send failed', {
      error: error instanceof Error ? error.message : 'unknown',
    });
    return {
      ok: false,
      code: 'EMAIL_SEND_FAILED',
      error: 'Could not send the count report.',
    };
  }

  return { ok: true, recipients: resolved.recipients };
}

export { COUNT_REPORT_PDF_MAX_BYTES };
