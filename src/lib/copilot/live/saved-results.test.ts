import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memorySupabase } from '@/test/memory-supabase';
import type { LiveResult } from './protocol';

const state = vi.hoisted(() => ({
  db: null as unknown,
  records: vi.fn(),
  people: vi.fn(),
  unreached: vi.fn(),
}));

vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => state.db }));
vi.mock('./records', () => ({
  LIVE_ID_LIMIT: 2,
  findLiveRecords: state.records,
}));
vi.mock('./people-query', () => ({
  findLivePeople: state.people,
  findLiveUnreached: state.unreached,
}));

import {
  clearLiveResults,
  deleteOldLiveResults,
  LIVE_ALREADY_REACHED,
  listLiveResults,
  saveLiveResult,
} from './saved-results';

type Row = Record<string, unknown>;
const NOW = new Date('2026-12-29T10:00:00Z');
const names = new Map<string, [string, string]>();
let db: SupabaseClient;
const ctx = (userId = 'u1', accountId = 'a1') => ({
  supabase: db,
  accountId,
  userId,
});
const contact = (id: string, over = {}) => ({
  label: names.get(id)![0],
  ref: { entity: 'contacts', id },
  navigateTo: `/contacts?contactId=${id}`,
  ...over,
});
const save = (
  id: string,
  result: Partial<LiveResult>,
  at = NOW.toISOString(),
  who = ctx()
) =>
  saveLiveResult(who, {
    id,
    task: `task ${id}`,
    at,
    result: { title: id, groups: [], notes: [], ...result },
  });
const rows = async (table = 'copilot_live_results') =>
  ((await db.from(table).select('*')).data ?? []) as Row[];

beforeEach(() => {
  db = memorySupabase({
    copilot_live_results: [],
  }) as unknown as SupabaseClient;
  state.db = db;
  names.clear();
  for (const id of ['asha', 'bala', 'charu', 'dev']) {
    names.set(id, [`${id} name`, `${id} facts`]);
  }
  state.records.mockReset().mockImplementation(async (_ctx, { ids }) => ({
    records: (ids as string[])
      .filter((id) => names.has(id))
      .map((id) => ({
        id,
        title: names.get(id)![0],
        subtitle: names.get(id)![1],
      })),
  }));
  state.people.mockReset().mockImplementation(async (_ctx, { contactIds }) =>
    (contactIds as string[]).map((id) => ({
      id,
      name: id,
      phone: '98000 00001',
      role: 'Buyer',
      namedIn: [],
      doNotContact: id === 'bala',
    }))
  );
  state.unreached.mockReset();
});

describe('saved Helper Live results', () => {
  it('[CPL-051] stores a record’s id without its name, and shows today’s name when opened', async () => {
    await save('r1', {
      groups: [
        {
          items: [
            contact('asha', { subtitle: 'asha facts' }),
            contact('bala', { subtitle: 'Asked about Harbour View' }),
            contact('charu'),
          ],
          total: 9,
        },
      ],
    });
    expect(JSON.stringify(await rows())).not.toMatch(/ name|asha facts/);

    names.set('asha', ['Asha Rao', 'new facts']);
    names.delete('charu');
    const [entry] = await listLiveResults(ctx(), NOW);
    expect(entry).toMatchObject({
      id: 'r1',
      task: 'task r1',
      at: NOW.toISOString(),
    });
    const [group] = entry.result.groups;
    expect(group.items.map((item) => [item.label, item.subtitle])).toEqual([
      ['Asha Rao', 'new facts'],
      ['bala name', 'Asked about Harbour View'],
    ]);
    expect(group.total).toBe(8);
  });

  it('[CPL-051] keeps five a member, and never shows them to anyone else', async () => {
    for (let index = 0; index < 7; index += 1) {
      await save(`r${index}`, {}, new Date(+NOW + index * 1000).toISOString());
    }
    await save('theirs', {}, NOW.toISOString(), ctx('u2'));
    await save('elsewhere', {}, NOW.toISOString(), ctx('u1', 'a2'));
    const mine = await listLiveResults(ctx(), NOW);
    expect(mine.map(({ id }) => id)).toEqual(['r6', 'r5', 'r4', 'r3', 'r2']);
    expect(await rows()).toHaveLength(7);

    await clearLiveResults(ctx());
    expect(await listLiveResults(ctx(), NOW)).toEqual([]);
    expect((await rows()).map(({ id }) => id)).toEqual(['theirs', 'elsewhere']);
  });

  it('[CPL-051] hides and deletes results after 30 days', async () => {
    await save('old', {}, '2026-11-28T10:00:00.000Z');
    await save('recent', {}, '2026-12-01T10:00:00.000Z');
    const shown = await listLiveResults(ctx(), NOW);
    expect(shown.map(({ id }) => id)).toEqual(['recent']);
    await deleteOldLiveResults(db, NOW);
    expect((await rows()).map(({ id }) => id)).toEqual(['recent']);
  });

  it('[CPL-051] unticks anyone in a reopened broadcast who must not be messaged now', async () => {
    await save('r1', {
      title: 'Broadcast to 2 people',
      groups: [
        {
          items: [
            contact('asha', { tick: true }),
            contact('bala', { tick: true }),
          ],
        },
      ],
      broadcast: { name: 'B', message: 'Hi', contactIds: ['asha', 'bala'] },
    });
    const [{ result }] = await listLiveResults(ctx(), NOW);
    expect(result.broadcast?.contactIds).toEqual(['asha']);
    expect(result.title).toBe('Broadcast to 1 person');
    expect(result.groups[0].items[1]).toMatchObject({
      subtitle: 'Marked Do not contact',
      tick: undefined,
    });
  });

  it('[CPL-051] drops anyone a reopened follow-up has already reached, and the follow-up when its broadcast is gone', async () => {
    await save('r1', {
      groups: [
        {
          items: [
            contact('asha', { tick: true }),
            contact('charu', { tick: true }),
            contact('dev', { tick: false }),
          ],
        },
      ],
      followUp: { broadcastId: 'b1', name: 'B', message: 'Hi' },
    });
    state.unreached.mockResolvedValue({
      people: [
        { contactId: 'asha', strength: 'strong', reason: '' },
        { contactId: 'dev', strength: 'strong', reason: '', blocked: 'limit' },
      ],
    });
    const [{ result }] = await listLiveResults(ctx(), NOW);
    expect(
      result.groups[0].items.map(({ tick, subtitle }) => [tick, subtitle])
    ).toEqual([
      [true, undefined],
      [undefined, LIVE_ALREADY_REACHED],
      [undefined, 'Waiting for a WhatsApp retry'],
    ]);
    state.unreached.mockResolvedValue(null);
    const [gone] = await listLiveResults(ctx(), NOW);
    expect(gone.result.followUp).toBeUndefined();
  });
});
