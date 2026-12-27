import { beforeEach, describe, expect, it, vi } from 'vitest';

const CONTACT = '11111111-1111-4111-8111-111111111111';
const PROPERTY = '22222222-2222-4222-8222-222222222222';

let existingItem: { id: string; hidden: boolean } | null;
let placedItem: { hidden: boolean } | null;
let itemReads: number;
let lookupError: { message: string } | null;
let contactRow: { id: string } | null;
let propertyRow: { id: string } | null;
let shownIds: string[][];
let showResult: { data: string[] | null; error: { message: string } | null };
let ensured: Array<Record<string, unknown>>;
let ensureResult: { id: string } | null;
let scopes: Array<{ table: string; column: string; value: unknown }>;
let readOnly: boolean;

function ctxDb() {
  return {
    from(table: 'journey_items' | 'contacts' | 'properties') {
      const builder: Record<string, (...args: unknown[]) => unknown> = {
        select: () => builder,
        eq: (column: unknown, value: unknown) => {
          scopes.push({ table, column: String(column), value });
          return builder;
        },
        maybeSingle: async () => {
          if (table === 'journey_items') {
            itemReads += 1;
            return {
              data: itemReads === 1 ? existingItem : placedItem,
              error: null,
            };
          }
          if (lookupError) return { data: null, error: lookupError };
          return {
            data: table === 'contacts' ? contactRow : propertyRow,
            error: null,
          };
        },
      };
      return builder;
    },
    rpc: async (_name: string, args: { p_item_ids: string[] }) => {
      shownIds.push(args.p_item_ids);
      return showResult;
    },
  };
}

vi.mock('@/lib/auth/account', () => ({
  requireWriteRole: async () => {
    if (readOnly) {
      throw Object.assign(new Error('Read-only members cannot make changes.'), {
        status: 403,
      });
    }
    return { supabase: ctxDb(), accountId: 'acc-1', userId: 'user-1' };
  },
  toErrorResponse: (err: unknown) =>
    Response.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: (err as { status?: number })?.status ?? 500 }
    ),
}));

vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async () => ({ success: true }),
  rateLimitResponse: () =>
    Response.json({ error: 'rate limited' }, { status: 429 }),
  RATE_LIMITS: { adminAction: {} },
}));

vi.mock('@/lib/journey/capture-server', () => ({
  captureReasonForSource: () => 'Added manually',
  ensureJourneyItem: vi.fn(
    async (_db: unknown, input: Record<string, unknown>) => {
      ensured.push(input);
      return ensureResult;
    }
  ),
}));

const { POST, parseAddJourneyItemInput } = await import('./route');

function request(body: unknown) {
  return new Request('http://localhost/api/journey/items', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

const pair = { contact_id: CONTACT, property_id: PROPERTY };

beforeEach(() => {
  existingItem = null;
  placedItem = { hidden: false };
  itemReads = 0;
  lookupError = null;
  contactRow = { id: CONTACT };
  propertyRow = { id: PROPERTY };
  shownIds = [];
  showResult = { data: ['item-1'], error: null };
  ensured = [];
  ensureResult = { id: 'item-new' };
  scopes = [];
  readOnly = false;
});

describe('POST /api/journey/items', () => {
  it('[CTM-025] rejects a body without both ids', () => {
    expect(parseAddJourneyItemInput(null).ok).toBe(false);
    expect(parseAddJourneyItemInput({ contact_id: CONTACT }).ok).toBe(false);
    expect(
      parseAddJourneyItemInput({ contact_id: 'x', property_id: PROPERTY }).ok
    ).toBe(false);
    expect(parseAddJourneyItemInput(pair)).toEqual({
      ok: true,
      value: { contactId: CONTACT, propertyId: PROPERTY },
    });
  });

  it('[CTM-025] adds a new pair visibly at the first stage as a manual capture', async () => {
    const res = await POST(request(pair));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      data: { item_id: 'item-new', outcome: 'added' },
    });
    expect(ensured).toEqual([
      {
        accountId: 'acc-1',
        userId: 'user-1',
        contactId: CONTACT,
        propertyId: PROPERTY,
        source: 'manual',
        hidden: false,
        reason: 'Added manually',
      },
    ]);
  });

  it('[CTM-025] scopes every read to the caller account', async () => {
    await POST(request(pair));
    for (const table of ['journey_items', 'contacts', 'properties']) {
      expect(scopes).toContainEqual({
        table,
        column: 'account_id',
        value: 'acc-1',
      });
    }
  });

  it('[CTM-025] shows a pair waiting in the Captured tray instead of adding a second', async () => {
    existingItem = { id: 'item-1', hidden: true };
    const res = await POST(request(pair));
    expect(await res.json()).toEqual({
      data: { item_id: 'item-1', outcome: 'shown' },
    });
    expect(shownIds).toEqual([['item-1']]);
    expect(ensured).toEqual([]);
  });

  it('[CTM-025] leaves a pair already on the journey untouched', async () => {
    existingItem = { id: 'item-1', hidden: false };
    const res = await POST(request(pair));
    expect(await res.json()).toEqual({
      data: { item_id: 'item-1', outcome: 'already_on_journey' },
    });
    expect(shownIds).toEqual([]);
    expect(ensured).toEqual([]);
  });

  it('[CTM-025] refuses a contact or property outside the account', async () => {
    contactRow = null;
    expect((await POST(request(pair))).status).toBe(404);
    contactRow = { id: CONTACT };
    propertyRow = null;
    itemReads = 0;
    expect((await POST(request(pair))).status).toBe(404);
    expect(ensured).toEqual([]);
  });

  it('[CTM-025] reports a tray item that could not be shown', async () => {
    existingItem = { id: 'item-1', hidden: true };
    showResult = { data: [], error: null };
    expect((await POST(request(pair))).status).toBe(500);
  });

  it('[CTM-025] shows a pair that was captured hidden while it was being added', async () => {
    placedItem = { hidden: true };
    const res = await POST(request(pair));
    expect(await res.json()).toEqual({
      data: { item_id: 'item-new', outcome: 'shown' },
    });
    expect(shownIds).toEqual([['item-new']]);
  });

  it('[CTM-025] reports a failed contact or property lookup as an error, not as a missing record', async () => {
    lookupError = { message: 'timeout' };
    const res = await POST(request(pair));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'timeout' });
    expect(ensured).toEqual([]);
  });

  it('[CTM-025] refuses read-only members', async () => {
    readOnly = true;
    expect((await POST(request(pair))).status).toBe(403);
    expect(ensured).toEqual([]);
  });
});
