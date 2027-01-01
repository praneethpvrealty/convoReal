import { describe, expect, it } from 'vitest';

import {
  inboxMessageHitMap,
  inboxRowsSettled,
  inboxSearchPreview,
  inboxSearchTerm,
  searchSnippet,
} from './inbox-search';

describe('[INB-030] inbox message search', () => {
  it('ignores a query shorter than two characters', () => {
    expect(inboxSearchTerm('  a ')).toBe('');
    expect(inboxSearchTerm(' 3bhk ')).toBe('3bhk');
  });

  it('keeps the newest hit per conversation', () => {
    const map = inboxMessageHitMap([
      {
        conversation_id: 'c1',
        message_id: 'm2',
        content_text: 'newer',
        created_at: '2026-10-05T02:00:00Z',
      },
      {
        conversation_id: 'c1',
        message_id: 'm1',
        content_text: 'older',
        created_at: '2026-10-04T02:00:00Z',
      },
    ]);
    expect(map.size).toBe(1);
    expect(map.get('c1')?.message_id).toBe('m2');
  });

  it('starts the snippet near the match so it survives truncation', () => {
    const text =
      'Hi Praveen, this is a check-in on your property enquiry with Aryavarta Ventures about the Whitefield villa';
    expect(searchSnippet(text, 'whitefield')).toBe(
      '…with Aryavarta Ventures about the Whitefield villa'
    );
    expect(searchSnippet(text, 'praveen')).toBe(text);
    expect(searchSnippet('line one\nline   two', 'two')).toBe(
      'line one line two'
    );
  });
});

describe('[INB-030] inbox search preview', () => {
  it('keeps a header that holds the match', () => {
    const text = '*Your Property Update*\nTwo new viewings this week';
    expect(inboxSearchPreview(text, 'property update')).toBe(
      'Your Property Update Two new viewings this week'
    );
    expect(inboxSearchPreview(text, 'viewings')).toBe(
      'Two new viewings this week'
    );
  });
});

describe('[INB-076] whether the loaded rows answer the typed search', () => {
  it('waits for the typed text to be searched', () => {
    expect(inboxRowsSettled('zzskydivecheck', '', false)).toBe(false);
    expect(inboxRowsSettled('zzskydivecheck', 'villa', false)).toBe(false);
  });

  it('waits while the rows still belong to the previous query', () => {
    expect(inboxRowsSettled('zzskydivecheck', 'zzskydivecheck', true)).toBe(
      false
    );
    expect(inboxRowsSettled('', '', true)).toBe(false);
  });

  it('settles once the rows are the answer', () => {
    expect(inboxRowsSettled(' zzskydivecheck ', 'zzskydivecheck', false)).toBe(
      true
    );
    expect(inboxRowsSettled('', '', false)).toBe(true);
    expect(inboxRowsSettled('z', '', false)).toBe(true);
  });
});
