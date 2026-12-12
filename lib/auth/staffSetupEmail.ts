import { sendStaffEmail } from '@/lib/auth/sendStaffEmail';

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

    await sendStaffEmail({
      to: input.to,
      subject: 'Set up your FreshLoop password',
      text,
      html: `<p>Hi ${input.name.trim() || 'there'},</p><p><a href="${input.setupUrl}">Set up your FreshLoop password</a></p><p>This link expires in 1 hour.</p>`,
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