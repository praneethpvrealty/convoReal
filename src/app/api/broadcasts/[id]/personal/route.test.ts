import type { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const BROADCAST = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const CONTACT = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const LISTING = '99999999-9999-4999-8999-999999999999';

type Row = Record<string, unknown>;

const state = vi.hoisted(() => ({
  refused: false,
  limited: false,
  broadcast: null as Record<string, unknown> | null,
  recipient: null as Record<string, unknown> | null,
  person: null as Record<string, unknown> | null,
  listed: [] as Array<Record<string, unknown>>,
  retryWon: false,
  movedTo: null as string | null,
  writes: [] as Array<{
    table: string;
    kind: string;
    value: Record<string, unknown>;
    filters: unknown[][];
  }>,
  reads: [] as Array<{ table: string; filters: unknown[][] }>,
}));

const mint = vi.hoisted(() => vi.fn());
const logShare = vi.hoisted(() => vi.fn());
const mirror = vi.hoisted(() => vi.fn());
const listSends = vi.hoisted(() => vi.fn());

function table(name: string) {
  let write: { kind: string; value: Row } | null = null;
  const filters: unknown[][] = [];
  const builder: Record<string, unknown> = {};
  for (const step of ['select', 'order', 'limit']) {
    builder[step] = () => builder;
  }
  for (const step of ['eq', 'is', 'in']) {
    builder[step] = (...args: unknown[]) => {
      filters.push([step, ...args]);
      return builder;
    };
  }
  for (const kind of ['update', 'insert']) {
    builder[kind] = (value: Row) => {
      write = { kind, value };
      return builder;
    };
  }
  const answer = () => {
    if (write) {
      state.writes.push({ table: name, ...write, filters });
      const won =
        name !== 'broadcast_recipients' ||
        (!state.retryWon &&
          filters.every(
            ([step, key, values]) =>
              step !== 'in' ||
              key !== 'status' ||
              (values as string[]).includes(
                state.movedTo ?? String(state.recipient?.status)
              )
          ));
      return { data: won ? [{ id: 'row' }] : [], error: null };
    }
    state.reads.push({ table: name, filters });
    const data =
      name === 'broadcasts'
        ? state.broadcast
        : name === 'broadcast_recipients'
          ? state.recipient
          : name === 'contacts'
            ? { id: CONTACT, classification: 'Buyer' }
            : null;
    return { data, error: null };
  };
  builder.maybeSingle = () => Promise.resolve(answer());
  builder.then = (resolve: (value: unknown) => unknown) =>
    Promise.resolve(answer()).then(resolve);
  return builder;
}

vi.mock('@/lib/auth/account', () => ({
  requireWriteRole: async () => {
    if (state.refused)
      throw new Error('Read-only members cannot make changes.');
    return {
      accountId: 'acct-1',
      userId: 'user-1',
      supabase: { from: (name: string) => table(name) },
    };
  },
  toErrorResponse: (err: unknown) =>
    Response.json(
      { error: String(err) },
      { status: state.refused ? 403 : 500 }
    ),
}));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async () => ({ success: !state.limited }),
  rateLimitResponse: () =>
    Response.json({ error: 'slow down' }, { status: 429 }),
  RATE_LIMITS: { adminAction: {} },
}));
vi.mock('@/lib/broadcasts/personal-list', () => ({
  listPersonalSends: listSends,
}));
vi.mock('@/lib/copilot/live/people-query', () => ({
  findLivePeople: async () => (state.person ? [state.person] : []),
}));
vi.mock('@/lib/inventory/tracked-listing-links', () => ({
  shareableListings: async () => ({ listed: state.listed, withheld: 0 }),
  trackedListingLinks: mint,
}));
vi.mock('@/lib/whatsapp/message-sender', () => ({
  resolveMessageSender: async () => ({}),
  messageSenderLabel: () => 'Meher from Harbour Realty',
}));
vi.mock('@/lib/whatsapp/share-property-send', () => ({
  logPropertyShare: logShare,
}));
vi.mock('@/lib/buyer/shared-listings', () => ({
  mirrorSharedListingsToPortfolio: mirror,
}));
vi.mock('@/lib/buyer/auth', () => ({ buyerAdmin: () => ({}) }));

