import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Share-instance stamping on the public Pulse beacon (migration 173):
 * a valid share token from the same account labels the inserted
 * events; a token from another account (or garbage) must be dropped,
 * never letting a forged id label a tenant's events. The Supabase
 * admin client is stubbed; rate limiting runs for real.
 */

interface QueuedResponse {
  data?: unknown;
  error?: unknown;
}

let queues: Record<string, QueuedResponse[]>;
let inserts: Array<{ table: string; rows: unknown }>;
let updates: Array<{ table: string; values: unknown }>;
let rpcs: Array<{ fn: string; args: Record<string, unknown> }>;
let identity: QueuedResponse;

const { getCurrentAccount } = vi.hoisted(() => ({
  getCurrentAccount: vi.fn(),
}));

vi.mock('@/lib/auth/account', () => ({ getCurrentAccount }));

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    rpc(fn: string, args: Record<string, unknown>) {
      rpcs.push({ fn, args });
      return Promise.resolve({
        data: identity.data,
        error: identity.error ?? null,
      });
    },
    from(table: string) {
      const response = (queues[table] ?? []).shift() ?? {
        data: null,
        error: null,
      };
      const builder: { [k: string]: (...args: unknown[]) => unknown } = {
        select: () => builder,
        eq: () => builder,
        is: () => builder,
        update: (values: unknown) => {
          updates.push({ table, values });
          return builder;
        },
        insert: (rows: unknown) => {
          inserts.push({ table, rows });
          return Promise.resolve({ error: null });
        },
        maybeSingle: () => Promise.resolve(response),
        then: (resolve: unknown, reject: unknown) =>
          Promise.resolve({ error: null }).then(
            resolve as (v: unknown) => unknown,
            reject as (v: unknown) => unknown
          ),
      };
      return builder;
    },
  }),
}));

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://test.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';

const { POST } = await import('./route');
const { mintForwardToken } = await import('@/lib/showcase/forward-token');

const ACCOUNT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SHARE = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

let sessionCounter = 0;

function beacon(extra: Record<string, unknown> = {}) {
  return new Request('http://localhost/api/public/showcase-events', {
    method: 'POST',
    body: JSON.stringify({
      account_id: ACCOUNT,
      // Unique per test — the rate limiter is keyed on session and its
      // state is module-global, so a shared key would bleed budgets.
      session_key: `sess-${++sessionCounter}`,
      events: [{ type: 'open' }],
      ...extra,
    }),
  }) as never;
}

function insertedEvents(): Array<{
  share_id: string | null;
  contact_id: string | null;
  via_contact_id: string | null;
  event_type: string;
  metadata: Record<string, unknown>;
}> {
  const batch = inserts.find((i) => i.table === 'showcase_events');
  return (batch?.rows ?? []) as Array<{
    share_id: string | null;
    contact_id: string | null;
    via_contact_id: string | null;
    event_type: string;
    metadata: Record<string, unknown>;
  }>;
}

beforeEach(() => {
  queues = { accounts: [{ data: { id: ACCOUNT }, error: null }] };
  inserts = [];
  updates = [];
  rpcs = [];
  identity = { data: [{ contact_id: null, via_contact_id: null }] };
  getCurrentAccount.mockRejectedValue(new Error('Unauthorized'));
});

describe('showcase-events beacon — internal workspace exclusion', () => {
  it('[PRP-011] excludes signed-in members viewing their own showcase', async () => {
    getCurrentAccount.mockResolvedValue({ accountId: ACCOUNT });

    const res = await POST(beacon());

    expect(res.status).toBe(204);
    expect(insertedEvents()).toHaveLength(0);
  });

  it('keeps signed-in members of another workspace as visitors', async () => {
    getCurrentAccount.mockResolvedValue({
      accountId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    });

    const res = await POST(beacon());

    expect(res.status).toBe(204);
    expect(insertedEvents()).toHaveLength(1);
  });
});

describe('showcase-events beacon — search activity', () => {
  it('normalizes and stores a visitor search string', async () => {
    const res = await POST(
      beacon({
        events: [
          {
            type: 'search',
            metadata: { query: '  Domlur   commercial\n building  ' },
          },
        ],
      })
    );

    expect(res.status).toBe(204);
    expect(insertedEvents()).toHaveLength(1);
    expect(insertedEvents()[0]).toMatchObject({
      event_type: 'search',
      metadata: { query: 'Domlur commercial building' },
    });
  });

  it('drops a search event without a usable string', async () => {
    const res = await POST(
      beacon({
        events: [{ type: 'search', metadata: { query: '   ' } }],
      })
    );

    expect(res.status).toBe(204);
    expect(insertedEvents()).toHaveLength(0);
  });
});

