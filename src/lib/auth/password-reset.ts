import { createHmac, timingSafeEqual } from 'node:crypto';

import { supabaseAdmin } from '@/lib/supabase/admin';

const LINK_LIFETIME_MS = 60 * 60 * 1000;
const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

interface ResetLogin {
  userId: string;
  state: string;
}

async function findLogin(
  by: { p_email: string } | { p_user_id: string }
): Promise<ResetLogin | null> {
  const { data, error } = await supabaseAdmin().rpc('password_reset_login', by);
  if (error) throw new Error(`Password reset lookup failed: ${error.message}`);
  const login = data?.[0];
  return login ? { userId: login.user_id, state: login.state } : null;
}

export const findLoginByEmail = (email: string) =>
  findLogin({ p_email: email });

function sign(payload: string, state: string): string {
  // eslint-disable-next-line convoreal/no-inline-service-role-client -- signs the reset token, not a client
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) throw new Error('SUPABASE_SERVICE_ROLE_KEY is not set');
  return createHmac('sha256', secret)
    .update(`${payload}.${state}`)
    .digest('hex');
}

export function createResetToken({ userId, state }: ResetLogin): string {
  const payload = `${userId}.${Date.now() + LINK_LIFETIME_MS}`;
  return Buffer.from(`${payload}.${sign(payload, state)}`).toString(
    'base64url'
  );
}

/** The user a token may reset, or null once it has expired or the login's
 *  password or email has changed since it was made. */
export async function resolveResetToken(token: string): Promise<string | null> {
  const parts = Buffer.from(token, 'base64url').toString('utf8').split('.');
  if (parts.length !== 3) return null;

  const [userId, expiresAt, signature] = parts;
  if (!UUID.test(userId) || !(Number(expiresAt) > Date.now())) return null;

  const login = await findLogin({ p_user_id: userId });
  if (!login) return null;

  const expected = Buffer.from(sign(`${userId}.${expiresAt}`, login.state));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given)
    ? userId
    : null;
}
