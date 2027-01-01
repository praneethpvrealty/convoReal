import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { memorySupabase } from '@/test/memory-supabase';

const { OURS, THEIRS, id } = vi.hoisted(() => {
  const id = (n: number) =>
    `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  return { id, OURS: id(1), THEIRS: id(2) };
});
const LISTING = id(10);
const MESSAGE = id(11);
const OUR_MESSAGE = id(12);
const FOREIGN_MESSAGE = id(13);
const SHARE = id(14);
const BID = id(15);
const FOREIGN_BID = id(16);

const state = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  admin: true,
  limited: false,
  holdFails: false,
  holds: 0,
  files: null as Set<string> | null,
  stuck: new Set<string>(),
  beforeMove: null as null | ((move: number) => unknown),
  moves: 0,
}));

const storage = () => ({
  from: (bucket: string) => ({
    move: async (
      from: string,
      to: string,
      options: { destinationBucket: string }
    ) => {
      state.moves += 1;
      await state.beforeMove?.(state.moves);
      const source = `${bucket}/${from}`;
      if (state.stuck.has(source)) {
        return { error: { message: 'storage down', status: 500 } };
      }
      if (!state.files!.delete(source)) {
        return { error: { message: 'Object not found', statusCode: '404' } };
      }
      state.files!.add(`${options.destinationBucket}/${to}`);
      return { error: null };
    },
  }),
});

const db = () => ({
  ...(state.files && { storage: storage() }),
  ...memorySupabase(state.tables, {
    listing_file_accounts: () => [],
    ...(!state.holdFails && {
      place_moderation_hold: ({ p_property_id, p_reason }) => {
        const listing = state.tables.properties.find(
          (row) => row.id === p_property_id
        );
        if (!listing) return null;
        const now = new Date(
          Date.UTC(2026, 11, 29) + ++state.holds * 1000
        ).toISOString();
        Object.assign(listing, {
          moderation_hold_at: now,
          moderation_hold_reason: p_reason,
          is_published: false,
        });
        for (const link of state.tables.property_share_grants) {
          if (link.property_id === p_property_id) link.revoked_at ??= now;
        }
        return null;
      },
    }),
  }),
});

vi.mock('@/lib/storage/purge-resized-photos', () => ({
  purgeResizedPhotos: async () => {},
}));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => db() }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => db() }));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async () => ({ success: !state.limited }),
  rateLimitResponse: () => new Response(null, { status: 429 }),
  RATE_LIMITS: { adminAction: {} },
}));
vi.mock('@/lib/auth/account', async (original) => {
  const ctx = async () => ({
    accountId: OURS,
    userId: 'user-1',
    supabase: db(),
  });
  return {
    ...(await original<typeof import('@/lib/auth/account')>()),
    getCurrentAccount: ctx,
    requireRole: ctx,
  };
});
vi.mock('@/lib/auth/platform-admin', async () => {
  const { ForbiddenError } = await import('@/lib/auth/account');
  return {
    requirePlatformAdmin: async () => {
      if (!state.admin) throw new ForbiddenError();
      return { userId: 'platform-1' };
    },
  };
});
vi.mock('@/lib/den/auth', async () => {
  const { toErrorResponse } = await import('@/lib/auth/account');
  const ctx = {
    userId: 'owner-login',
    links: [
      { linkId: 'l1', accountId: OURS, contactId: 'owner-1' },
      { linkId: 'l2', accountId: id(3), contactId: 'owner-2' },
    ],
  };
  type Handler = (c: unknown, r: Request, p: unknown) => Promise<Response>;
  return {
    denAdmin: () => db(),
    withDenAuth: (handler: Handler) => (req: Request, params: unknown) =>
      handler(ctx, req, params).catch(toErrorResponse),
  };
});

import { PATCH as blockBidder } from '@/app/api/den/bids/[id]/block/route';
import { POST as reportBid } from '@/app/api/den/bids/[id]/report/route';
import {
  GET as listReports,
  PATCH as handleReport,
} from '@/app/api/admin/content-reports/route';
import { PATCH as blockContact } from '@/app/api/contacts/[id]/block/route';
import { POST as report } from '@/app/api/content-reports/route';
import { POST as reportListing } from '@/app/api/public/content-reports/route';
import { PATCH as blockSender } from '@/app/api/requirement-account-shares/[id]/block/route';
import { assertNotBlockedBy } from '@/lib/inventory/agent-account-share';
import { isAccountBlocked } from '@/lib/moderation/blocks';

const request = (body: unknown) =>
  new NextRequest('http://localhost/', {
    method: 'POST',
    body: JSON.stringify(body),
  });
const params = (value: string) => ({ params: Promise.resolve({ id: value }) });
const reports = () => state.tables.content_reports ?? [];

beforeEach(() => {
  state.admin = true;
  state.limited = false;
  state.holdFails = false;
  state.holds = 0;
  state.files = null;
  state.stuck = new Set();
  state.beforeMove = null;
  state.moves = 0;
  state.tables = {
    accounts: [
      { id: OURS, name: 'Ours' },
      { id: THEIRS, name: 'Theirs' },
    ],
    contacts: [
      {
        id: 'c1',
        account_id: OURS,
        blocked_at: null,
        do_not_contact: false,
      },
    ],
    messages: [
      {
        id: MESSAGE,
        sender_type: 'customer',
        content_text: 'abuse',
        'conversation.account_id': OURS,
      },
      {
        id: OUR_MESSAGE,
        sender_type: 'agent',
        'conversation.account_id': OURS,
      },
      {
        id: FOREIGN_MESSAGE,
        sender_type: 'customer',
        'conversation.account_id': THEIRS,
      },
    ],
    properties: [
      {
        id: LISTING,
        account_id: THEIRS,
        title: 'Plot',
        is_published: true,
        owner_contact_id: 'owner-1',
        listing_source: 'owner',
      },
      {
        id: id(20),
        account_id: THEIRS,
        owner_contact_id: 'someone-else',
        listing_source: 'owner',
      },
    ],
    property_share_grants: [
      { id: 'g1', property_id: LISTING, revoked_at: null },
      { id: 'g2', property_id: id(20), revoked_at: null },
    ],
    property_bids: [
      {
        id: BID,
        property_id: LISTING,
        owner_account_id: OURS,
        bidder_account_id: THEIRS,
        message: 'rude',
      },
      { id: FOREIGN_BID, property_id: id(20), bidder_account_id: THEIRS },
    ],
    requirement_account_shares: [
      {
        id: SHARE,
        account_id: THEIRS,
        recipient_account_id: OURS,
        recipient_user_id: 'user-1',
        brief: { requirements: 'rude' },
      },
    ],
  };
});

describe('[SAF-002] reporting content', () => {
  it('stores a copy of a received message with the reporter and the workspace', async () => {
    const res = await report(
      request({
        target_type: 'message',
        target_id: MESSAGE,
        reason: 'hate_or_harassment',
        details: ' see this ',
      })
    );
    expect(res.status).toBe(201);
    const { data } = await res.json();
    expect(data.reference).toMatch(/^RPT-[2-9B-Z]{6}$/);
    expect(reports()).toEqual([
      expect.objectContaining({
        reference: data.reference,
        account_id: OURS,
        reporter_user_id: 'user-1',
        details: 'see this',
        content_snapshot: expect.objectContaining({ text: 'abuse' }),
      }),
    ]);
  });

  it.each([
    ['another workspace’s message', 'message', FOREIGN_MESSAGE, 404],
    ['our own message', 'message', OUR_MESSAGE, 400],
    ['a listing through the staff route', 'property', LISTING, 400],
    ['something that is not an id', 'message', 'x', 400],
  ])('refuses %s', async (_what, targetType, targetId, status) => {
    const res = await report(
      request({ target_type: targetType, target_id: targetId, reason: 'other' })
    );
    expect(res.status).toBe(status);
    expect(reports()).toEqual([]);
  });

  it('returns the first reference when the same person reports it again', async () => {
    const send = async () =>
      (
        await (
          await report(
            request({
              target_type: 'requirement_share',
              target_id: SHARE,
              reason: 'other',
            })
          )
        ).json()
      ).data.reference;
    const first = await send();
    reports()[0].status = 'open';
    expect(await send()).toBe(first);
    expect(reports()).toHaveLength(1);
    expect(reports()[0].author_account_id).toBe(THEIRS);
  });

  it('takes a report on a listing from a visitor who is not signed in', async () => {
    const send = (extra: object) =>
      reportListing(
        request({ property_id: LISTING, reason: 'scam_or_false', ...extra })
      );
    expect((await send({ email: 'not an email' })).status).toBe(400);
    expect((await send({ reason: 'because' })).status).toBe(400);
    expect((await send({ email: 'v@example.com' })).status).toBe(201);
    expect(reports()).toEqual([
      expect.objectContaining({
        account_id: THEIRS,
        reporter_email: 'v@example.com',
        reporter_user_id: null,
      }),
    ]);
    state.limited = true;
    expect((await send({})).status).toBe(429);
  });

  it('lets an owner report an offer on their own property only', async () => {
    const send = (bid: string) =>
      reportBid(request({ reason: 'other' }), params(bid) as never);
    expect((await send(FOREIGN_BID)).status).toBe(404);
    expect((await send(BID)).status).toBe(201);
    expect(reports()).toEqual([
      expect.objectContaining({
        author_account_id: THEIRS,
        content_snapshot: expect.objectContaining({ message: 'rude' }),
      }),
    ]);
  });
});

describe('[SAF-005] reviewing a report', () => {
  const act = (action: string, note?: string, holdAt?: unknown) =>
    handleReport(request({ id: id(30), action, note, hold_at: holdAt }));
  const shown = async () => (await (await listReports()).json()).data[0];
  const lift = async (holdAt?: unknown) =>
    act('restore', undefined, holdAt ?? (await shown()).hold_at);

  beforeEach(() => {
    state.tables.content_reports = [
      {
        id: id(30),
        account_id: THEIRS,
        author_account_id: THEIRS,
        target_type: 'property',
        target_id: LISTING,
        reason: 'scam_or_false',
        status: 'open',
      },
    ];
  });

  it('is only for ConvoReal staff', async () => {
    state.admin = false;
    expect((await listReports()).status).toBe(403);
    expect((await act('hide')).status).toBe(403);
    expect(state.tables.properties[0].is_published).toBe(true);
  });

  it('hides the listing and closes its private links, and lifting the hold does not publish it', async () => {
    expect((await act('hide')).status).toBe(200);
    expect(state.tables.properties[0]).toMatchObject({
      is_published: false,
      moderation_hold_reason: 'Scam or false information',
      moderation_hold_at: expect.any(String),
    });
    const [ours, other] = state.tables.property_share_grants;
    expect(ours.revoked_at).toEqual(expect.any(String));
    expect(other.revoked_at).toBeNull();
    const { data } = await (await listReports()).json();
    expect(data[0]).toMatchObject({ hidden: true, author_name: 'Theirs' });

    expect((await lift()).status).toBe(200);
    expect(state.tables.properties[0]).toMatchObject({
      is_published: false,
      moderation_hold_at: null,
    });
    expect(state.tables.property_share_grants[0].revoked_at).toEqual(
      expect.any(String)
    );
  });

  it('says the listing may still be public when the hold fails, and can be tried again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const before = structuredClone(state.tables);
    state.holdFails = true;
    const res = await act('hide');
    expect(res.status).toBe(502);
    expect((await res.json()).error).toContain('may still be public');
    expect(state.tables).toEqual(before);

    state.holdFails = false;
    expect((await act('hide')).status).toBe(200);
    expect(state.tables.property_share_grants[0].revoked_at).toEqual(
      expect.any(String)
    );
  });

  it('keeps the hold and the closed links when the files cannot be moved, and counts the files', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    state.tables.properties[0].images = [`property-images/${THEIRS}/a.jpg`];
    expect((await act('hide')).status).toBe(500);
    expect(state.tables.properties[0].moderation_hold_at).toEqual(
      expect.any(String)
    );
    expect(state.tables.property_share_grants[0].revoked_at).toEqual(
      expect.any(String)
    );
    const { data } = await (await listReports()).json();
    expect(data[0]).toMatchObject({ hidden: true, open_files: 1 });
  });

  describe('lifting a hold while someone else acts on the listing', () => {
    const OPEN = ['a', 'b', 'c'].map(
      (n) => `property-images/${THEIRS}/${n}.jpg`
    );
    const CLOSED = ['a', 'b', 'c'].map(
      (n) => `moderation-held/${THEIRS}/property-images/${n}.jpg`
    );
    const files = () => [...state.files!].sort();
    const listing = () => state.tables.properties[0];
    const beforeMove = (move: number, run: () => unknown) => {
      state.moves = 0;
      state.beforeMove = (n) => (n === move ? run() : null);
    };

    beforeEach(async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      state.files = new Set(OPEN);
      listing().images = OPEN;
      expect((await act('hide')).status).toBe(200);
      expect(files()).toEqual(CLOSED);
    });

    it('needs the hold the person was looking at', async () => {
      const res = await act('restore');
      expect(res.status).toBe(400);
      expect(listing().moderation_hold_at).toBeTruthy();
      expect(files()).toEqual(CLOSED);
    });

    it('keeps a hold that was placed after the page was opened', async () => {
      const seen = (await shown()).hold_at;
      expect((await act('hide')).status).toBe(200);
      const placed = listing().moderation_hold_at;
      expect(placed).not.toBe(seen);
      reports()[0].status = 'open';
      state.moves = 0;

      const res = await lift(seen);
      expect(res.status).toBe(409);
      expect((await res.json()).error).toContain('hidden again');
      expect(listing().moderation_hold_at).toBe(placed);
      expect(state.moves).toBe(0);
      expect(reports()[0].status).toBe('open');

      expect((await lift()).status).toBe(200);
      expect(listing().moderation_hold_at).toBeNull();
      expect(files()).toEqual(OPEN);
    });

    it.each([1, 2, 3])(
      'keeps a hold placed before file %i goes back, and closes the files again',
      async (move) => {
        const seen = (await shown()).hold_at;
        beforeMove(move, () => act('hide'));
        const res = await lift(seen);
        expect(res.status).toBe(409);
        expect(listing().moderation_hold_at).toEqual(expect.any(String));
        expect(listing().moderation_hold_at).not.toBe(seen);
        expect(files()).toEqual(CLOSED);
        expect(await shown()).toMatchObject({ hidden: true, open_files: 0 });
      }
    );

    it('says how many files are open when they cannot be closed again', async () => {
      const seen = (await shown()).hold_at;
      beforeMove(3, async () => {
        await act('hide');
        state.stuck.add(OPEN[1]);
      });
      const res = await lift(seen);
      expect(res.status).toBe(502);
      expect((await res.json()).error).toContain(
        '1 of its files can be opened'
      );
      expect(await shown()).toMatchObject({ hidden: true, open_files: 1 });
    });

    it('closes the files again when one of them cannot be put back', async () => {
      state.stuck.add(CLOSED[2]);
      const res = await lift();
      expect(res.status).toBe(502);
      expect((await res.json()).error).toContain('still hidden');
      expect(listing().moderation_hold_at).toBeTruthy();
      expect(files()).toEqual(CLOSED);
      expect(await shown()).toMatchObject({ hidden: true, open_files: 0 });
    });

    it('is done when someone else has lifted it already', async () => {
      const seen = (await shown()).hold_at;
      expect((await lift(seen)).status).toBe(200);
      expect((await lift(seen)).status).toBe(200);
      expect(listing().moderation_hold_at).toBeNull();
      expect(files()).toEqual(OPEN);
    });

    it('lifts it once when two people do so together', async () => {
      const seen = (await shown()).hold_at;
      beforeMove(2, () => lift(seen));
      expect((await lift(seen)).status).toBe(200);
      expect(listing().moderation_hold_at).toBeNull();
      expect(files()).toEqual(OPEN);
    });
  });

  it('answers that a deleted listing is gone', async () => {
    state.tables.properties = [];
    expect((await act('hide')).status).toBe(404);
    expect(reports()[0].status).toBe('open');
  });

  it('closes a report only with a note on the decision', async () => {
    expect((await act('dismiss')).status).toBe(400);
    expect((await act('dismiss', 'Checked, accurate')).status).toBe(200);
    expect(reports()[0]).toMatchObject({
      status: 'dismissed',
      resolution_note: 'Checked, accurate',
      handled_by: 'platform-1',
    });
  });
});

describe('[SAF-003] blocking a contact', () => {
  it('also turns Do not contact on, and unblocking leaves it on', async () => {
    const send = (blocked: unknown) =>
      blockContact(request({ blocked }), params('c1'));
    expect((await send('yes')).status).toBe(400);
    expect((await send(true)).status).toBe(200);
    expect(state.tables.contacts[0]).toMatchObject({
      blocked_at: expect.any(String),
      blocked_by: 'user-1',
      do_not_contact: true,
    });
    expect((await send(false)).status).toBe(200);
    expect(state.tables.contacts[0]).toMatchObject({
      blocked_at: null,
      do_not_contact: true,
    });
    expect(state.tables.contact_notes).toHaveLength(2);
  });

  it('refuses another workspace’s contact', async () => {
    state.tables.contacts[0].account_id = THEIRS;
    const res = await blockContact(request({ blocked: true }), params('c1'));
    expect(res.status).toBe(404);
    expect(state.tables.contacts[0].blocked_at).toBeNull();
  });
});

describe('[SAF-004] blocking an agency', () => {
  it('stops its shares until it is unblocked', async () => {
    const send = (blocked: boolean) =>
      blockSender(request({ blocked }), params(SHARE));
    const share = () => assertNotBlockedBy(db() as never, OURS, THEIRS);
    await expect(share()).resolves.toBeUndefined();
    expect((await send(true)).status).toBe(200);
    await expect(share()).rejects.toThrow('not accepting shares');
    await expect(
      assertNotBlockedBy(db() as never, THEIRS, OURS)
    ).resolves.toBeUndefined();
    expect((await send(false)).status).toBe(200);
    await expect(share()).resolves.toBeUndefined();
  });

  it('refuses a share that was sent to someone else', async () => {
    state.tables.requirement_account_shares[0].recipient_user_id = 'user-2';
    const res = await blockSender(request({ blocked: true }), params(SHARE));
    expect(res.status).toBe(404);
    expect(state.tables.account_blocks ?? []).toEqual([]);
  });

  it('blocks a bidder for that owner across their agencies, not for other owners', async () => {
    const blocked = (accountId: string, ownerContactId: string | null) =>
      isAccountBlocked(db() as never, {
        accountId,
        blockedAccountId: THEIRS,
        ownerContactId,
      });
    const send = (bid: string, value: boolean) =>
      blockBidder(request({ blocked: value }), params(bid) as never);
    expect((await send(FOREIGN_BID, true)).status).toBe(404);
    expect((await send(BID, true)).status).toBe(200);
    expect(await blocked(OURS, 'owner-1')).toBe(true);
    expect(await blocked(id(3), 'owner-2')).toBe(true);
    expect(await blocked(OURS, 'another-owner')).toBe(false);
    expect(await blocked(OURS, null)).toBe(false);
    expect((await send(BID, false)).status).toBe(200);
    expect(await blocked(OURS, 'owner-1')).toBe(false);
  });
});
