import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');

describe('[CTM-005] imported contacts move their second name into the name tag', () => {
  const migration = read(
    'supabase/migrations/20261210055418_imported_contact_second_name_to_name_tag.sql'
  );

  it('prepends the second name to the name tag and clears it', () => {
    expect(migration).toContain(
      "concat_ws(' ', NULLIF(trim(second_name), ''), NULLIF(trim(name_tag), ''))"
    );
    expect(migration).toContain('second_name = NULL');
  });

  it('touches only phonebook imports that carry a second name', () => {
    expect(migration).toContain(
      "WHERE source IN ('Phonebook', 'phone_import')\n  AND NULLIF(trim(second_name), '') IS NOT NULL;"
    );
    expect(read('src/app/(dashboard)/contacts/contacts-content.tsx')).toContain(
      "source: 'Phonebook'"
    );
    expect(read('mobile/app/(app)/(tabs)/contacts.tsx')).toContain(
      "source: 'phone_import'"
    );
  });
});
