import { normalizeCountReportEmailInput } from '@/lib/domains/stats/countReportEmailInput';

export type CountReportEmailFetch = typeof fetch;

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
  | { ok: false; code: 'EMAIL_NOT_CONFIGURED' | 'INVALID_RECIPIENTS' | 'EMAIL_SEND_FAILED'; error: string };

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

  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    return { ok: false, code: 'EMAIL_NOT_CONFIGURED', error: "Email isn't set up." };
  }

  const fetchImpl = input.fetchImpl ?? fetch;
  const from = process.env.EMAIL_FROM ?? 'FreshLoop <onboarding@resend.dev>';
  const response = await fetchImpl('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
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
    return {
      ok: false,
      code: 'EMAIL_SEND_FAILED',
      error: `Could not send the count report. ${detail.slice(0, 180)}`.trim(),
    };
  }

  return { ok: true, recipients: resolved.recipients };
}
