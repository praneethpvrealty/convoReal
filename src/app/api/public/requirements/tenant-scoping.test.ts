import { beforeEach, describe, expect, it, vi } from 'vitest';

// Same generic service-role stand-in as the inquiry test: SELECTs match
// fixtures against all eq filters (so an account_id filter excluding a
// foreign row returns null); INSERTs are captured.
type Row = Record<string, unknown>;
let fixtures: Record<string, Row[]>;
let inserts: Record<string, Row[]>;

function makeAdmin() {
  return {
    from(table: string) {
      const filters: Row = {};
      let mode: 'select' | 'insert' | 'update' = 'select';
      let insertRow: Row | null = null;
      const b: Record<string, unknown> = {
        select: () => b,
        or: () => b,
        order: () => b,
        insert: (payload: Row | Row[]) => {
          mode = 'insert';
          const rows = Array.isArray(payload) ? payload : [payload];
          (inserts[table] ||= []).push(...rows);
          insertRow = { id: `${table}-new`, ...rows[0] };
          return b;
        },
        update: () => {
          mode = 'update';
          return b;
        },
        eq: (c: string, v: unknown) => {
          filters[c] = v;
          return b;
        },
        maybeSingle: () => resolve(),
        single: () => resolve(),
        then: (res: (v: unknown) => unknown) =>
          Promise.resolve({ data: insertRow, error: null }).then(res),
      };
      function resolve() {
        if (mode === 'insert')
          return Promise.resolve({ data: insertRow, error: null });
        const rows = fixtures[table] || [];
        const found =
          rows.find((r) =>
            Object.entries(filters).every(([k, v]) => r[k] === v)
          ) || null;
        return Promise.resolve({ data: found, error: null });
      }
      return b;
    },
  };
}

vi.mock('@/lib/contacts/blocked-phone', () => ({
  blockedPhoneResponse: async () => null,
}));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => makeAdmin() }));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: () => ({ success: true }),
  rateLimitResponse: () => new Response(null, { status: 429 }),
}));
vi.mock('@/lib/whatsapp/phone-utils', () => ({
  normalizePhoneWithCountryCode: () => '919900277111',
}));
vi.mock('@/app/api/leads/email-webhook/db-utils', () => ({
  assignTagsToContact: vi.fn(async () => undefined),
}));

const { POST } = await import('./route');

