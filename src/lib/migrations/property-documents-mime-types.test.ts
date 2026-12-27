import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';
import {
  SUPPORTED_MEDIA_MIME_TYPES,
  mediaKindForMime,
} from '@/lib/whatsapp/media-kinds';

const read = (name: string) =>
  readFileSync(join(process.cwd(), 'supabase', name), 'utf8');

const documentTypes = SUPPORTED_MEDIA_MIME_TYPES.filter(
  (mime) => mediaKindForMime(mime) === 'document'
);

describe('property-documents bucket', () => {
  it('[PRP-089] stores every document type WhatsApp can deliver', () => {
    const allowed =
      read('migrations/058_add_property_documents.sql') +
      read('migrations/20261216072330_property_documents_allow_powerpoint.sql');
    const seed = read('RUN_IN_SUPABASE_SQL_EDITOR.sql');
    expect(documentTypes).toContain(
      'application/vnd.openxmlformats-officedocument.presentationml.presentation'
    );
    for (const mime of documentTypes) {
      expect(allowed).toContain(`'${mime}'`);
      expect(seed).toContain(`'${mime}'`);
    }
  });
});
