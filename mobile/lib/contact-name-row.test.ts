import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const read = (path: string) =>
  readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

/** The opening tag of the <Text> that renders `content`. */
function textProps(source: string, content: string): string {
  const at = source.search(
    new RegExp(`>\\s*${content.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`)
  );
  if (at === -1) throw new Error(`No text renders ${content}`);
  return source.slice(source.lastIndexOf('<Text', at), at);
}

const CONTACTS = 'app/(app)/(tabs)/contacts.tsx';

const NAMES: [path: string, content: string][] = [
  [CONTACTS, '{name}\n'],
  [CONTACTS, '{r.name || r.phone}'],
  ['app/(app)/agents.tsx', '{name}\n'],
  ['app/(app)/(tabs)/index.tsx', '{name}\n'],
  ['app/(app)/(tabs)/index.tsx', '{name.split('],
  ['app/(app)/(tabs)/calendar.tsx', '{contact.name || contact.phone}'],
  ['app/(app)/(tabs)/calendar.tsx', '{label}'],
  ['app/(app)/appointment-new.tsx', '{attached.name ||'],
  ['app/(app)/appointment-new.tsx', '{c.name || c.phone}'],
  ['app/(app)/call-backs.tsx', '{name || item.title}'],
  ['app/(app)/deal-edit.tsx', '{c.name || c.phone}'],
  ['app/(app)/deals.tsx', '{contactName}'],
  ['app/(app)/pulse.tsx', '{label}'],
  ['app/(app)/pulse.tsx', '{visitor.label}'],
  ['app/(app)/radar.tsx', '{c.name || c.phone}'],
  ['app/(app)/requirements.tsx', "{row.name || 'Unnamed'} ·"],
  ['app/(app)/requirements.tsx', "{row.name || 'Unnamed'}\n"],
  ['app/(app)/voice-campaign/[id].tsx', "{contact?.name || 'Unknown'}"],
  ['components/contact-picker-sheet.tsx', '{hasRealName(c) ? c.name'],
  ['components/device-contact-picker-sheet.tsx', '{r.name || r.phone}'],
  ['components/document-approvals.tsx', '{group.requester_name}'],
  ['components/document-approvals.tsx', '{row.requester_name}'],
  ['components/gate-requests-sheet.tsx', '{g.contact?.name ||'],
  ['components/gate-requests-sheet.tsx', '{r.requester_name}'],
  ['components/live-people-group.tsx', '{item.label}'],
  ['components/location-approvals.tsx', '{row.requester_name}'],
  ['components/match-not-a-fit.tsx', '{name}\n'],
  ['components/match-target-row.tsx', '{name}\n'],
  ['components/message-bubble.tsx', '{messageAuthorLabel('],
  ['components/property-viewers-sheet.tsx', '{label}'],
  ['components/send-list-sheet.tsx', '{label}'],
];

/** Names that share their row with a name tag or badge. */
const TAGGED: [path: string, content: string][] = [
  [CONTACTS, '{name}\n'],
  ['app/(app)/agents.tsx', '{name}\n'],
  ['app/(app)/(tabs)/index.tsx', '{name}\n'],
  ['app/(app)/(tabs)/calendar.tsx', '{contact.name || contact.phone}'],
  ['app/(app)/(tabs)/calendar.tsx', '{label}'],
  ['app/(app)/appointment-new.tsx', '{attached.name ||'],
  ['app/(app)/appointment-new.tsx', '{c.name || c.phone}'],
  ['app/(app)/deal-edit.tsx', '{c.name || c.phone}'],
  ['app/(app)/deal-edit.tsx', '{label}'],
  ['app/(app)/focus.tsx', '{title}'],
  ['app/(app)/pulse.tsx', '{visitor.label}'],
  ['components/contact-picker-sheet.tsx', '{hasRealName(c) ? c.name'],
  ['components/match-target-row.tsx', '{name}\n'],
];

/** Rows that also show listings: only the person's name is unlimited. */
const MIXED: [path: string, content: string, limit: string][] = [
  [
    'app/(app)/(tabs)/calendar.tsx',
    '{link.label}',
    "link.key === 'contact' ? undefined : 1",
  ],
  ['app/(app)/deal-edit.tsx', '{label}', 'avatarOf ? undefined : 1'],
  ['app/(app)/focus.tsx', '{title}', 'isPerson ? undefined : 1'],
  ['app/(app)/journey.tsx', '{name}\n', "mode === 'buyer' ? undefined : 1"],
  [
    'app/(app)/journey.tsx',
    "{mode === 'buyer'\n              ? item.property?.title",
    "mode === 'buyer' ? 1 : undefined",
  ],
  [
    'components/copilot-entity-picker.tsx',
    '<Text style={{ color: colors.primary }}>',
    "entity.kind === 'contact' ? undefined : 1",
  ],
];

describe('[CTM-028] contact names are shown in full', () => {
  it.each(NAMES)('%s puts no line limit on %s', (path, content) => {
    expect(textProps(read(path), content)).not.toMatch(
      /numberOfLines|ellipsizeMode/
    );
  });

  it.each(MIXED)('%s limits %s only for a listing', (path, content, limit) => {
    expect(textProps(read(path), content)).toContain(
      `numberOfLines={${limit}}`
    );
  });

  it('wraps what does not fit beside the name', () => {
    const ui = read('components/ui.tsx');
    const row = ui.slice(ui.indexOf('export const nameRow'));
    expect(row.slice(0, row.indexOf('};'))).toContain("flexWrap: 'wrap'");
    expect(ui).toContain(
      "export const fullName: TextStyle = { flexShrink: 1, maxWidth: '100%' };"
    );
  });

  it.each(TAGGED)('%s puts %s in a wrapping row', (path, content) => {
    const source = read(path);
    const props = textProps(source, content);
    const before = source.slice(0, source.indexOf(props)).trimEnd();
    expect(before.slice(before.lastIndexOf('<View'))).toMatch(
      /^<View style=\{(nameRow|\[nameRow, \{ flex: 1 \}\]|styles\.nameWrap)\}>$/
    );
  });

  it('moves the name tag, call button and time below a long name together', () => {
    const source = read(CONTACTS);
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

  it('fits a long name in the chat header on two smaller lines', () => {
    const props = textProps(read('app/(app)/conversation/[id].tsx'), '{title}');
    expect(props).toContain('fontSize: longTitle ? 13 : 16');
    expect(props).toContain('numberOfLines={2}');
  });
});
