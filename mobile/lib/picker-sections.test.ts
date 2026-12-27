import { describe, expect, it } from 'vitest';

import { isAlreadySent, pickerSections } from './picker-sections';

const a = { id: 'a' };
const b = { id: 'b' };
const c = { id: 'c' };
const d = { id: 'd' };

describe('[PRP-093] broadcast picker sections', () => {
  it('lists the picked contacts first and nowhere else', () => {
    const sections = pickerSections(
      [c, d],
      [
        { contact: a, score: 90, sharedAt: null },
        { contact: c, score: 80, sharedAt: '2026-12-01T00:00:00.000Z' },
      ],
      [{ contact: b, score: 70, sharedAt: null }],
      [d, a]
    );
    expect(sections.selected).toEqual([
      {
        contact: c,
        match: { score: 80, sharedAt: '2026-12-01T00:00:00.000Z' },
      },
      { contact: d },
    ]);
    expect(sections.suggestions.map((row) => row.contact.id)).toEqual(['a']);
    expect(sections.extra.map((row) => row.contact.id)).toEqual(['b']);
    expect(sections.recent.map((row) => row.id)).toEqual(['a']);
  });

  it('keeps every row in place when nothing is picked', () => {
    const suggestions = [{ contact: a, score: 90, sharedAt: null }];
    const sections = pickerSections([], suggestions, [], [b]);
    expect(sections.selected).toEqual([]);
    expect(sections.suggestions).toEqual(suggestions);
    expect(sections.recent).toEqual([b]);
  });

  it('greys a buyer this listing already went to until the agent ticks them', () => {
    expect(isAlreadySent('2026-12-01T00:00:00.000Z', false)).toBe(true);
    expect(isAlreadySent('2026-12-01T00:00:00.000Z', true)).toBe(false);
    expect(isAlreadySent(null, false)).toBe(false);
  });
});
