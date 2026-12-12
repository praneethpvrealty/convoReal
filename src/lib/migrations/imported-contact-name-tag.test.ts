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

  it('touches only multi-word second names on phonebook imports from before the import change', () => {
    expect(migration).toContain(
      "WHERE source IN ('Phonebook', 'phone_import')\n  AND created_at < '2026-12-09 12:04:37+00'\n  AND array_length(regexp_split_to_array(trim(second_name), '\\s+'), 1) >= 3;"
    );
    expect(read('src/app/(dashboard)/contacts/contacts-content.tsx')).toContain(
      "source: 'Phonebook'"
    );
    expect(read('mobile/app/(app)/(tabs)/contacts.tsx')).toContain(
      "source: 'phone_import'"
    );
  });
});
