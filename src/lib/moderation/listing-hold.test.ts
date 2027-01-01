import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { memorySupabase, withFailingTable } from '@/test/memory-supabase';
import {
  checkListingBeforeSend,
  isListingHidden,
  listingForBuyer,
  sendableListingIds,
  sendableMatches,
} from './listing-hold';

const HELD_AT = '2026-12-30T05:00:00.000Z';

describe('[SAF-005] a listing as a buyer may hear of it', () => {
  it('is left exactly as it is when it is not hidden', () => {
    const listing = {
      title: 'Lotus Court Villa',
      status: 'Available',
      moderation_hold_at: null,
    };
    expect(listingForBuyer(listing)).toBe(listing);
    expect(isListingHidden(listing)).toBe(false);
    expect(isListingHidden(null)).toBe(false);
  });

  it('keeps its id and loses everything that names or shows it when hidden', () => {
    const seen = listingForBuyer({
      id: 'p-1',
      title: 'Lotus Court Villa',
      property_code: 'PROP-77',
      status: 'Available',
      is_published: false,
      bedrooms: 4,
      location: '80 Feet Road',
      sublocality: 'Koramangala',
      city: 'Bengaluru',
      images: ['lotus.jpg'],
      video_url: 'lotus.mp4',
      moderation_hold_at: HELD_AT,
    });
    expect(seen).toEqual({
      id: 'p-1',
      title: '',
      property_code: null,
      status: 'Archived',
      is_published: false,
      bedrooms: null,
      location: null,
      sublocality: null,
      city: null,
      images: [],
      video_url: null,
      moderation_hold_at: HELD_AT,
    });
    expect(isListingHidden(seen)).toBe(true);
  });
});

describe('[SAF-005] a read that decides whether a listing may be sent asks for the hold', () => {
  it.each([
    ['src/app/api/properties/[id]/document-requests/route.ts', 1],
    ['src/app/api/whatsapp/broadcast/route.ts', 1],
    ['src/lib/inventory/document-requests.ts', 1],
    ['src/lib/inventory/location-requests.ts', 2],
    ['src/lib/showcase/view-nudges.ts', 1],
    ['src/lib/whatsapp/share-feedback.ts', 1],
  ])('%s', (file, reads) => {
    const source = readFileSync(join(process.cwd(), file), 'utf8');
    expect(
      source.match(
        /from\('properties'\)\s*\.select\(\s*'[^']*moderation_hold_at/g
      )
    ).toHaveLength(reads);
  });
});

describe('[SAF-005] checking a listing right before a send', () => {
  const db = memorySupabase({
    properties: [
      { id: 'p1', account_id: 'a1', moderation_hold_at: null },
      { id: 'p2', account_id: 'a1', moderation_hold_at: HELD_AT },
    ],
  }) as unknown as SupabaseClient;

  it.each([
    ['a listing with no hold', 'a1', 'p1', 'ok'],
    ['a hidden listing', 'a1', 'p2', 'hidden'],
    ['a deleted listing', 'a1', 'p3', 'gone'],
    ["another workspace's listing", 'a2', 'p1', 'gone'],
  ])('answers for %s', async (_, account, listing, expected) => {
    expect(await checkListingBeforeSend(db, account, listing)).toBe(expected);
  });

  it('does not take a failed read for a listing with no hold', async () => {
    const failing = withFailingTable(db, 'properties');
    expect(await checkListingBeforeSend(failing, 'a1', 'p1')).toBe('unread');
  });

  it('keeps only the listings of this workspace that are there and not hidden', async () => {
    const asked = ['p1', 'p2', 'p3'];
    expect([...(await sendableListingIds(db, 'a1', asked))]).toEqual(['p1']);
    expect((await sendableListingIds(db, 'a2', asked)).size).toBe(0);
    expect((await sendableListingIds(db, 'a1', [])).size).toBe(0);
  });

  it('keeps the matches that may still be sent in the order they were ranked', async () => {
    const all = memorySupabase({
      properties: ['m1', 'm2', 'm3', 'm4'].map((id) => ({
        id,
        account_id: id === 'm4' ? 'a2' : 'a1',
        moderation_hold_at: id === 'm2' ? HELD_AT : null,
      })),
    }) as never;
    const ranked = ['m3', 'm2', 'gone', 'm4', 'm1'].map((id, rank) => ({
      property: { id },
      rank,
    }));
    expect(await sendableMatches(all, 'a1', ranked)).toEqual([
      { property: { id: 'm3' }, rank: 0 },
      { property: { id: 'm1' }, rank: 4 },
    ]);
    expect(await sendableMatches(all, 'a1', [])).toEqual([]);
    expect(
      await sendableMatches(withFailingTable(all, 'properties'), 'a1', ranked)
    ).toEqual([]);
  });

  it('asks about a long list in parts, and loses only the part that cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const ids = Array.from({ length: 250 }, (_, n) => `p-${n}`);
    const asked: number[] = [];
    let failing = -1;
    const query = {
      select: () => query,
      eq: () => query,
      in: async (_column: string, part: string[]) => {
        asked.push(part.length);
        return asked.length - 1 === failing
          ? { data: null, error: { message: 'invented outage' } }
          : { data: part.map((id) => ({ id })), error: null };
      },
    };
    const parts = { from: () => query } as never;
    expect([...(await sendableListingIds(parts, 'a1', ids))]).toEqual(ids);
    expect(asked).toEqual([100, 100, 50]);

    asked.length = 0;
    failing = 1;
    expect([...(await sendableListingIds(parts, 'a1', ids))]).toEqual([
      ...ids.slice(0, 100),
      ...ids.slice(200),
    ]);
  });

  it('keeps none of them when the read fails', async () => {
    const failing = withFailingTable(db, 'properties');
    expect((await sendableListingIds(failing, 'a1', ['p1'])).size).toBe(0);
  });
});
