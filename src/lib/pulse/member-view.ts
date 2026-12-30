import { createHmac, timingSafeEqual } from 'node:crypto';

const TTL_MS = 10 * 60 * 1000;
const TOKEN_RE = /^(\d{13})\.([A-Za-z0-9_-]{43})$/;

function sign(accountId: string, expiresAt: string): Buffer {
  const hex = process.env.ENCRYPTION_KEY;
  if (!hex || hex.length !== 64) {
    throw new Error('ENCRYPTION_KEY must be a 64-character hex string');
  }
  return createHmac('sha256', Buffer.from(hex, 'hex'))
    .update(`member-view:${accountId.toLowerCase()}:${expiresAt}`)
    .digest();
}

export function mintMemberViewToken(accountId: string): string {
  const expiresAt = String(Date.now() + TTL_MS);
  return `${expiresAt}.${sign(accountId, expiresAt).toString('base64url')}`;
}

export function isMemberView(accountId: string, token: unknown): boolean {
  if (typeof token !== 'string') return false;
  const match = TOKEN_RE.exec(token);
  if (!match || Number(match[1]) <= Date.now()) return false;
  const supplied = Buffer.from(match[2], 'base64url');
  const expected = sign(accountId, match[1]);
  return (
    supplied.length === expected.length && timingSafeEqual(supplied, expected)
  );
}
