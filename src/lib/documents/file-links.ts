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

function unlockKey(request: PasswordedRequest): string {
  const hex = process.env.ENCRYPTION_KEY;
  if (!hex || hex.length !== 64) {
    throw new Error('ENCRYPTION_KEY must be a 64-character hex string');
  }
  return createHmac('sha256', Buffer.from(hex, 'hex'))
    .update(`document-files:${request.id}:${request.access_password?.trim()}`)
    .digest('base64url');
}

/** A request with a password opens its files only with the key the password
 *  earned. Changing the password ends every key given out before. */
export function filesUnlocked(
  request: PasswordedRequest,
  key: string | null
): boolean {
  if (!request.access_password?.trim()) return true;
  const expected = Buffer.from(unlockKey(request));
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
  const key = request.access_password?.trim() ? `?k=${unlockKey(request)}` : '';
  return parsePropertyDocuments(deliverableDocumentEntries(property)).map(
    (doc, index) => ({
      title: doc.title.trim() || documentDisplayName(doc.url, index),
      url: `/api/public/documents/${encodeURIComponent(token)}/${index}${key}`,
    })
  );
}
