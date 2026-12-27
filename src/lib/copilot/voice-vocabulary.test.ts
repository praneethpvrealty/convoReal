import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import {
  buildVoiceVocabulary,
  loadVoiceVocabulary,
  VOICE_VOCABULARY_MAX_CHARS,
  VOICE_VOCABULARY_MAX_NAMES,
} from './voice-vocabulary';

function clientWith(tables: Record<string, unknown[] | Error>) {
  const calls: Array<[string, string, unknown[]]> = [];
  const from = vi.fn((table: string) => {
    const builder: Record<string, unknown> = {};
    for (const name of ['select', 'eq', 'is', 'order', 'limit']) {
      builder[name] = (...args: unknown[]) => {
        calls.push([table, name, args]);
        return builder;
      };
    }
    builder.then = (resolve: (value: unknown) => unknown) => {
      const rows = tables[table];
      if (rows instanceof Error) throw rows;
      return Promise.resolve({ data: rows ?? [], error: null }).then(resolve);
    };
    return builder;
  });
  return { client: { from } as unknown as SupabaseClient, calls };
}

describe('voice vocabulary', () => {
  it('[CPL-032] lists each saved name once, cleaned and bounded', () => {
    expect(
      buildVoiceVocabulary([
        'Duo South County',
        ' duo  south county ',
        null,
        'ab',
        'Sattva "Exotic" | Phase 2',
      ])
    ).toEqual(['Duo South County', 'Sattva Exotic Phase 2']);
    const many = buildVoiceVocabulary(
      Array.from({ length: 200 }, (_, index) => `Project number ${index}`)
    );
    expect(many).toHaveLength(VOICE_VOCABULARY_MAX_NAMES);
    const long = buildVoiceVocabulary(
      Array.from({ length: 50 }, (_, index) => `${index} ${'x'.repeat(118)}`)
    );
    expect(long.join('').length).toBeLessThanOrEqual(
      VOICE_VOCABULARY_MAX_CHARS
    );
  });

  it('[CPL-032] reads the account’s own projects, people and listings, projects first', async () => {
    const { client, calls } = clientWith({
      projects: [{ name: 'Purva Atmosphere' }],
      contacts: [{ name: 'Chetan', second_name: 'kumar' }],
      properties: [
        {
          title: '1200 sqft plot in Duo South County Layout',
          project: 'Duo South County',
          sublocality: 'Electronic City',
          location: null,
        },
      ],
    });
    expect(
      await loadVoiceVocabulary({ supabase: client, accountId: 'acct-1' })
    ).toEqual([
      'Purva Atmosphere',
      'Duo South County',
      'Electronic City',
      'Chetan kumar',
      '1200 sqft plot in Duo South County Layout',
    ]);
    expect(
      calls.filter(([, name]) => name === 'eq').map(([, , args]) => args)
    ).toEqual([
      ['account_id', 'acct-1'],
      ['account_id', 'acct-1'],
      ['account_id', 'acct-1'],
      ['classification', 'Agent'],
      ['account_id', 'acct-1'],
    ]);
    expect(
      calls.filter(([table, name]) => table === 'contacts' && name === 'is')
    ).toHaveLength(2);
  });

  it('[CPL-032] transcribes without hints when the names cannot be read', async () => {
    const { client } = clientWith({ projects: new Error('down') });
    expect(
      await loadVoiceVocabulary({ supabase: client, accountId: 'acct-1' })
    ).toEqual([]);
  });
});
