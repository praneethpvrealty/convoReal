import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

const events = vi.hoisted(() => ({
  write: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({
    ok: true,
    duplicate: false,
    eventId: 'ev-1',
    error: null,
  })),
}));
const listing = vi.hoisted(() => ({
  sync: vi.fn<(...args: unknown[]) => Promise<boolean>>(async () => true),
}));
vi.mock('@/lib/inventory/listing-status-sync', () => ({
  setListingStatusFromDeal: (...args: unknown[]) => listing.sync(...args),
}));
vi.mock('./events', () => ({
  writeJourneyEvent: (...args: unknown[]) => events.write(...args),
}));

import {
  dropRejectedJourneyBranches,
  REJECTED_FROM_WHATSAPP_REASON,
} from './rejection-drop';

type Row = {
  id: string;
  stage_id: string;
  stage: { stage_kind: string | null } | null;
};

function fakeDb(
  rows: Row[],
  updateError: { message: string } | null = null,
  deals: Array<{ property_id: string | null }> = [],
  movedTo: Record<string, string> = {}
) {
  const filters: Array<[string, unknown]> = [];
  const updates: Array<{
    id: unknown;
    patch: Record<string, unknown>;
    where: Record<string, unknown>;
  }> = [];
  const db = {
    from: (table: string) => {
      if (table === 'deals') {
        const q = {
          select: () => q,
          eq: () => q,
          not: () => q,
          then: (resolve: (v: unknown) => void) =>
            resolve({ data: deals, error: null }),
        };
        return q;
      }
      expect(table).toBe('journey_items');
      return {
        select: () => {
          const q = {
            eq: (col: string, val: unknown) => {
              filters.push([col, val]);
              return q;
            },
            in: (col: string, val: unknown) => {
              filters.push([col, val]);
              return q;
            },
            then: (resolve: (v: unknown) => void) =>
              resolve({ data: rows, error: null }),
          };
          return q;
        },
        update: (patch: Record<string, unknown>) => {
          const where: Record<string, unknown> = {};
          const q = {
            eq: (col: string, val: unknown) => {
              where[col] = val;
              return q;
            },
            select: () => q,
            then: (resolve: (v: unknown) => void) => {
              updates.push({ id: where.id, patch, where });
              const current = rows.find((r) => r.id === where.id);
              const matched =
                !updateError &&
                current &&
                (movedTo[current.id] ?? current.stage_id) === where.stage_id;
              resolve({
                data: matched ? [{ id: where.id }] : [],
                error: updateError,
              });
            },
          };
          return q;
        },
      };
    },
  } as unknown as SupabaseClient;
  return { db, filters, updates };
}

describe('dropRejectedJourneyBranches', () => {
  it('[JRN-029] drops the active open-enquiry branch the lead turned down and logs it', async () => {
    events.write.mockClear();
    const { db, filters, updates } = fakeDb([
      { id: 'ji-1', stage_id: 'st-shortlist', stage: { stage_kind: 'active' } },
    ]);
    const dropped = await dropRejectedJourneyBranches(db, {
      accountId: 'acc-1',
      contactId: 'c-1',
      propertyIds: ['p-1'],
    });
    expect(dropped).toEqual(['ji-1']);
    expect(filters).toContainEqual(['account_id', 'acc-1']);
    expect(filters).toContainEqual(['contact_id', 'c-1']);
    expect(filters).toContainEqual(['property_id', ['p-1']]);
    expect(filters).toContainEqual(['status', 'active']);
    expect(updates).toHaveLength(1);
    expect(updates[0].id).toBe('ji-1');
    expect(updates[0].patch).toMatchObject({
      status: 'dropped',
      drop_reason: REJECTED_FROM_WHATSAPP_REASON,
    });
    expect(events.write).toHaveBeenCalledWith(
      expect.objectContaining({
        itemId: 'ji-1',
        eventType: 'dropped',
        fromStageId: 'st-shortlist',
        toStageId: 'st-shortlist',
      })
    );
  });

  it('[JRN-029] leaves a branch at a closing or won stage alone', async () => {
    events.write.mockClear();
    const { db, updates } = fakeDb([
      { id: 'ji-c', stage_id: 'st-token', stage: { stage_kind: 'closing' } },
      { id: 'ji-w', stage_id: 'st-won', stage: { stage_kind: 'won' } },
    ]);
    const dropped = await dropRejectedJourneyBranches(db, {
      accountId: 'acc-1',
      contactId: 'c-1',
      propertyIds: ['p-1', 'p-2'],
    });
    expect(dropped).toEqual([]);
    expect(updates).toHaveLength(0);
    expect(events.write).not.toHaveBeenCalled();
  });

  it('[JRN-029] logs no event when the drop fails and skips an empty list', async () => {
    events.write.mockClear();
    const { db } = fakeDb([{ id: 'ji-1', stage_id: 'st-1', stage: null }], {
      message: 'boom',
    });
    expect(
      await dropRejectedJourneyBranches(db, {
        accountId: 'acc-1',
        contactId: 'c-1',
        propertyIds: ['p-1'],
      })
    ).toEqual([]);
    expect(events.write).not.toHaveBeenCalled();
    expect(
      await dropRejectedJourneyBranches(db, {
        accountId: 'acc-1',
        contactId: 'c-1',
        propertyIds: [],
      })
    ).toEqual([]);
  });

  it('[JRN-029] re-syncs the listing of a deal the dropped branch held', async () => {
    listing.sync.mockClear();
    const { db } = fakeDb(
      [{ id: 'ji-1', stage_id: 'st-1', stage: { stage_kind: 'active' } }],
      null,
      [{ property_id: 'p-1' }, { property_id: 'p-1' }]
    );
    await dropRejectedJourneyBranches(db, {
      accountId: 'acc-1',
      contactId: 'c-1',
      propertyIds: ['p-1'],
    });
    expect(listing.sync).toHaveBeenCalledTimes(1);
    expect(listing.sync).toHaveBeenCalledWith(db, 'acc-1', 'p-1', 'Available');
  });

  it('[JRN-029] never throws, so the reply to the lead still goes out', async () => {
    const db = {
      from: () => {
        throw new Error('db down');
      },
    } as unknown as SupabaseClient;
    await expect(
      dropRejectedJourneyBranches(db, {
        accountId: 'acc-1',
        contactId: 'c-1',
        propertyIds: ['p-1'],
      })
    ).resolves.toEqual([]);
  });

  it('[JRN-029] does not drop a branch whose deal moved to a closing stage after the read', async () => {
    events.write.mockClear();
    listing.sync.mockClear();
    const { db, updates } = fakeDb(
      [
        {
          id: 'ji-1',
          stage_id: 'st-shortlist',
          stage: { stage_kind: 'active' },
        },
      ],
      null,
      [],
      { 'ji-1': 'st-token' }
    );
    const dropped = await dropRejectedJourneyBranches(db, {
      accountId: 'acc-1',
      contactId: 'c-1',
      propertyIds: ['p-1'],
    });
    expect(updates[0].where).toMatchObject({
      status: 'active',
      stage_id: 'st-shortlist',
    });
    expect(dropped).toEqual([]);
    expect(events.write).not.toHaveBeenCalled();
    expect(listing.sync).not.toHaveBeenCalled();
  });
});
