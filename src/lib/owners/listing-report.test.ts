import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { memorySupabase } from '@/test/memory-supabase';
import {
  buildOwnerListingReportMessage,
  loadOwnerListingReport,
  quoteLabel,
} from './listing-report';

const OWNER = { id: 'owner', name: 'Sarigama', phone: '+61400000000' };

function audienceRow(id: string, enquired: boolean) {
  return { contact_id: id, name: `Buyer ${id}`, phone: '98', enquired };
}

function load(
  quotes: Record<string, unknown>[],
  bids: Record<string, unknown>[] = []
) {
  const db = memorySupabase(
    { property_buyer_quotes: quotes, property_bids: bids },
    {
      property_audience: () => [
        audienceRow('a', true),
        audienceRow('b', true),
        audienceRow('c', false),
        audienceRow('owner', true),
      ],
      property_shortlist_count: () => 3,
    }
  );
  return loadOwnerListingReport(db as unknown as SupabaseClient, {
    accountId: 'acc',
    property: {
      id: 'p',
      title: 'Corner plot',
      property_code: 'PROP-2888',
      listing_type: 'Sale',
    },
    owner: OWNER,
    agentName: 'Asha',
    agencyName: 'Lake Realty',
  });
}

function quote(contact: string, amount: number, account = 'acc') {
  return {
    account_id: account,
    property_id: 'p',
    contact_id: contact,
    amount,
  };
}

describe('owner listing report', () => {
  it('[OLR-001] counts enquiries, shortlists and quotes for this listing only', async () => {
    const report = await load([
      quote('a', 13_500_000),
      quote('b', 14_200_000),
      quote('owner', 99_000_000),
      quote('a', 50_000_000, 'other-account'),
    ]);
    expect(report.enquiries).toBe(2);
    expect(report.shortlisted).toBe(3);
    expect(report.quotes).toEqual(['₹1.42 Cr', '₹1.35 Cr']);
  });

  it('[OLR-001] includes live Deal Mode offers, once per buyer', async () => {
    const bid = (
      amount: number,
      status: string,
      bidder: string,
      contact: string | null
    ) => ({
      owner_account_id: 'acc',
      property_id: 'p',
      amount,
      status,
      bidder_account_id: bidder,
      bidder_contact_id: contact,
    });
    const report = await load(
      [quote('a', 13_000_000), quote('b', 12_000_000)],
      [
        bid(14_000_000, 'pending', 'acc', 'a'),
        bid(15_000_000, 'accepted', 'other', 'x'),
        bid(16_000_000, 'withdrawn', 'other', 'y'),
      ]
    );
    expect(report.quotes).toEqual(['₹1.5 Cr', '₹1.4 Cr', '₹1.2 Cr']);
  });

  it('[OLR-002] never names a buyer to the owner', async () => {
    const { message } = await load([quote('a', 14_200_000)]);
    expect(message).toBe(
      [
        'Hello Sarigama,',
        'Here is the latest report on your property *PROP-2888 — Corner plot*:',
        '• Enquiries: 2\n• Shortlisted by: 3\n• Quotes received: 1\n   – ₹1.42 Cr',
        'Reply here if you would like to discuss any of this.',
        'Asha\nLake Realty',
      ].join('\n\n')
    );
    expect(message).not.toContain('Buyer a');
  });

  it('[OLR-002] leaves the quotes line out when there are none', async () => {
    expect((await load([])).message).not.toContain('Quotes');
  });

  it('[OLR-002] lists at most ten quotes and says how many more', () => {
    const message = buildOwnerListingReportMessage({
      ownerName: null,
      propertyCode: null,
      propertyTitle: null,
      enquiries: 0,
      shortlisted: 0,
      quotes: Array.from({ length: 12 }, () => '₹1 Cr'),
      agentName: null,
      agencyName: null,
    });
    expect(message.match(/– ₹1 Cr/g)).toHaveLength(10);
    expect(message).toContain('and 2 more');
  });

  it('[OLR-003] never rounds what a buyer quoted', () => {
    expect(quoteLabel(14_250_000)).toBe('₹1,42,50,000');
    expect(quoteLabel(14_200_000)).toBe('₹1.42 Cr');
    expect(quoteLabel(45_000, 'Rent')).toBe('₹45,000/month');
  });

  it('[OLR-001] counts active journeys and portal buyers with no contact', () => {
    const sql = readFileSync(
      'supabase/migrations/20261223020000_property_shortlist_count_active_and_portal.sql',
      'utf8'
    );
    expect(sql).toContain("j.status = 'active'");
    expect(sql).toContain('NOT j.hidden');
    expect(sql).toContain('COUNT(DISTINCT portal.buyer_user_id)');
    expect(sql).toContain('CASE WHEN is_account_member(p_account_id)');
  });

  it('[OLR-005] guards the quotes table and the shortlist count', () => {
    const sql = readFileSync(
      'supabase/migrations/20261223013000_owner_listing_report.sql',
      'utf8'
    );
    expect(sql).toContain('ENABLE ROW LEVEL SECURITY');
    expect(sql).toContain('WHERE is_account_member(p_account_id)');
    expect(sql).toContain("b.source <> 'shared'");
    expect(sql).toContain('IS DISTINCT FROM p.owner_contact_id');
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION[\s\S]*FROM PUBLIC, anon;/);
  });
});
