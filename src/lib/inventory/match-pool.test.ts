import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { MATCHING_CONTACT_COLUMNS } from '@/lib/v1/projections';

import { MATCH_BUYER_COLUMNS } from './match-counts';
import { inMatchPool } from './match-pool';
import { MATCH_CONTACT_COLUMNS } from './same-reason-marks';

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

describe('[PRP-107] contacts who left the match pool', () => {
  it.each([
    ['the property match list', MATCH_CONTACT_COLUMNS],
    ['the match counts', MATCH_BUYER_COLUMNS],
    ['the v1 match list', MATCHING_CONTACT_COLUMNS],
  ])('reads what tells %s a contact is dead or archived', (_name, columns) => {
    expect(columns.split(', ')).toEqual(
      expect.arrayContaining(['requirement_active', 'is_dead', 'is_archived'])
    );
  });

  it.each([
    'src/app/api/properties/[id]/matches/route.ts',
    'src/app/api/v1/properties/[id]/matches/route.ts',
    'src/lib/inventory/match-counts.ts',
    'src/lib/inventory/same-reason-marks.ts',
    'src/lib/radar/engine.ts',
    'src/lib/den/matching-sweep.ts',
  ])('leaves merged-away contacts out of the pool in %s', (file) => {
    const source = readFileSync(join(process.cwd(), file), 'utf8');
    expect(source).toMatch(
      /\.eq\('is_merged', false\)\s+\.in\('classification'/
    );
  });

  it.each([
    'src/components/inventory/property-form.tsx',
    'src/components/inventory/property-share-dialog.tsx',
  ])('leaves merged-away contacts out of the matches in %s', (file) => {
    const source = readFileSync(join(process.cwd(), file), 'utf8');
    expect(source).toMatch(/!c\.is_merged && inMatchPool\(c\.classification\)/);
  });
});
