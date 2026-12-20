import {
  GMAIL_COMPOSE_URL_LIMIT,
  MAILTO_URL_LIMIT,
  singleSupplierEmail,
} from '@/components/features/orders/supplierMail';

export const COUNT_REPORT_TRUNCATED_NOTE = (dropped: number) =>
  `…(+${dropped} more lines, see the printed report)`;

function composeHref(to: string, subject: string, body: string): { gmailUrl: string; mailtoUrl: string } {
  const encodedTo = encodeURIComponent(to);
  const encodedSubject = encodeURIComponent(subject);
  const encodedBody = encodeURIComponent(body);
  return {
    gmailUrl: `https://mail.google.com/mail/?view=cm&fs=1&to=${encodedTo}&su=${encodedSubject}&body=${encodedBody}`,
    mailtoUrl: `mailto:${to}?subject=${encodedSubject}&body=${encodedBody}`,
  };
}

function hrefsFit(to: string, subject: string, body: string): boolean {
  const hrefs = composeHref(to, subject, body);
  return hrefs.mailtoUrl.length <= MAILTO_URL_LIMIT && hrefs.gmailUrl.length <= GMAIL_COMPOSE_URL_LIMIT;
}

export function buildCountReportCompose(input: {
  to: string;
  subject: string;
  headerLines: string[];
  lineEntries: string[];
}):
  | { ok: false; error: string }
  | { ok: true; mailtoUrl: string; gmailUrl: string; truncated: boolean; includedLines: number } {
  const to = singleSupplierEmail(input.to);
  if (!to) return { ok: false, error: 'Enter one valid email address.' };

  const headerBlock = input.headerLines.join('\n');
  const capped = input.lineEntries.slice(0, 25);

  const tryBody = (lines: string[], note: string | null) => {
    const bodyParts = [headerBlock, ...lines];
    if (note) bodyParts.push('', note);
    return bodyParts.join('\n');
  };

  const headerOnly = tryBody([], null);
  if (!hrefsFit(to, input.subject, headerOnly)) {
    return { ok: false, error: 'Report header is too long for a mail link.' };
  }

  let included = capped.length;
  let note: string | null = null;
  const totalDropped = input.lineEntries.length - capped.length;

  while (included >= 0) {
    const lines = capped.slice(0, included);
    const droppedFromCap = totalDropped;
    const droppedFromBudget = capped.length - included;
    const dropped = droppedFromCap + droppedFromBudget;
    note = dropped > 0 ? COUNT_REPORT_TRUNCATED_NOTE(dropped) : null;
    const body = tryBody(lines, note);
    if (hrefsFit(to, input.subject, body)) {
      const hrefs = composeHref(to, input.subject, body);
      return {
        ok: true,
        mailtoUrl: hrefs.mailtoUrl,
        gmailUrl: hrefs.gmailUrl,
        truncated: dropped > 0,
        includedLines: lines.length,
      };
    }
    included -= 1;
  }

  return { ok: false, error: 'Report is too long for a mail link. Print the PDF instead.' };
}