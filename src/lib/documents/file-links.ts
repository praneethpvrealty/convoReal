import { createHmac, timingSafeEqual } from 'node:crypto';

import {
  deliverableDocumentEntries,
  documentDisplayName,
  parsePropertyDocuments,
  type DeliverableDocumentSource,
  type PropertyDocument,
} from '@/lib/inventory/documents';

interface PasswordedRequest {
  id: string;
  access_password?: string | null;
}

function unlockKey(token: string, request: PasswordedRequest): string {
  const hex = process.env.ENCRYPTION_KEY;
  if (!hex || hex.length !== 64) {
    throw new Error('ENCRYPTION_KEY must be a 64-character hex string');
  }
  return createHmac('sha256', Buffer.from(hex, 'hex'))
    .update(`document-files:${request.id}:${token}`)
    .digest('base64url');
}

/** A link with a password opens its files only with the key the password
 *  earned. The key is made from the link, never from the password, because file
 *  addresses end up in request logs. Replacing the link ends the key. */
export function filesUnlocked(
  token: string,
  request: PasswordedRequest,
  key: string | null
): boolean {
  if (!request.access_password?.trim()) return true;
  const expected = Buffer.from(unlockKey(token, request));
  const given = Buffer.from(key ?? '');
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/** The documents as links that are checked again each time they are opened,
 *  so the stored file's own address never reaches the visitor. */
export function documentFileLinks(
  token: string,
  request: PasswordedRequest,
  property: DeliverableDocumentSource
): PropertyDocument[] {
  const key = request.access_password?.trim()
    ? `?k=${unlockKey(token, request)}`
    : '';
  return parsePropertyDocuments(deliverableDocumentEntries(property)).map(
    (doc, index) => ({
      title: doc.title.trim() || documentDisplayName(doc.url, index),
      url: `/api/public/documents/${encodeURIComponent(token)}/${index}${key}`,
    })
  );
}
