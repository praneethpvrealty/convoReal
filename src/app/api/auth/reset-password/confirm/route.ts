import { NextResponse } from 'next/server';

import {
  claimReset,
  releaseReset,
  resolveResetToken,
} from '@/lib/auth/password-reset';
import { supabaseAdmin } from '@/lib/supabase/admin';

export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const { token, password } = await request.json();

    if (!token || typeof token !== 'string' || !password) {
      return NextResponse.json(
        { error: 'Token and password are required' },
        { status: 400 }
      );
    }

    if (typeof password !== 'string' || password.length < 6) {
      return NextResponse.json(
        { error: 'Password must be at least 6 characters long' },
        { status: 400 }
      );
    }

    const login = await resolveResetToken(token);

    if (!login) {
      return NextResponse.json(
        {
          error:
            'This password reset link is invalid or has expired. Please request a new one.',
        },
        { status: 400 }
      );
    }

    const holder = await claimReset(login);

    if (!holder) {
      return NextResponse.json(
        {
          error:
            'This password reset link has been used or is being used. Try your new password, or request a new link in a few minutes.',
        },
        { status: 409 }
      );
    }

    const { error } = await supabaseAdmin().auth.admin.updateUserById(
      login.userId,
      { password }
    );

    // After an unclear failure the change may still land, so the claim stays
    // until it expires.
    const refused = Boolean(
      error?.status && error.status >= 400 && error.status < 500
    );
    if (!error || refused) await releaseReset(login.userId, holder);

    if (error) {
      if (refused) {
        return NextResponse.json({ error: error.message }, { status: 400 });
      }
      throw error;
    }

    return NextResponse.json({ success: true });
  } catch {
    console.error('[reset-password] Password change failed');
    return NextResponse.json(
      {
        error:
          'We could not confirm the password change. Try your new password, or use the link again in a few minutes.',
      },
      { status: 500 }
    );
  }
}
