import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * A personal-WhatsApp share logged from the share sheet. The ledger call
 * used to sit behind `profile.account_id` read off the auth store, so a
 * session whose launch-time profile fetch had failed shared the listing,
 * made no request at all, and reported "Not recorded" — the share in
 * praneethpvrealty/convoReal PROP-2199 on 13 Oct 2026. The ledger is now
 * posted first and unconditionally; only the timeline note needs the
 * profile, and that is loaded on demand.
 */

const writes: Array<{ table: string; row: Record<string, unknown> }> = [];
const ledgerReads: Array<Array<[string, unknown]>> = [];
let ledgerRows: Array<{ contact_id: string }> = [];
let journeyRow: { id: string } | null = null;

vi.mock('./api', () => ({
  apiFetch: vi.fn(),
  ApiError: class extends Error {},
  isTimeout: () => false,
  isRateLimited: () => false,
}));
vi.mock('./app-foreground', () => ({
  whenAppActive: vi.fn(async () => {}),
}));
vi.mock('./auth-store', () => ({
  ensureProfile: vi.fn(),
  currentUserId: vi.fn(),
}));
vi.mock('./supabase', () => ({
  supabase: {
    from: (table: string) => ({
      select: () => {
        const filters: Array<[string, unknown]> = [['table', table]];
        ledgerReads.push(filters);
        const query = {
          limit: () => query,
          maybeSingle: async () => ({ data: journeyRow, error: null }),
          eq: (column: string, value: unknown) => {
            filters.push([column, value]);
            return query;
          },
          in: (column: string, value: unknown) => {
            filters.push([column, value]);
            return query;
          },
          or: (value: unknown) => {
            filters.push(['or', value]);
            return Promise.resolve({ data: ledgerRows, error: null });
          },
        };
        return query;
      },
      update: (row: Record<string, unknown>) => ({
        eq: async () => {
          writes.push({ table, row });
          return { data: null, error: null };
        },
      }),
      insert: async (row: Record<string, unknown>) => {
        writes.push({ table, row });
        return { data: null, error: null };
      },
    }),
  },
}));

const { apiFetch } = await import('./api');
const { whenAppActive } = await import('./app-foreground');
const { ensureProfile, currentUserId } = await import('./auth-store');
const { logExternalShare } = await import('./property-share-actions');

type Contact = Parameters<typeof logExternalShare>[0];
type Property = Parameters<typeof logExternalShare>[1];

const contact = { id: 'c1', classification: 'Buyer' } as Contact;
const property = {
  id: 'p1',
  property_code: 'PROP-2199',
  title: 'Commercial 50x80 Old House',
} as Property;

beforeEach(() => {
  writes.length = 0;
  ledgerReads.length = 0;
  ledgerRows = [];
  journeyRow = null;
  vi.mocked(apiFetch).mockReset();
  vi.mocked(ensureProfile).mockReset();
  vi.mocked(currentUserId).mockReset();
  vi.mocked(whenAppActive).mockClear();
});

