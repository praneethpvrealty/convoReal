import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const findLiveUnreached = vi.fn();
const findLivePeople = vi.fn();
const findListingPitchedIn = vi.fn();

vi.mock('@/lib/copilot/live/people-query', () => ({
  findLiveUnreached,
  findLivePeople,
}));
vi.mock('@/lib/learning/subject', () => ({ findListingPitchedIn }));

const { listPersonalSends, PERSONAL_LIST_NO_LINK } =
  await import('./personal-list');

const ctx = { supabase: {} as SupabaseClient, accountId: 'acct-1' };
const person = (id: string, role: string, over = {}) => ({
  id,
  name: id,
  phone: '98000 00001',
  role,
  doNotContact: false,
  saidStop: false,
  updatesOff: false,
  closed: false,
  turnedDown: false,
  bulkOnly: false,
  namedIn: [],
  ...over,
});
const missedPerson = (contactId: string, over = {}) => ({
  contactId,
  strength: 'strong',
  reason: 'Did not arrive',
  ...over,
});
const missed = {
  id: 'b1',
  name: 'Harbour View update',
  message: 'Harbour View is open on Sunday.',
  total: 5,
  followedUp: 0,
  people: [
    missedPerson('Asha'),
    missedPerson('Bala'),
    missedPerson('Charu', { warning: 'Only if they expect it.' }),
    missedPerson('Dev', { blocked: 'limit' }),
    missedPerson('Esha'),
  ],
};
const headed = (
  result: Awaited<ReturnType<typeof listPersonalSends>>,
  heading: string
) =>
  result?.groups
    .find((group) => group.heading?.startsWith(heading))
    ?.items.map((item) => [item.label, item.tick]);

beforeEach(() => {
  findLiveUnreached.mockReset().mockResolvedValue(missed);
  findListingPitchedIn
    .mockReset()
    .mockResolvedValue({ id: 'p1', title: 'Harbour View' });
  findLivePeople
    .mockReset()
    .mockResolvedValue([
      person('Asha', 'Buyer'),
      person('Bala', 'Agent'),
      person('Charu', 'Buyer'),
      person('Dev', 'Buyer'),
      person('Esha', 'Buyer', { doNotContact: true }),
    ]);
});

describe('listPersonalSends', () => {
  it('[BRC-006] lists everyone the broadcast missed, agents too, with limited people unticked and refusals left out', async () => {
    const result = await listPersonalSends(ctx, 'b1');
    expect(headed(result, 'Who gets it')).toEqual([
      ['Asha', true],
      ['Bala', true],
    ]);
    expect(headed(result, 'Under WhatsApp')).toEqual([['Charu', false]]);
    expect(headed(result, 'Left out')).toEqual([
      ['Dev', undefined],
      ['Esha', undefined],
    ]);
    expect(result?.followUp).toEqual({
      broadcastId: 'b1',
      name: 'Harbour View update',
      message: 'Harbour View is open on Sunday.',
      listing: { id: 'p1', title: 'Harbour View' },
    });
    expect(findListingPitchedIn).toHaveBeenCalledWith(
      ctx.supabase,
      'acct-1',
      missed.message
    );
  });

  it('[BRC-006] leaves the words to the member when they differed per person, and says why there is no link', async () => {
    findLiveUnreached.mockResolvedValue({ ...missed, message: null });
    findListingPitchedIn.mockResolvedValue(null);
    const result = await listPersonalSends(ctx, 'b1');
    expect(result?.followUp).toMatchObject({ message: '' });
    expect(result?.followUp?.listing).toBeUndefined();
    expect(result?.notes).toContain(PERSONAL_LIST_NO_LINK);
  });

  it('[BRC-006] offers no chats when nobody is left, and nothing for another account', async () => {
    findLiveUnreached.mockResolvedValue({
      ...missed,
      people: [],
      followedUp: 5,
    });
    const done = await listPersonalSends(ctx, 'b1');
    expect(done?.followUp).toBeUndefined();
    expect(done?.text).toContain('already been messaged');
    findLiveUnreached.mockResolvedValue(null);
    expect(await listPersonalSends(ctx, 'b1')).toBeNull();
  });
});
