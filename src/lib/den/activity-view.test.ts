import { describe, expect, it } from 'vitest';

import {
  buildOwnerActivityReport,
  buyerActivitySummary,
  buyerCoverageNote,
  classifyDropReason,
  maskBuyerName,
  maskBuyerPhone,
  type BuyerActivityRow,
} from './activity-view';

function row(overrides: Partial<BuyerActivityRow> = {}): BuyerActivityRow {
  return {
    contact_name: 'Rakesh Kumar',
    contact_phone: '+91 98450 12345',
    shared_at: '2026-12-01T10:00:00Z',
    views: 0,
    view_seconds: 0,
    gallery_opens: 0,
    shortlisted: false,
    enquired: false,
    interested: false,
    journey_status: 'active',
    drop_reason: null,
    visits_done: 0,
    next_visit_at: null,
    first_seen_at: '2026-12-01T10:00:00Z',
    last_activity_at: '2026-12-02T10:00:00Z',
    total_buyers: 1,
    ...overrides,
  };
}

describe('owner buyer activity view', () => {
  it('[OBA-002] masks a buyer to an initial, a final letter and three digits', () => {
    expect(maskBuyerName('Rakesh Kumar')).toBe('R•••h');
    expect(maskBuyerName('  al ')).toBe('A•••');
    expect(maskBuyerName(null)).toBe('Buyer');
    expect(maskBuyerName('...')).toBe('Buyer');
    expect(maskBuyerPhone('+91 98450 12345')).toBe('••••••345');
    expect(maskBuyerPhone('12345')).toBe('••••••••');
    expect(maskBuyerPhone(null)).toBe('••••••••');
  });

  it('[OBA-002] never carries a full name, phone, drop text or contact id into the report', () => {
    const report = buildOwnerActivityReport(
      [
        row({
          journey_status: 'dropped',
          drop_reason: 'Owner backed out: tenant tenure issue with Rakesh',
        }),
      ],
      0
    );
    const json = JSON.stringify(report);
    expect(json).not.toContain('Rakesh');
    expect(json).not.toContain('98450');
    expect(json).not.toContain('12345');
    expect(json).not.toContain('tenant');
    expect(report.buyers[0].key).toBe('b1');
    expect(Object.keys(report.buyers[0])).not.toContain('contact_id');
  });

  it('[OBA-003] reports a drop reason only as a fixed category', () => {
    expect(classifyDropReason('Price too high for us')).toBe('price');
    expect(classifyDropReason('Location not suitable')).toBe('location');
    expect(classifyDropReason('Behind hospital')).toBe('location');
    expect(classifyDropReason('Looking at farmland instead')).toBe('other');
    expect(classifyDropReason('Legal issues')).toBe('legal');
    expect(
      classifyDropReason('Concern about future acquisition of the margin land')
    ).toBe('legal');
    expect(classifyDropReason('Chose another property')).toBe('chose_another');
    expect(
      classifyDropReason('Agent marked the lead cold on this listing')
    ).toBe('went_quiet');
    expect(classifyDropReason('Lead closed their enquiry from WhatsApp')).toBe(
      'went_quiet'
    );
    expect(classifyDropReason("Didn't like the property")).toBe('property_fit');
    expect(classifyDropReason('W & B disagreement')).toBe('other');
    expect(classifyDropReason(null)).toBe('other');
  });

  it('[OBA-004] places each buyer at the furthest milestone and totals them', () => {
    const report = buildOwnerActivityReport(
      [
        row({ total_buyers: 6 }),
        row({ views: 3, view_seconds: 240, total_buyers: 6 }),
        row({ enquired: true, total_buyers: 6 }),
        row({ next_visit_at: '2026-12-20T05:00:00Z', total_buyers: 6 }),
        row({ visits_done: 2, interested: true, total_buyers: 6 }),
        row({
          journey_status: 'dropped',
          drop_reason: 'Price is high',
          visits_done: 1,
          total_buyers: 6,
        }),
      ],
      4
    );
    expect(report.buyers.map((b) => b.milestone)).toEqual([
      'shared',
      'viewed',
      'interested',
      'visit_scheduled',
      'visited',
      'not_proceeding',
    ]);
    expect(report.totals).toEqual({
      buyers: 6,
      shared: 6,
      viewed: 1,
      view_minutes: 4,
      interested: 3,
      visits_done: 3,
      visits_upcoming: 1,
      not_proceeding: 1,
      anonymous_views: 4,
      covered_buyers: 6,
    });
    expect(buyerCoverageNote(report)).toBeNull();
    expect(report.feedback).toEqual([
      { reason: 'price', label: 'Price', count: 1 },
    ]);
    expect(report.truncated).toBe(false);
    expect(buyerActivitySummary(report)).toBe(
      '6 buyers reached · 3 interested · 3 visits done · 1 upcoming'
    );
  });

  it('[OBA-004] totals every buyer while listing only the 200 most recent', () => {
    const rows = Array.from({ length: 260 }, (_, i) =>
      row({
        total_buyers: 260,
        visits_done: i >= 200 ? 1 : 0,
        journey_status: i === 259 ? 'dropped' : 'active',
        drop_reason: i === 259 ? 'Price too high' : null,
      })
    );
    const report = buildOwnerActivityReport(rows, 0);
    expect(report.buyers).toHaveLength(200);
    expect(report.truncated).toBe(true);
    expect(report.totals.buyers).toBe(260);
    expect(report.totals.visits_done).toBe(60);
    expect(report.totals.interested).toBe(59);
    expect(report.totals.not_proceeding).toBe(1);
    expect(report.feedback).toEqual([
      { reason: 'price', label: 'Price', count: 1 },
    ]);
  });

  it('[OBA-004] flags a report whose buyers outnumber the rows returned', () => {
    const report = buildOwnerActivityReport([row({ total_buyers: 2500 })], 0);
    expect(report.totals.buyers).toBe(2500);
    expect(report.totals.covered_buyers).toBe(1);
    expect(report.truncated).toBe(true);
    expect(buyerCoverageNote(report)).toBe(
      'Figures cover the 1 most recent of 2,500 buyers.'
    );
    expect(buyerActivitySummary(buildOwnerActivityReport([], 0))).toBe(
      'No buyers have been reached for this listing yet.'
    );
  });
});