import {
  FOLLOW_UP_LIMIT_REFUSAL,
  FOLLOW_UP_UNEXPLAINED_REFUSAL,
} from '@/lib/broadcasts/personal-follow-up';
import {
  EXPERIMENT_SUPPRESSION_MESSAGE,
  MARKETING_SUPPRESSION_MESSAGE,
} from '@/lib/whatsapp/delivery-failure';
import { GET, PATCH, POST } from './route';

const call = (
  handler: typeof POST,
  body: unknown,
  id: string = BROADCAST
): Promise<Response> =>
  handler(
    new Request('https://app.test', {
      method: 'POST',
      body: JSON.stringify(body),
    }) as unknown as NextRequest,
    { params: Promise.resolve({ id }) }
  );

const ask = {
  contact_id: CONTACT,
  property_id: LISTING,
  message: 'The owner has agreed.',
};

beforeEach(() => {
  Object.assign(state, {
    refused: false,
    limited: false,
    retryWon: false,
    movedTo: null,
    writes: [],
    reads: [],
    broadcast: { id: BROADCAST, name: 'Harbour View update' },
    recipient: {
      id: 'r1',
      status: 'failed',
      personal_sent_at: null,
      error_message: 'Template parameter missing',
    },
    listed: [{ id: LISTING }],
    person: {
      id: CONTACT,
      name: 'Tarini Rao',
      phone: '98000 00001',
      role: 'Buyer',
      doNotContact: false,
      saidStop: false,
      updatesOff: false,
      turnedDown: false,
    },
  });
  mint.mockReset().mockResolvedValue({
    links: { [LISTING]: 'https://show.test/p?s=1' },
  });
  logShare.mockReset().mockResolvedValue(true);
  mirror.mockReset().mockResolvedValue({});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('POST /api/broadcasts/[id]/personal', () => {
  it('[CPL-044] returns the person’s own chat with the message and their tracked link, and records nothing as sent', async () => {
    const response = await call(POST, ask);
    expect(response.status).toBe(200);
    const { data } = await response.json();
    const url = new URL(data.url);
    expect(url.origin + url.pathname).toBe('https://wa.me/919800000001');
    expect(url.searchParams.get('text')).toBe(
      'Hi Tarini, this is Meher from Harbour Realty.\n\nThe owner has agreed.\n\n📸 Photos and full details:\nhttps://show.test/p?s=1'
    );
    expect(data.linked).toBe(true);
    expect(mint).toHaveBeenCalledWith(
      expect.objectContaining({ accountId: 'acct-1', userId: 'user-1' }),
      {
        listed: [{ id: LISTING }],
        label: 'Harbour View update',
        contactId: CONTACT,
      }
    );
    expect(state.reads[0]).toEqual({
      table: 'broadcasts',
      filters: [
        ['eq', 'account_id', 'acct-1'],
        ['eq', 'id', BROADCAST],
      ],
    });
    expect(state.writes).toEqual([]);
  });

  it.each([
    ['Meta dropped it under the frequency cap', '[Error 131049] Not delivered'],
    ['Meta holds the number in an experiment', '(#130472) Experiment'],
    ['the stored frequency-cap wording', MARKETING_SUPPRESSION_MESSAGE],
    ['the stored experiment wording', EXPERIMENT_SUPPRESSION_MESSAGE],
  ])(
    '[CPL-045] opens the chat the member asked for when %s, and writes nothing',
    async (_, error_message) => {
      state.recipient = { id: 'r1', status: 'failed', error_message };
      const response = await call(POST, ask);
      expect(response.status).toBe(200);
      expect((await response.json()).data.url).toContain('https://wa.me/');
      expect(state.writes).toEqual([]);
    }
  );

  it.each([
    ['a rate limit ended the retries', '[Error 131056] Pair rate limit hit'],
    ['the number sent too fast', '[Error 130429] Rate limit hit'],
  ])(
    '[CPL-045] opens no chat when %s, and writes nothing',
    async (_, error_message) => {
      state.recipient = { id: 'r1', status: 'failed', error_message };
      const response = await call(POST, ask);
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({ error: FOLLOW_UP_LIMIT_REFUSAL });
      expect(mint).not.toHaveBeenCalled();
      expect(state.writes).toEqual([]);
    }
  );

  it('[CPL-045] opens no chat while the business number is retrying, and leaves that retry alone', async () => {
    state.recipient = { id: 'r1', status: 'rate_limited' };
    const response = await call(POST, ask);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: FOLLOW_UP_LIMIT_REFUSAL });
    expect(mint).not.toHaveBeenCalled();
    expect(state.writes).toEqual([]);
  });

  it('[CPL-045] opens the chat while Meta’s marketing pause on the contact stands, unless the business number is retrying', async () => {
    const paused = (until: string) => ({
      id: 'r1',
      status: 'failed',
      error_message: 'Template parameter missing',
      contact: { whatsapp_marketing_suppressed_until: until },
    });
    state.recipient = paused('2999-01-01T00:00:00Z');
    expect((await call(POST, ask)).status).toBe(200);

    state.recipient = {
      ...paused('2999-01-01T00:00:00Z'),
      status: 'rate_limited',
    };
    expect((await call(POST, ask)).status).toBe(409);
    expect(state.writes).toEqual([]);
  });

  it.each([
    ['no reason was stored', null],
    ['Meta gave no detail', 'WhatsApp could not deliver this message.'],
    ['only the fallback was stored', 'Delivery failed'],
  ])(
    '[CPL-045] opens no chat when %s, because it may have been a limit',
    async (_, error_message) => {
      state.recipient = { id: 'r1', status: 'failed', error_message };
      const response = await call(POST, ask);
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({
        error: FOLLOW_UP_UNEXPLAINED_REFUSAL,
      });
      expect(mint).not.toHaveBeenCalled();
      expect(state.writes).toEqual([]);
    }
  );

  it('[CPL-045] never counts an opened chat as sent: only the member saying it went is recorded', async () => {
    for (let opened = 0; opened < 3; opened += 1) {
      expect((await call(POST, ask)).status).toBe(200);
    }
    expect(state.writes).toEqual([]);
    expect(logShare).not.toHaveBeenCalled();
    expect(mirror).not.toHaveBeenCalled();

    expect((await call(PATCH, ask)).status).toBe(200);
    expect(state.writes.map(({ table, kind }) => [table, kind])).toEqual([
      ['broadcast_recipients', 'update'],
      ['contact_notes', 'insert'],
    ]);
    expect(state.writes[0].value).toMatchObject({
      personal_sent_at: expect.any(String),
    });
    expect(logShare).toHaveBeenCalledTimes(1);
  });

  it('[CPL-044] refuses someone who must not be messaged, was reached, or was already messaged', async () => {
    const usual = state.person;
    for (const over of [
      { doNotContact: true },
      { saidStop: true },
      { updatesOff: true },
      { turnedDown: true },
      { closed: true },
      { phone: null },
    ]) {
      state.person = { ...usual, ...over };
      expect((await call(POST, ask)).status).toBe(409);
    }
    state.person = usual;
    for (const over of [
      { status: 'delivered' },
      { status: 'sending' },
      { personal_sent_at: '2026-12-25T06:00:00Z' },
      { error_message: 'Contact opted out of messages' },
      { error_message: 'Message undeliverable' },
    ]) {
      state.recipient = { id: 'r1', status: 'failed', ...over };
      expect((await call(POST, ask)).status).toBe(409);
    }
    expect(mint).not.toHaveBeenCalled();
    expect(state.writes).toEqual([]);
  });

  it('[CPL-044] refuses another account’s broadcast, a person it was not for, and a read-only member', async () => {
    state.recipient = null;
    expect((await call(POST, ask)).status).toBe(404);
    state.broadcast = null;
    expect((await call(POST, ask)).status).toBe(404);
    state.refused = true;
    expect((await call(POST, ask)).status).toBe(403);
    expect((await call(PATCH, ask)).status).toBe(403);
  });

  it('[CPL-044] validates what it is given and is rate limited', async () => {
    expect((await call(POST, { ...ask, message: ' ' })).status).toBe(400);
    expect((await call(POST, { ...ask, contact_id: 'x' })).status).toBe(400);
    expect((await call(POST, { ...ask, property_id: 'x' })).status).toBe(400);
    expect((await call(POST, ask, 'x')).status).toBe(400);
    state.limited = true;
    expect((await call(POST, ask)).status).toBe(429);
  });

  it('[CPL-044] still opens the chat when the listing cannot be linked', async () => {
    state.listed = [];
    const { data } = await (await call(POST, ask)).json();
    expect(data.linked).toBe(false);
    expect(decodeURIComponent(data.url)).not.toContain('Photos');
    expect(mint).not.toHaveBeenCalled();
  });
});

