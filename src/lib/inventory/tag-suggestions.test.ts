import { describe, expect, it } from 'vitest';

import { mergeTagSpellings } from './tag-suggestions';

describe('[PRP-104] property tag suggestions', () => {
  it('offers one suggestion for spellings that differ only in capitals', () => {
    expect(
      mergeTagSpellings([
        { tag: 'IVC', uses: 3 },
        { tag: 'APM', uses: 1 },
        { tag: 'suryanagar', uses: 1 },
        { tag: 'SURYANAGAR', uses: 1 },
      ])
    ).toEqual([
      { tag: 'IVC', uses: 3 },
      { tag: 'suryanagar', uses: 2 },
      { tag: 'APM', uses: 1 },
    ]);
  });

  it('shows the most-used spelling', () => {
    expect(
      mergeTagSpellings([
        { tag: 'apm', uses: 2 },
        { tag: 'Apm', uses: 1 },
        { tag: ' APM ', uses: 4 },
      ])
    ).toEqual([{ tag: 'APM', uses: 7 }]);
  });
});
