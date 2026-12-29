import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN_RE = /^[A-Za-z0-9_-]{59}$/;
const IV_LENGTH = 12;
const TAG_LENGTH = 16;

function serverKey(): Buffer {
  const hex = process.env.ENCRYPTION_KEY;
  if (!hex || hex.length !== 64) {
    throw new Error('ENCRYPTION_KEY must be a 64-character hex string');
  }
  return Buffer.from(hex, 'hex');
}

function boundTo(accountId: string): Buffer {
  return Buffer.from(`showcase-forward:${accountId.toLowerCase()}`);
}

export function mintForwardToken(accountId: string, contactId: string): string {
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv('aes-256-gcm', serverKey(), iv);
  cipher.setAAD(boundTo(accountId));
  const sealed = Buffer.concat([
    cipher.update(Buffer.from(contactId.replaceAll('-', ''), 'hex')),
    cipher.final(),
  ]);
  return Buffer.concat([iv, sealed, cipher.getAuthTag()]).toString('base64url');
}

export function readForwardToken(
  accountId: string,
  token: unknown
): string | null {
  if (typeof token !== 'string' || !TOKEN_RE.test(token)) return null;
  try {
    const raw = Buffer.from(token, 'base64url');
    const decipher = createDecipheriv(
      'aes-256-gcm',
      serverKey(),
      raw.subarray(0, IV_LENGTH),
      { authTagLength: TAG_LENGTH }
    );
    decipher.setAAD(boundTo(accountId));
    decipher.setAuthTag(raw.subarray(-TAG_LENGTH));
    const hex = Buffer.concat([
      decipher.update(raw.subarray(IV_LENGTH, -TAG_LENGTH)),
      decipher.final(),
    ]).toString('hex');
    return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
  } catch {
    return null;
  }
}

export function resolveForwardTokens(
  accountId: string,
  link: { visitorRef?: unknown; via?: unknown }
): { arrivedVia?: string; shareVia?: string } {
  const arrivedVia =
    typeof link.via === 'string' && readForwardToken(accountId, link.via)
      ? link.via
      : undefined;
  if (typeof link.visitorRef !== 'string' || !UUID_RE.test(link.visitorRef)) {
    return { arrivedVia, shareVia: arrivedVia };
  }
  try {
    return {
      arrivedVia,
      shareVia: mintForwardToken(accountId, link.visitorRef),
    };
  } catch (err) {
    console.error('[showcase] could not mint forward token:', err);
    return { arrivedVia, shareVia: arrivedVia };
  }
}
