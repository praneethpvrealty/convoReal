import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const read = (path: string) =>
  readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

function styleBlock(source: string, name: string): string {
  const block = source.match(new RegExp(`\\n  ${name}: \\{[^}]*\\}`));
  if (!block) throw new Error(`No ${name} style`);
  return block[0];
}

function nameText(source: string): string {
  const row = source.slice(source.indexOf('<View style={styles.nameRow}>'));
  const end = row.indexOf('{name}\n');
  if (end === -1) throw new Error('No name in the name row');
  return row.slice(0, end);
}

describe('[CTM-028] contact names are shown in full', () => {
  it.each(['app/(app)/(tabs)/contacts.tsx', 'app/(app)/agents.tsx'])(
    '%s never truncates the name and wraps what does not fit beside it',
    (path) => {
      const source = read(path);
      expect(nameText(source)).not.toMatch(/numberOfLines|ellipsizeMode/);
      expect(styleBlock(source, 'nameRow')).toContain("flexWrap: 'wrap'");
      expect(styleBlock(source, 'name')).toContain("maxWidth: '100%'");
    }
  );

  it('moves the name tag, call button and time below a long name together', () => {
    const source = read('app/(app)/(tabs)/contacts.tsx');
    const start = source.indexOf('<View style={styles.nameMeta}>');
    const meta = source.slice(
      start,
      source.indexOf('<View style={styles.metaRow}>')
    );
    expect(start).toBeGreaterThan(-1);
    expect(meta).toContain('<Tag label={contact.name_tag} />');
    expect(meta).toContain('styles.inlineCall');
    expect(meta).toContain('chatListTime(contact.last_contacted_at)');
  });
});
