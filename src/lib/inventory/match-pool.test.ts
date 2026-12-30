import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { inMatchPool } from './match-pool';

describe('[PRP-106] match pool', () => {
  it.each(['Buyer', 'Owner & Buyer', 'Agent'])('ranks %s contacts', (value) => {
    expect(inMatchPool(value)).toBe(true);
  });

  it.each(['Owner', 'Seller', 'Developer', 'Others', null, undefined])(
    'leaves out %s contacts',
    (value) => {
      expect(inMatchPool(value)).toBe(false);
    }
  );

  it.each([
    'src/app/api/requirements/route.ts',
    'src/lib/radar/manual-contacts.ts',
    'src/lib/den/matching-sweep.ts',
  ])('leaves the separate Buyer and Agent pool of %s alone', (file) => {
    const source = readFileSync(join(process.cwd(), file), 'utf8');
    expect(source).toContain(".in('classification', ['Buyer', 'Agent'])");
    expect(source).not.toContain('match-pool');
  });
});
