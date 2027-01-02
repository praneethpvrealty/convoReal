import { createHash } from 'node:crypto';

import { after, NextResponse } from 'next/server';

import {
  createResetToken,
  findLoginByEmail,
  type ResetLogin,
} from '@/lib/auth/password-reset';
import { isEmailConfigured, sendTransactionalEmail } from '@/lib/email';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';

function getClientIp(request: Request): string {
  const xff = request.headers.get('x-forwarded-for');
  if (xff) return xff.split(',')[0].trim();
  return request.headers.get('x-real-ip')?.trim() || 'unknown';
}

async function sendResetEmail(
  email: string,
  login: ResetLogin,
  siteUrl: string
) {
  const token = createResetToken(login);
  const resetLink = `${siteUrl}/reset-password#token=${token}`;

  // Build the email template
  const appName = process.env.NEXT_PUBLIC_DEFAULT_WEBSITE_NAME || 'ConvoReal';
  const emailSubject = `Reset your ${appName} password`;
  const emailHtml = `
      <div style="font-family: system-ui, -apple-system, sans-serif; max-width: 570px; margin: 0 auto; padding: 32px 24px; color: #0f172a; background-color: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; box-shadow: 0 4px 6px -1px rgb(0 0 0 / 0.05);">
        <h2 style="color: #7c3aed; margin-top: 0; margin-bottom: 16px; font-size: 20px; font-weight: 700; text-align: center;">Reset Your Password</h2>
        <p style="font-size: 15px; line-height: 1.6; color: #475569; margin-bottom: 24px;">
          You requested to reset your password for your <strong>${appName}</strong> account. Click the button below to choose a new password:
        </p>
        <div style="text-align: center; margin-bottom: 28px;">
          <a href="${resetLink}" style="display: inline-block; background-color: #7c3aed; color: #ffffff !important; padding: 12px 32px; border-radius: 8px; text-decoration: none; font-weight: 600; font-size: 15px; box-shadow: 0 4px 10px rgba(124, 58, 237, 0.25);">
            Reset Password
          </a>
        </div>
        <p style="font-size: 13px; line-height: 1.6; color: #64748b; margin-bottom: 20px;">
          If you did not request a password reset, you can safely ignore this email. This link is valid for 1 hour.
        </p>
        <hr style="border: 0; border-top: 1px solid #e2e8f0; margin-bottom: 20px;" />
        <p style="font-size: 12px; line-height: 1.5; color: #94a3b8; text-align: center; margin: 0;">
          If you're having trouble with the button above, copy and paste the link below into your web browser:
        </p>
        <p style="font-size: 11px; line-height: 1.5; color: #64748b; text-align: center; word-break: break-all; margin-top: 8px; margin-bottom: 0;">
          <a href="${resetLink}" style="color: #7c3aed; text-decoration: underline;">${resetLink}</a>
        </p>
      </div>
    `;

  if (process.env.NODE_ENV === 'development' && !isEmailConfigured()) {
    console.log(`[reset-password] Reset link: ${resetLink}`);
    return;
  }

  const { success } = await sendTransactionalEmail({
    to: email,
    subject: emailSubject,
    html: emailHtml,
  });
  if (!success) console.error('[reset-password] Reset email was not sent');
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const email = typeof body?.email === 'string' ? body.email.trim() : '';

    if (!email) {
      return NextResponse.json({ error: 'Email is required' }, { status: 400 });
    }

    if (!isEmailConfigured() && process.env.NODE_ENV !== 'development') {
      return NextResponse.json(
        { error: 'Email service not configured' },
        { status: 503 }
      );
    }

    const byIp = await checkRateLimit(
      `password-reset-ip:${getClientIp(request)}`,
      RATE_LIMITS.passwordResetIp
    );
    if (!byIp.success) return rateLimitResponse(byIp);

    const emailKey = createHash('sha256')
      .update(email.toLowerCase())
      .digest('hex');
    const byEmail = await checkRateLimit(
      `password-reset:${emailKey}`,
      RATE_LIMITS.passwordReset
    );
    if (!byEmail.success) return rateLimitResponse(byEmail);

    const login = await findLoginByEmail(email);

    // The answer never depends on whether there is a login, and the email goes
    // out after it, so neither its failure nor its delay shows who has one.
    if (login) {
      const siteUrl = (
        process.env.NEXT_PUBLIC_SITE_URL?.trim() || new URL(request.url).origin
      ).replace(/\/+$/, '');
      after(async () => {
        try {
          await sendResetEmail(login.email, login, siteUrl);
        } catch {
          console.error('[reset-password] Reset email was not sent');
        }
      });
    }

    return NextResponse.json({ success: true });
  } catch {
    console.error('[reset-password] Request failed');
    return NextResponse.json(
      { error: 'Something went wrong. Please try again.' },
      { status: 500 }
    );
  }
}