describe('[JRN-021] logExternalShare', () => {
  it('records the share on the ledger even when the profile has not loaded', async () => {
    vi.mocked(ensureProfile).mockResolvedValue(null);
    vi.mocked(currentUserId).mockResolvedValue(null);
    vi.mocked(apiFetch).mockResolvedValue({
      data: { recorded: 1, failed: [] },
    });

    await expect(logExternalShare(contact, property)).resolves.toBe(true);

    expect(apiFetch).toHaveBeenCalledTimes(1);
    const [path, init] = vi.mocked(apiFetch).mock.calls[0];
    expect(path).toBe('/api/properties/share-log');
    expect(JSON.parse((init as { body: string }).body)).toEqual({
      property_id: 'p1',
      recipients: [{ contact_id: 'c1', classification: 'Buyer' }],
      channel: 'whatsapp',
    });
    expect(writes).toEqual([]);
  });

  it('writes the timeline note once the profile is loaded on demand', async () => {
    vi.mocked(ensureProfile).mockResolvedValue({
      account_id: 'acc-1',
      account_role: 'owner',
    });
    vi.mocked(currentUserId).mockResolvedValue('u1');
    vi.mocked(apiFetch).mockResolvedValue({
      data: { recorded: 1, failed: [] },
    });

    await expect(logExternalShare(contact, property)).resolves.toBe(true);

    expect(writes.map((w) => w.table).sort()).toEqual([
      'contact_notes',
      'contacts',
    ]);
    const note = writes.find((w) => w.table === 'contact_notes')?.row;
    expect(note).toMatchObject({
      contact_id: 'c1',
      user_id: 'u1',
      account_id: 'acc-1',
      note_text:
        '📱 Shared via personal WhatsApp\n🏠 Property: [PROP-2199] Commercial 50x80 Old House',
    });
  });

  it('reports the share as unrecorded only when the server never records it', async () => {
    vi.mocked(ensureProfile).mockResolvedValue(null);
    vi.mocked(currentUserId).mockResolvedValue(null);
    vi.mocked(apiFetch).mockResolvedValue({
      data: { recorded: 0, failed: ['c1'] },
    });

    await expect(logExternalShare(contact, property)).resolves.toBe(false);
    expect(apiFetch).toHaveBeenCalledTimes(6);
    expect(whenAppActive).toHaveBeenCalledTimes(1);
  });

  it('settles a share whose answers were lost in both rounds against the ledger', async () => {
    vi.mocked(ensureProfile).mockResolvedValue({
      account_id: 'acc-1',
      account_role: 'owner',
    });
    vi.mocked(currentUserId).mockResolvedValue('u1');
    vi.mocked(apiFetch).mockRejectedValue(new Error('Network request failed'));
    ledgerRows = [{ contact_id: 'c1' }];
    journeyRow = { id: 'ji1' };

    await expect(logExternalShare(contact, property)).resolves.toBe(true);
    expect(apiFetch).toHaveBeenCalledTimes(6);
    expect(whenAppActive).toHaveBeenCalledTimes(2);
    const reads = Object.fromEntries(
      ledgerReads.map((filters) => {
        const entries = Object.fromEntries(filters);
        return [entries.table as string, entries];
      })
    );
    expect(reads.property_shares).toMatchObject({
      account_id: 'acc-1',
      property_id: 'p1',
      contact_id: ['c1'],
    });
    expect(String(reads.property_shares.or)).toMatch(
      /^last_shared_at\.gte\..+,created_at\.gte\..+$/
    );
    expect(reads.journey_items).toMatchObject({
      account_id: 'acc-1',
      contact_id: 'c1',
      property_id: 'p1',
    });
  });

  it('keeps an unanswered share unrecorded when the pair never reached the journey', async () => {
    vi.mocked(ensureProfile).mockResolvedValue({
      account_id: 'acc-1',
      account_role: 'owner',
    });
    vi.mocked(currentUserId).mockResolvedValue('u1');
    vi.mocked(apiFetch).mockRejectedValue(new Error('Network request failed'));
    ledgerRows = [{ contact_id: 'c1' }];

    await expect(logExternalShare(contact, property)).resolves.toBe(false);
  });

  it('never overrides a round the server answered as failed', async () => {
    vi.mocked(ensureProfile).mockResolvedValue({
      account_id: 'acc-1',
      account_role: 'owner',
    });
    vi.mocked(currentUserId).mockResolvedValue('u1');
    vi.mocked(apiFetch).mockResolvedValue({
      data: { recorded: 0, failed: ['c1'] },
    });
    ledgerRows = [{ contact_id: 'c1' }];
    journeyRow = { id: 'ji1' };

    await expect(logExternalShare(contact, property)).resolves.toBe(false);
    expect(ledgerReads).toEqual([]);
  });

  it('still reports the share unrecorded when the ledger has no row for it', async () => {
    vi.mocked(ensureProfile).mockResolvedValue({
      account_id: 'acc-1',
      account_role: 'owner',
    });
    vi.mocked(currentUserId).mockResolvedValue('u1');
    vi.mocked(apiFetch).mockRejectedValue(new Error('Network request failed'));

    journeyRow = { id: 'ji1' };

    await expect(logExternalShare(contact, property)).resolves.toBe(false);
    expect(ledgerReads).toHaveLength(2);
  });

  it('posts the ledger again once the app returns from the WhatsApp hand-off', async () => {
    vi.mocked(ensureProfile).mockResolvedValue(null);
    vi.mocked(currentUserId).mockResolvedValue(null);
    const lost = new Error('Network request failed');
    vi.mocked(apiFetch)
      .mockRejectedValueOnce(lost)
      .mockRejectedValueOnce(lost)
      .mockRejectedValueOnce(lost)
      .mockResolvedValue({ data: { recorded: 1, failed: [] } });

    await expect(logExternalShare(contact, property)).resolves.toBe(true);
    expect(whenAppActive).toHaveBeenCalledTimes(1);
    expect(apiFetch).toHaveBeenCalledTimes(4);
  });
});
