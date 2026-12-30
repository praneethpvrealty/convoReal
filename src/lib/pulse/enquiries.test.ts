import { describe, expect, it } from 'vitest';
import {
  PULSE_ENQUIRY_FILTERS,
  PULSE_ENQUIRY_KINDS,
  PULSE_ENQUIRY_KIND_LABELS,
  PULSE_ENQUIRY_PAGE_SIZE,
  describePulseEnquiry,
  filterPulseEnquiries,
  nextPulseEnquiryCursor,
  pulseEnquiryArchiveBefore,
  pulseEnquiryArchiveOldPrompt,
  pulseEnquiryArchivedText,
  pulseEnquiryEmptyText,
  pulseEnquiryIsHot,
  pulseEnquiryVisitor,
  tallyPulseEnquiryCounts,
  type PulseEnquiryRow,
} from './enquiries';

function row(overrides: Partial<PulseEnquiryRow>): PulseEnquiryRow {
  return {
    kind: 'enquiry',
    id: 'r1',
    occurred_at: '2026-11-09T07:28:00Z',
    contact_id: null,
    contact_name: null,
    contact_phone: null,
    property_id: 'p1',
    property_title: '45x60 Plot in JP Nagar',
    property_code: 'PROP-2489',
    detail: {},
    ...overrides,
  };
}

describe('[PLS-009] Pulse enquiries feed', () => {
  it('names the contact when known, else the requester, else the guest session', () => {
    expect(
      pulseEnquiryVisitor(
        row({ contact_id: 'c1', contact_name: 'Asha Rao', contact_phone: '98' })
      )
    ).toEqual({ label: 'Asha Rao', identified: true });
    expect(
      pulseEnquiryVisitor(
        row({
          kind: 'location_request',
          detail: { requester_name: 'Ravi', requester_phone: '99000' },
        })
      )
    ).toEqual({ label: 'Ravi', identified: false });
    expect(
      pulseEnquiryVisitor(
        row({ kind: 'rating', detail: { session_key: 'ab12cd34' } })
      )
    ).toEqual({ label: 'Anonymous Guest · ab12cd34', identified: false });
  });

  it('withholds a co-broker\u2019s client behind a protected label', () => {
    expect(
      pulseEnquiryVisitor(
        row({
          kind: 'location_request',
          detail: { status: 'approved', identity_protected: true },
        })
      )
    ).toEqual({
      label: 'Co-broker\u2019s client (identity protected)',
      identified: false,
    });
  });

  it('describes every kind of request in the agent’s words', () => {
    expect(
      describePulseEnquiry(row({ detail: { source: 'Website Shortlist' } }))
    ).toBe('Enquired about 45x60 Plot in JP Nagar via Website Shortlist.');
    expect(
      describePulseEnquiry(
        row({ kind: 'location_request', detail: { status: 'approved' } })
      )
    ).toMatch(/exact location .* approved/);
    expect(
      describePulseEnquiry(
        row({ kind: 'document_request', detail: { status: 'pending' } })
      )
    ).toMatch(/documents .* awaiting approval/);
    expect(
      describePulseEnquiry(
        row({
          kind: 'rating',
          detail: { rating: 2, miss_reasons: ['budget', 'size'] },
        })
      )
    ).toBe(
      'Rated 45x60 Plot in JP Nagar 2/10 — missed on budget, size or layout.'
    );
    expect(describePulseEnquiry(row({ kind: 'shortlist' }))).toBe(
      'Shortlisted 45x60 Plot in JP Nagar.'
    );
    expect(
      describePulseEnquiry(
        row({ kind: 'whatsapp_tap', detail: { shortlist: true } })
      )
    ).toMatch(/Sent their shortlist/);
    expect(
      describePulseEnquiry(
        row({ kind: 'check_in', detail: { response: 'visit' } })
      )
    ).toContain('replied "Book a visit"');
    expect(
      describePulseEnquiry(
        row({ kind: 'check_in', detail: { response: 'not_for_me' } })
      )
    ).toContain('replied "Not for me"');
    expect(
      describePulseEnquiry(row({ kind: 'check_in', detail: {} }))
    ).toContain('no reply yet');
  });

  it('flags what deserves a follow-up today, and lets the flag lapse', () => {
    const now = new Date('2026-11-09T09:00:00Z');
    const stale = new Date('2026-11-12T09:00:00Z');
    expect(pulseEnquiryIsHot(row({ kind: 'enquiry' }), now)).toBe(true);
    expect(pulseEnquiryIsHot(row({ kind: 'enquiry' }), stale)).toBe(false);
    expect(
      pulseEnquiryIsHot(row({ kind: 'rating', detail: { rating: 9 } }), now)
    ).toBe(true);
    expect(
      pulseEnquiryIsHot(row({ kind: 'rating', detail: { rating: 9 } }), stale)
    ).toBe(false);
    expect(
      pulseEnquiryIsHot(row({ kind: 'rating', detail: { rating: 2 } }), now)
    ).toBe(false);
    expect(
      pulseEnquiryIsHot(
        row({ kind: 'location_request', detail: { status: 'approved' } }),
        now
      )
    ).toBe(false);
    expect(
      pulseEnquiryIsHot(
        row({ kind: 'location_request', detail: { status: 'pending' } }),
        stale
      )
    ).toBe(true);
    expect(pulseEnquiryIsHot(row({ kind: 'check_in', detail: {} }), now)).toBe(
      false
    );
    expect(
      pulseEnquiryIsHot(
        row({ kind: 'check_in', detail: { response: 'callback' } }),
        now
      )
    ).toBe(true);
    expect(
      pulseEnquiryIsHot(
        row({ kind: 'check_in', detail: { response: 'not_for_me' } }),
        now
      )
    ).toBe(false);
    expect(
      pulseEnquiryIsHot(
        row({
          kind: 'check_in',
          occurred_at: '2026-11-02T09:00:00Z',
          detail: { response: 'visit', responded_at: '2026-11-09T07:00:00Z' },
        }),
        now
      )
    ).toBe(true);
    expect(pulseEnquiryIsHot(row({ kind: 'shortlist' }), now)).toBe(true);
  });

  it('filters by kind and pages by the last row’s time until a short page arrives', () => {
    const rows = [
      row({ kind: 'rating' }),
      row({ id: 'r2', kind: 'shortlist' }),
    ];
    expect(filterPulseEnquiries(rows, 'shortlist')).toHaveLength(1);
    expect(filterPulseEnquiries(rows, 'all')).toHaveLength(2);
    expect(nextPulseEnquiryCursor(rows)).toBeNull();
    const full = Array.from({ length: PULSE_ENQUIRY_PAGE_SIZE }, (_, i) => ({
      id: `row-${i}`,
      occurred_at: '2026-11-09T07:28:00Z',
    }));
    expect(nextPulseEnquiryCursor(full)).toEqual({
      before: '2026-11-09T07:28:00Z',
      beforeId: `row-${PULSE_ENQUIRY_PAGE_SIZE - 1}`,
    });
  });

  it('tallies the counts for every kind, zero when a kind is missing', () => {
    const counts = tallyPulseEnquiryCounts([
      { kind: 'enquiry', total: '4' },
      { kind: 'rating', total: 2 },
      { kind: 'unknown', total: 9 },
    ]);
    expect(counts.enquiry).toBe(4);
    expect(counts.rating).toBe(2);
    expect(counts.shortlist).toBe(0);
    expect(Object.keys(counts)).toHaveLength(8);
  });
});

