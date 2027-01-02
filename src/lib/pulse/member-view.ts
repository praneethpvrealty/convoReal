import { createHmac, timingSafeEqual } from 'node:crypto';

const TTL_MS = 10 * 60 * 1000;
export const MEMBER_SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const TOKEN_RE = /^(\d{13})\.([A-Za-z0-9_-]{43})$/;

function sign(subject: string, expiresAt: string): Buffer {
  const hex = process.env.ENCRYPTION_KEY;
  if (!hex || hex.length !== 64) {
    throw new Error('ENCRYPTION_KEY must be a 64-character hex string');
  }
  return createHmac('sha256', Buffer.from(hex, 'hex'))
    .update(`member-view:${subject.toLowerCase()}:${expiresAt}`)
    .digest();
}

function mint(subject: string, ttlMs: number): string {
  const expiresAt = String(Date.now() + ttlMs);
  return `${expiresAt}.${sign(subject, expiresAt).toString('base64url')}`;
}

function isValid(subject: string, token: unknown): boolean {
  if (typeof token !== 'string') return false;
  const match = TOKEN_RE.exec(token);
  if (!match || Number(match[1]) <= Date.now()) return false;
  const supplied = Buffer.from(match[2], 'base64url');
  const expected = sign(subject, match[1]);
  return (
    supplied.length === expected.length && timingSafeEqual(supplied, expected)
  );
}

export function mintMemberViewToken(accountId: string): string {
  return mint(accountId, TTL_MS);
}

export function isMemberView(accountId: string, token: unknown): boolean {
  return isValid(accountId, token);
}

export function mintDealMemberSession(linkId: string): string {
  return mint(`deal-link:${linkId}`, MEMBER_SESSION_TTL_MS);
}

export function isDealMemberView(
  link: { id: string; account_id: string },
  token: unknown
): boolean {
  return (
    isMemberView(link.account_id, token) ||
    isValid(`deal-link:${link.id}`, token)
  );
}

export function grantMemberCookie(grantId: string): string {
  return `grant_member_${grantId}`;
}

export function mintGrantMemberSession(grantId: string): string {
  return mint(`share-grant:${grantId}`, MEMBER_SESSION_TTL_MS);
}

export function isGrantMemberSession(grantId: string, token: unknown): boolean {
  return isValid(`share-grant:${grantId}`, token);
}
