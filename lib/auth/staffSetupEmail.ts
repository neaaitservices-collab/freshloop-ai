import { sendStaffEmail } from '@/lib/auth/sendStaffEmail';

function escapeHtmlAttribute(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export async function sendStaffSetupEmail(input: {
  to: string;
  name: string;
  setupUrl: string;
}): Promise<{ sent: boolean }> {
  if (!process.env.RESEND_API_KEY) {
    return { sent: false };
  }

  try {
    const text = [
      `Hi ${input.name.trim() || 'there'},`,
      '',
      'Set up your FreshLoop staff password using this one-time link (expires in 1 hour):',
      input.setupUrl,
      '',
      'If you did not expect this email, ask your manager.',
    ].join('\n');

    const displayName = escapeHtmlAttribute(input.name.trim() || 'there');
    const setupHref = escapeHtmlAttribute(input.setupUrl);

    await sendStaffEmail({
      to: input.to,
      subject: 'Set up your FreshLoop password',
      text,
      html: `<p>Hi ${displayName},</p><p><a href="${setupHref}">Set up your FreshLoop password</a></p><p>This link expires in 1 hour.</p>`,
    });
    return { sent: true };
  } catch (error) {
    console.warn('[FreshLoop] Staff setup email failed', {
      to: input.to,
      error: error instanceof Error ? error.message : 'unknown',
    });
    return { sent: false };
  }
}