describe('PATCH /api/broadcasts/[id]/personal', () => {
  it('[CPL-044] records the send on the broadcast, the contact and the share ledger', async () => {
    const response = await call(PATCH, ask);
    expect(await response.json()).toEqual({
      data: { recorded: true, logged: true },
    });
    expect(state.writes[0]).toMatchObject({
      table: 'broadcast_recipients',
      value: { personal_sent_at: expect.any(String), status: 'failed' },
      filters: [
        ['eq', 'id', 'r1'],
        ['is', 'personal_sent_at', null],
        ['in', 'status', ['failed', 'rate_limited']],
      ],
    });
    expect(state.writes[1]).toMatchObject({
      table: 'contact_notes',
      kind: 'insert',
      value: {
        account_id: 'acct-1',
        contact_id: CONTACT,
        user_id: 'user-1',
        note_text: expect.stringContaining(
          '“Harbour View update”, which WhatsApp did not deliver'
        ),
      },
    });
    expect(logShare).toHaveBeenCalledWith(
      expect.anything(),
      'acct-1',
      'user-1',
      LISTING,
      CONTACT,
      'Buyer',
      { journeyVisible: true }
    );
    expect(mirror).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['pending', { status: 'failed' }],
    ['sending', {}],
    ['delivered', {}],
  ])(
    '[CPL-044] says they may have both when the business number got to them meanwhile (%s)',
    async (movedTo, change) => {
      state.movedTo = movedTo;
      expect((await call(PATCH, ask)).status).toBe(200);
      const [mark, note] = state.writes.slice(-2);
      expect(mark.value).toEqual({
        personal_sent_at: expect.any(String),
        ...change,
      });
      expect(note.value.note_text).toBe(
        '📱 Sent from personal WhatsApp: “Harbour View update”. The business number was messaging them too, so they may have both.'
      );
      expect(logShare).toHaveBeenCalledTimes(1);
    }
  );

  it('[CPL-044] records one send once', async () => {
    state.recipient = {
      id: 'r1',
      status: 'failed',
      personal_sent_at: '2026-12-25T06:00:00Z',
    };
    expect((await call(PATCH, ask)).status).toBe(200);
    state.recipient = { id: 'r1', status: 'failed', personal_sent_at: null };
    state.retryWon = true;
    expect((await call(PATCH, ask)).status).toBe(200);
    expect(state.writes.map((write) => write.table)).toEqual([
      'broadcast_recipients',
      'broadcast_recipients',
      'broadcast_recipients',
    ]);
    expect(logShare).not.toHaveBeenCalled();
  });

  it('[BRC-006] lists who can be messaged for the caller’s own account only, and refuses read-only members', async () => {
    const read = (id: string = BROADCAST) =>
      GET(new Request('https://app.test') as unknown as NextRequest, {
        params: Promise.resolve({ id }),
      });
    listSends.mockReset().mockResolvedValue({ title: 'Message 1 person' });
    expect(await (await read()).json()).toEqual({
      data: { title: 'Message 1 person' },
    });
    expect(listSends).toHaveBeenCalledWith(
      expect.objectContaining({ accountId: 'acct-1' }),
      BROADCAST
    );
    expect(state.writes).toEqual([]);
    listSends.mockResolvedValue(null);
    expect((await read()).status).toBe(404);
    expect((await read('nope')).status).toBe(404);
    state.refused = true;
    expect((await read()).status).toBe(403);
  });
});