describe('[PLS-013] gate leads are their own kind in the Pulse enquiries feed', () => {
  const lead = (source: string, hoursAgo = 1): PulseEnquiryRow => ({
    kind: 'gate_lead',
    id: 'g1',
    occurred_at: new Date(Date.now() - hoursAgo * 3_600_000).toISOString(),
    contact_id: 'c1',
    contact_name: 'Asha Rao',
    contact_phone: '9845012345',
    property_id: 'p1',
    property_title: '45x60 Plot in JP Nagar',
    property_code: 'PROP-2489',
    detail: { source },
  });

  it('has its own tile and filter, listed first', () => {
    expect(PULSE_ENQUIRY_KINDS[0]).toBe('gate_lead');
    expect(PULSE_ENQUIRY_FILTERS[1]).toEqual({
      key: 'gate_lead',
      label: 'Gate leads',
    });
    expect(PULSE_ENQUIRY_KIND_LABELS.gate_lead).toBe('Gate leads');
    expect(
      filterPulseEnquiries(
        [lead('Showcase gate'), { ...lead('Website'), kind: 'enquiry' }],
        'gate_lead'
      )
    ).toHaveLength(1);
    expect(
      tallyPulseEnquiryCounts([{ kind: 'gate_lead', total: '3' }]).gate_lead
    ).toBe(3);
  });

  it('says whether the lead came from the viewing popup or the Share dialog, and that it was an organic visit', () => {
    expect(describePulseEnquiry(lead('Showcase gate'))).toBe(
      'Gave their details to keep viewing, opening 45x60 Plot in JP Nagar — found the showcase through search or a direct visit.'
    );
    expect(describePulseEnquiry(lead('Showcase share'))).toBe(
      'Gave their details to share 45x60 Plot in JP Nagar — found the showcase through search or a direct visit.'
    );
  });

  it('flags a fresh gate lead for follow-up and lets the flag lapse', () => {
    expect(pulseEnquiryIsHot(lead('Showcase gate', 1))).toBe(true);
    expect(pulseEnquiryIsHot(lead('Showcase gate', 72))).toBe(false);
  });
});

describe('[PLS-023] archiving old enquiries', () => {
  it('counts back the archive window from now', () => {
    expect(pulseEnquiryArchiveBefore(new Date('2026-12-31T00:00:00Z'))).toBe(
      '2026-12-01T00:00:00.000Z'
    );
  });

  it('names what the bulk action will clear and that it can be undone', () => {
    expect(pulseEnquiryArchiveOldPrompt('all')).toContain(
      'every enquiry and request'
    );
    const prompt = pulseEnquiryArchiveOldPrompt('gate_lead');
    expect(prompt).toContain('everything under Gate leads');
    expect(prompt).toContain('awaiting approval stay');
    expect(prompt).toContain('restore each one from Archived');
  });

  it('points an emptied Active list at Archived instead of claiming nothing ever came in', () => {
    for (const filter of ['all', 'gate_lead'] as const)
      expect(pulseEnquiryEmptyText(filter, false)).toContain('under Archived');
    expect(pulseEnquiryEmptyText('all', true)).toBe('Nothing archived here');
  });

  it('reports how many were archived', () => {
    expect(pulseEnquiryArchivedText(0)).toBe('Nothing old enough to archive.');
    expect(pulseEnquiryArchivedText(1)).toBe('1 enquiry archived.');
    expect(pulseEnquiryArchivedText(4)).toBe('4 enquiries archived.');
  });
});
