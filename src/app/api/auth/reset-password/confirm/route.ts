import { NextResponse } from 'next/server';

import { resolveResetToken } from '@/lib/auth/password-reset';
import { supabaseAdmin } from '@/lib/supabase/admin';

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

    const userId = await resolveResetToken(token);

    if (!userId) {
      return NextResponse.json(
        {
          error:
            'This password reset link is invalid or has expired. Please request a new one.',
        },
        { status: 400 }
      );
    }

    const admin = supabaseAdmin();

    const { error } = await admin.auth.admin.updateUserById(userId, {
      password,
    });

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