describe('showcase-events beacon — share-instance stamping', () => {
  it('stamps events with a share id that belongs to the account', async () => {
    queues.showcase_share_links = [{ data: { id: SHARE }, error: null }];

    const res = await POST(beacon({ share_id: SHARE }));

    expect(res.status).toBe(204);
    expect(insertedEvents()).toHaveLength(1);
    expect(insertedEvents()[0].share_id).toBe(SHARE);
  });

  it("drops a share id that doesn't resolve within the account", async () => {
    queues.showcase_share_links = [{ data: null, error: null }];

    const res = await POST(beacon({ share_id: SHARE }));

    expect(res.status).toBe(204);
    expect(insertedEvents()).toHaveLength(1);
    expect(insertedEvents()[0].share_id).toBeNull();
  });

  it('ignores a non-UUID share id without a lookup', async () => {
    const res = await POST(beacon({ share_id: 'not-a-uuid' }));

    expect(res.status).toBe(204);
    expect(insertedEvents()).toHaveLength(1);
    expect(insertedEvents()[0].share_id).toBeNull();
  });

  it('inserts with a null share id when none is sent', async () => {
    const res = await POST(beacon());

    expect(res.status).toBe(204);
    expect(insertedEvents()).toHaveLength(1);
    expect(insertedEvents()[0].share_id).toBeNull();
  });
});

describe('showcase-events beacon — personalized link attribution', () => {
  const CONTACT = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

  it('resolves the ref through resolve_showcase_visitor with the session', async () => {
    identity = { data: [{ contact_id: CONTACT, via_contact_id: null }] };

    await POST(beacon({ ref: CONTACT, session_key: 'sess-first-device' }));

    expect(rpcs).toEqual([
      {
        fn: 'resolve_showcase_visitor',
        args: {
          p_account_id: ACCOUNT,
          p_session_key: 'sess-first-device',
          p_contact_id: CONTACT,
        },
      },
    ]);
  });

  it('attributes the first device to open the link and stitches its earlier events', async () => {
    identity = { data: [{ contact_id: CONTACT, via_contact_id: null }] };

    await POST(beacon({ ref: CONTACT }));

    expect(insertedEvents()[0].contact_id).toBe(CONTACT);
    expect(insertedEvents()[0].via_contact_id).toBeNull();
    expect(updates).toEqual([
      { table: 'showcase_events', values: { contact_id: CONTACT } },
    ]);
  });

  it('[PLS-003] records a forwarded link as a guest via the contact, never as the contact', async () => {
    identity = { data: [{ contact_id: null, via_contact_id: CONTACT }] };

    await POST(beacon({ ref: CONTACT }));

    expect(insertedEvents()[0].contact_id).toBeNull();
    expect(insertedEvents()[0].via_contact_id).toBe(CONTACT);
    expect(updates).toEqual([]);
  });

  it('[PLS-003] keeps a known device attributed when it arrives on the bare link', async () => {
    identity = { data: [{ contact_id: CONTACT, via_contact_id: null }] };

    await POST(beacon());

    expect(rpcs[0].args.p_contact_id).toBeNull();
    expect(insertedEvents()[0].contact_id).toBe(CONTACT);
  });

  it('[PLS-022] records a visit from the Share button as a guest of the contact who shared it', async () => {
    queues.contacts = [{ data: { id: CONTACT }, error: null }];

    await POST(beacon({ via: mintForwardToken(ACCOUNT, CONTACT) }));

    expect(rpcs[0].args.p_contact_id).toBeNull();
    expect(insertedEvents()[0].contact_id).toBeNull();
    expect(insertedEvents()[0].via_contact_id).toBe(CONTACT);
    expect(updates).toEqual([]);
  });

  it('[PLS-022] ignores a raw contact id, another account token and a contact not in the account', async () => {
    for (const via of [
      CONTACT,
      mintForwardToken('dddddddd-dddd-4ddd-8ddd-dddddddddddd', CONTACT),
    ]) {
      queues = {
        accounts: [{ data: { id: ACCOUNT }, error: null }],
        contacts: [{ data: { id: CONTACT }, error: null }],
      };
      inserts = [];
      await POST(beacon({ via }));
      expect(insertedEvents()[0].via_contact_id).toBeNull();
    }
    queues = { accounts: [{ data: { id: ACCOUNT }, error: null }] };
    inserts = [];
    await POST(beacon({ via: mintForwardToken(ACCOUNT, CONTACT) }));
    expect(insertedEvents()[0].via_contact_id).toBeNull();
  });

  it('[PLS-022] never records a contact as their own guest when they open the link they shared', async () => {
    identity = { data: [{ contact_id: CONTACT, via_contact_id: null }] };
    queues.contacts = [{ data: { id: CONTACT }, error: null }];

    await POST(beacon({ via: mintForwardToken(ACCOUNT, CONTACT) }));

    expect(insertedEvents()[0].contact_id).toBe(CONTACT);
    expect(insertedEvents()[0].via_contact_id).toBeNull();
  });

  it('passes a non-UUID ref as no contact', async () => {
    await POST(beacon({ ref: 'not-a-uuid' }));

    expect(rpcs[0].args.p_contact_id).toBeNull();
    expect(insertedEvents()[0].contact_id).toBeNull();
    expect(insertedEvents()[0].via_contact_id).toBeNull();
  });

  it('still records the events anonymously when identity resolution fails', async () => {
    identity = { data: null, error: { message: 'boom' } };

    const res = await POST(beacon({ ref: CONTACT }));

    expect(res.status).toBe(204);
    expect(insertedEvents()).toHaveLength(1);
    expect(insertedEvents()[0].contact_id).toBeNull();
    expect(updates).toEqual([]);
  });
});