function post(body: unknown) {
  return POST(
    new Request('http://localhost/api/public/requirements', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  );
}

const VICTIM = 'acc-victim';
const OWNER_USER = 'user-victim-owner';

beforeEach(() => {
  fixtures = {
    accounts: [{ id: VICTIM, owner_user_id: OWNER_USER }],
    contacts: [
      {
        id: 'foreign-contact',
        account_id: 'acc-other',
        email: 'agent@other.com',
      },
      { id: 'own-contact', account_id: VICTIM, email: 'agent@victim.com' },
    ],
    profiles: [
      {
        email: 'agent@victim.com',
        user_id: 'user-victim-agent',
        account_id: VICTIM,
      },
    ],
    conversations: [],
  };
  inserts = {};
});

describe('POST /api/public/requirements — cross-tenant user_id scoping', () => {
  it('ignores a foreign referrer contact; new contact is owned by the account owner', async () => {
    const res = await post({
      accountId: VICTIM,
      phone: '9900277111',
      referrerContactId: 'foreign-contact',
    });
    expect(res.status).toBe(200);

    expect(inserts.contacts?.[0].user_id).toBe(OWNER_USER);
    expect(inserts.contacts?.[0].user_id).not.toBe('user-victim-agent');
    expect(inserts.contact_notes?.[0].user_id).toBe(OWNER_USER);
  });

  it('resolves the agent from a referrer contact in the same account', async () => {
    await post({
      accountId: VICTIM,
      phone: '9900277111',
      referrerContactId: 'own-contact',
    });

    expect(inserts.contacts?.[0].user_id).toBe('user-victim-agent');
  });

  it('[ACC-037] files under the owner when the referring agent has left the workspace', async () => {
    fixtures.profiles[0].account_id = 'acc-other';
    await post({
      accountId: VICTIM,
      phone: '9900277111',
      referrerContactId: 'own-contact',
    });

    expect(inserts.contacts?.[0].user_id).toBe(OWNER_USER);
  });

  it('[INB-055] files the requirements form in the thread as a private note, never as a WhatsApp message from the lead', async () => {
    await post({ accountId: VICTIM, phone: '9900277111' });
    expect(inserts.messages?.[0]).toMatchObject({
      sender_type: 'bot',
      private: true,
    });
  });
});

describe('POST /api/public/requirements — budget magnitude inference', () => {
  it('expands small budget values by Crore/Lakh magnitude', async () => {
    // 2 -> 2 Cr (2e7), 5 -> 5 Cr (5e7); values are < 100 so treated as Crores.
    await post({
      accountId: VICTIM,
      phone: '9900277111',
      minBudget: 2,
      maxBudget: 5,
    });
    expect(inserts.contacts?.[0].min_budget).toBe(20_000_000);
    expect(inserts.contacts?.[0].max_budget).toBe(50_000_000);
  });

  it('passes already-large budget values through unchanged', async () => {
    await post({
      accountId: VICTIM,
      phone: '9900277111',
      minBudget: 5_000_000,
      maxBudget: 25_000_000,
    });
    expect(inserts.contacts?.[0].min_budget).toBe(5_000_000);
    expect(inserts.contacts?.[0].max_budget).toBe(25_000_000);
  });
});

describe('POST /api/public/requirements — tapped listing intent', () => {
  it('stores the intent the visitor tapped in the assistant', async () => {
    await post({
      accountId: VICTIM,
      phone: '9900277111',
      listingTypes: ['Rent'],
    });
    expect(inserts.contacts?.[0].pref_listing_types).toEqual(['Rent']);
  });

  it('leaves intent unset for the plain form, which asks no such question', async () => {
    await post({ accountId: VICTIM, phone: '9900277111' });
    expect(inserts.contacts?.[0].pref_listing_types).toBeUndefined();
  });

  it('drops a value outside the listing-type vocabulary', async () => {
    await post({
      accountId: VICTIM,
      phone: '9900277111',
      listingTypes: ['Renting', 42],
    });
    expect(inserts.contacts?.[0].pref_listing_types).toBeUndefined();
  });
});

describe('POST /api/public/requirements — bounded locations', () => {
  it('[INB-015] truncates an oversize locations array and each overlong entry', async () => {
    const res = await post({
      accountId: VICTIM,
      phone: '9900277111',
      locations: [
        ...Array.from(
          { length: 1000 },
          (_, i) => `Area ${i} ${'x'.repeat(500)}`
        ),
        42,
      ],
    });
    expect(res.status).toBe(200);
    const areas = inserts.contacts?.[0].areas_of_interest as string[];
    expect(areas).toHaveLength(20);
    expect(areas.every((area) => area.length <= 120)).toBe(true);
    expect(areas[0].startsWith('Area 0 ')).toBe(true);
  });

  it('keeps an ordinary locations list as posted', async () => {
    await post({
      accountId: VICTIM,
      phone: '9900277111',
      locations: ['HSR Layout', ' Whitefield '],
    });
    expect(inserts.contacts?.[0].areas_of_interest).toEqual([
      'HSR Layout',
      'Whitefield',
    ]);
  });
});

describe('POST /api/public/requirements — seller page attribution', () => {
  beforeEach(() => {
    fixtures.contacts.push(
      { id: 'seller-1', account_id: VICTIM, seller_page_slug: 'bcdfghjkmn' },
      {
        id: 'seller-foreign',
        account_id: 'acc-other',
        seller_page_slug: 'pqrstvwxyz',
      }
    );
  });

  it('[SLP-005] records the seller whose page the requirement came from', async () => {
    const res = await post({
      accountId: VICTIM,
      phone: '9900277111',
      sellerPage: 'bcdfghjkmn',
    });
    expect(res.status).toBe(200);
    expect(inserts.contacts?.[0].referrer_contact_id).toBe('seller-1');
  });

  it("ignores another account's seller slug", async () => {
    await post({
      accountId: VICTIM,
      phone: '9900277111',
      sellerPage: 'pqrstvwxyz',
    });
    expect(inserts.contacts?.[0].referrer_contact_id).toBeNull();
  });
});
