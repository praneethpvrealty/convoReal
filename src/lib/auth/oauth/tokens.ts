import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export const ACCESS_TOKEN_PREFIX = 'cvr_at_';
export const REFRESH_TOKEN_PREFIX = 'cvr_rt_';
export const AUTHORIZATION_CODE_PREFIX = 'cvr_ac_';
export const CLIENT_SECRET_PREFIX = 'cvr_cs_';

export const ACCESS_TOKEN_TTL_SECONDS = 60 * 60;
export const REFRESH_TOKEN_TTL_SECONDS = 60 * 24 * 60 * 60;
export const AUTHORIZATION_CODE_TTL_SECONDS = 5 * 60;
export const REFRESH_REUSE_GRACE_MS = 60_000;

export type OAuthScope = 'read' | 'write';

export const OAUTH_SCOPES: readonly OAuthScope[] = ['read', 'write'] as const;

export interface MintedSecret {
  secret: string;
  hash: string;
}

export function hashSecret(secret: string): string {
  return createHash('sha256').update(secret, 'utf8').digest('hex');
}

export function mintSecret(prefix: string): MintedSecret {
  const secret = `${prefix}${randomBytes(32).toString('base64url')}`;
  return { secret, hash: hashSecret(secret) };
}

export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}

const PKCE_VERIFIER = /^[A-Za-z0-9\-._~]{43,128}$/;
const PKCE_CHALLENGE = /^[A-Za-z0-9\-_]{43}$/;

export function isPkceChallenge(value: string): boolean {
  return PKCE_CHALLENGE.test(value);
}

export function verifyPkce(verifier: string, challenge: string): boolean {
  if (!PKCE_VERIFIER.test(verifier)) return false;
  const computed = createHash('sha256')
    .update(verifier, 'ascii')
    .digest('base64url');
  return safeEqual(computed, challenge);
}

export function parseScopes(raw: string | null | undefined): OAuthScope[] {
  const requested = new Set((raw ?? '').split(/\s+/).filter(Boolean));
  const scopes: OAuthScope[] = ['read'];
  if (requested.size === 0 || requested.has('write')) scopes.push('write');
  return scopes;
}

export function expiresAt(ttlSeconds: number, now = Date.now()): string {
  return new Date(now + ttlSeconds * 1000).toISOString();
}