describe('showcase-events beacon — seller page attribution', () => {
  const SELLER = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

  it('[SLP-005] credits a guest on a seller page to that seller and flags the open', async () => {
    queues.contacts = [
      { data: { id: SELLER, account_id: ACCOUNT }, error: null },
      { data: { id: SELLER, is_merged: false }, error: null },
    ];

    const res = await POST(
      beacon({
        seller_page: 'bcdfghjkmn',
        events: [{ type: 'open' }, { type: 'view_property' }],
      })
    );

    expect(res.status).toBe(204);
    const rows = insertedEvents();
    expect(rows).toHaveLength(2);
    expect(rows.every((row) => row.via_contact_id === SELLER)).toBe(true);
    expect(rows[0].metadata).toEqual({ seller_page: true });
    expect(rows[1].metadata).toEqual({});
  });

  it('keeps an identified visitor as themselves rather than a guest of the seller', async () => {
    const VISITOR = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
    identity = { data: [{ contact_id: VISITOR, via_contact_id: null }] };
    queues.contacts = [
      { data: { id: SELLER, account_id: ACCOUNT }, error: null },
    ];

    await POST(beacon({ seller_page: 'bcdfghjkmn', ref: VISITOR }));

    expect(insertedEvents()[0]).toMatchObject({
      contact_id: VISITOR,
      via_contact_id: null,
    });
  });

  it('drops a slug that does not resolve within the account', async () => {
    queues.contacts = [{ data: null, error: null }];

    await POST(beacon({ seller_page: 'bcdfghjkmn' }));

    expect(insertedEvents()[0]).toMatchObject({
      via_contact_id: null,
      metadata: {},
    });
  });

  it('never looks up a malformed slug', async () => {
    queues.contacts = [
      { data: { id: SELLER, account_id: ACCOUNT }, error: null },
    ];

    await POST(beacon({ seller_page: "x' or 1=1" }));

    expect(insertedEvents()[0].via_contact_id).toBeNull();
    expect(queues.contacts).toHaveLength(1);
  });
});

describe('[PLS-024] links sent before the contact was merged', () => {
  const KEPT = '11111111-1111-4111-8111-111111111111';
  const DUPLICATE = '22222222-2222-4222-8222-222222222222';
  const merged = {
    data: { id: DUPLICATE, is_merged: true, merged_into_id: KEPT },
    error: null,
  };
  const kept = {
    data: { id: KEPT, is_merged: false, merged_into_id: null },
    error: null,
  };

  it('credits a visit through the Share button to the kept contact', async () => {
    queues.contacts = [merged, kept];
    await POST(beacon({ via: mintForwardToken(ACCOUNT, DUPLICATE) }));
    expect(insertedEvents()[0]).toMatchObject({
      contact_id: null,
      via_contact_id: KEPT,
    });
  });

  it('credits a visit to a seller page to the kept contact', async () => {
    queues.contacts = [
      { data: { id: DUPLICATE, account_id: ACCOUNT }, error: null },
      merged,
      kept,
    ];
    await POST(beacon({ seller_page: 'bcdfghjkmn' }));
    expect(insertedEvents()[0].via_contact_id).toBe(KEPT);
  });

  it('never makes the kept contact their own guest', async () => {
    identity = { data: [{ contact_id: KEPT, via_contact_id: null }] };
    queues.contacts = [merged, kept];
    await POST(beacon({ via: mintForwardToken(ACCOUNT, DUPLICATE) }));
    expect(insertedEvents()[0]).toMatchObject({
      contact_id: KEPT,
      via_contact_id: null,
    });
  });

  it('credits nobody when the merge leads outside the account', async () => {
    queues.contacts = [merged, { data: null, error: null }];
    await POST(beacon({ via: mintForwardToken(ACCOUNT, DUPLICATE) }));
    expect(insertedEvents()[0].via_contact_id).toBeNull();
  });

  it('credits nobody for a seller page that was turned off', async () => {
    queues.contacts = [{ data: null, error: null }, merged, kept];
    await POST(beacon({ seller_page: 'bcdfghjkmn' }));
    expect(insertedEvents()[0].via_contact_id).toBeNull();
  });
});
