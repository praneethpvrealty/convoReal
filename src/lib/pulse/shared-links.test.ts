import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  PULSE_SHARED_LINKS_PAGE_SIZE,
  formatTimeSpent,
  nextPulseSharedLinkCursor,
  sharedLinkListingDetail,
  sharedLinkNote,
  sharedLinkRecipient,
  sharedLinkState,
  sharedLinkStatus,
  sharedLinkTimeSpent,
  sharedLinkTitle,
  type PulseSharedLinkRow,
} from './shared-links';
import { loadPulseSharedLinks } from './shared-links-queries';

const ago = () => '5m ago';

const listing = {
  property_id: 'p1',
  title: 'BTM plot',
  property_code: 'PROP-3011',
  views: 2,
  dwell_ms: 130_000,
  photo_opens: 1,
  map_taps: 0,
  whatsapp_taps: 0,
};

const waiting: PulseSharedLinkRow = {
  id: 's1',
  created_at: '2026-12-25T03:38:36.763647+00:00',
  label: '3 commercial properties',
  contact_id: 'c1',
  contact_name: 'Divya Herle',
  contact_phone: '+919000000001',
  listings_shared: 3,
  opened_by_recipient: false,
  visitors: 0,
  other_visitors: 0,
  opens: 0,
  dwell_ms: 0,
  first_opened_at: null,
  last_opened_at: null,
  known_visitors: [],
  listings: [],
};

const opened: PulseSharedLinkRow = {
  ...waiting,
  opened_by_recipient: true,
  visitors: 1,
  opens: 3,
  dwell_ms: 200_000,
  first_opened_at: '2026-12-25T04:00:00Z',
  last_opened_at: '2026-12-25T05:00:00Z',
  listings: [listing, { ...listing, property_id: 'p2', dwell_ms: 70_000 }],
};

describe('[PLS-017] what a shared link says about the person it was for', () => {
  it('says an unopened link is not opened yet, and nothing else', () => {
    expect(sharedLinkState(waiting)).toBe('waiting');
    expect(sharedLinkStatus(waiting, ago)).toBe('Not opened yet');
    expect(sharedLinkTimeSpent(waiting)).toBe('');
    expect(sharedLinkNote(waiting)).toBe('');
    expect(sharedLinkRecipient(waiting)).toBe('Divya Herle');
  });

  it('says how often, how long and on how many listings', () => {
    expect(sharedLinkStatus(opened, ago)).toBe('Opened 3 times · last 5m ago');
    expect(sharedLinkStatus({ ...opened, opens: 1 }, () => 'Just now')).toBe(
      'Opened just now'
    );
    expect(sharedLinkTimeSpent(opened)).toBe('3m 20s looking at 2 listings');
    expect(sharedLinkListingDetail(listing)).toBe(
      '2m 10s · 2 views · opened photos'
    );
  });

  it('never says the person opened it when only another device did', () => {
    const forwarded: PulseSharedLinkRow = {
      ...opened,
      opened_by_recipient: false,
      other_visitors: 1,
    };
    expect(sharedLinkState(forwarded)).toBe('elsewhere');
    expect(sharedLinkStatus(forwarded, ago)).toBe(
      'Opened on another device · last 5m ago'
    );
    expect(sharedLinkNote(forwarded)).toContain(
      'This may be Divya Herle on a new phone, or someone the link was forwarded to.'
    );
  });

  it('mentions the other devices beside the person’s own visits, and known visitors by name', () => {
    expect(
      sharedLinkNote({
        ...opened,
        visitors: 3,
        other_visitors: 2,
        known_visitors: [{ id: 'c2', name: 'Ravi' }],
      })
    ).toBe('Also opened on 2 other devices. Known visitors: Ravi.');
  });

  it('counts visitors when no person was chosen', () => {
    const open: PulseSharedLinkRow = {
      ...opened,
      contact_id: null,
      contact_name: null,
      opened_by_recipient: false,
      visitors: 2,
      other_visitors: 2,
    };
    expect(sharedLinkRecipient(open)).toBeNull();
    expect(sharedLinkState(open)).toBe('opened');
    expect(sharedLinkStatus(open, ago)).toBe(
      'Opened by 2 visitors · last 5m ago'
    );
    expect(sharedLinkNote(open)).toBe('');
  });

  it('names a share by its title, its size or as the showcase link', () => {
    expect(sharedLinkTitle(waiting)).toBe('3 commercial properties');
    expect(sharedLinkTitle({ ...waiting, label: null })).toBe('3 listings');
    expect(
      sharedLinkTitle({ ...waiting, label: null, listings_shared: 0 })
    ).toBe('Showcase link');
  });

  it('writes time the way people say it, and nothing for no time', () => {
    expect(formatTimeSpent(0)).toBe('');
    expect(formatTimeSpent(Number.NaN)).toBe('');
    expect(formatTimeSpent(45_400)).toBe('45s');
    expect(formatTimeSpent(120_000)).toBe('2m');
    expect(formatTimeSpent(3_900_000)).toBe('1h 5m');
    expect(sharedLinkTimeSpent({ ...opened, dwell_ms: 0 })).toBe(
      'Looked at 2 listings'
    );
  });
});

describe('[PLS-017] the shared links query', () => {
  it('asks for one page after the last share it showed, keeping the exact timestamp', async () => {
    const rpc = vi.fn(async () => ({ data: [waiting], error: null }));
    const db = { rpc } as unknown as Parameters<typeof loadPulseSharedLinks>[0];
    const cursor = nextPulseSharedLinkCursor([waiting], 1);
    expect(cursor).toEqual({ before: waiting.created_at, beforeId: 's1' });
    expect(await loadPulseSharedLinks(db, 'acc-1', cursor)).toEqual([waiting]);
    expect(rpc).toHaveBeenCalledWith('pulse_shared_links', {
      p_account_id: 'acc-1',
      p_before: waiting.created_at,
      p_before_id: 's1',
      p_limit: PULSE_SHARED_LINKS_PAGE_SIZE,
    });
    expect(nextPulseSharedLinkCursor([waiting])).toBeNull();
  });

  it('answers members of the account only, and never trusts the beacon’s time', () => {
    const sql = readFileSync(
      resolve(
        __dirname,
        '../../../supabase/migrations/20261225040000_showcase_share_link_recipient.sql'
      ),
      'utf8'
    );
    expect(sql).toContain('AND is_account_member(p_account_id)');
    expect(sql).toMatch(
      /REVOKE ALL ON FUNCTION public\.pulse_shared_links\([^)]*\) FROM PUBLIC, anon/
    );
    expect(sql).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.pulse_shared_links\([^)]*\) TO authenticated/
    );
    expect(sql).toContain('1800000');
    expect(sql.match(/c\.account_id = p_account_id/g)).toHaveLength(2);
    expect(sql).toContain('p.account_id = p_account_id');
    expect(sql).not.toMatch(/\bDROP\b/);
  });
});
