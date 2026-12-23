import { describe, expect, it } from 'vitest';

import {
  buildContactMergePatch,
  mergeSecondaryPhones,
  type MergeableContactProfile,
} from '@/lib/contacts/merge';

function contact(
  values: Partial<MergeableContactProfile> = {}
): MergeableContactProfile {
  return {
    phone: null,
    secondary_phones: [],
    email: null,
    company: null,
    lead_temp: null,
    source: null,
    classification: null,
    referrer: null,
    referrer_contact_id: null,
    assigned_agent_id: null,
    assigned_team_id: null,
    min_budget: null,
    max_budget: null,
    no_budget: null,
    min_roi: null,
    areas_of_interest: [],
    property_interests: [],
    requirements: null,
    ...values,
  };
}

describe('contact merge profile', () => {
  it('[CTM-001] retains every distinct phone while keeping the chosen primary', () => {
    expect(
      mergeSecondaryPhones(
        '+919994035636',
        ['9994035636', '+919876543210'],
        '+919443201111',
        ['9443201111', '+919700606010']
      )
    ).toEqual(['+919876543210', '+919443201111', '+919700606010']);
  });

  it('[CTM-001] fills blank identity fields and unions requirements', () => {
    const patch = buildContactMergePatch(
      contact({
        phone: '+919443201111',
        email: 'kpanand9999@gmail.com',
        company: 'Magic Bricks',
        max_budget: 120_000_000,
        areas_of_interest: ['Sector 6 HSR Layout'],
        requirements: 'Up to ₹12 Cr',
      }),
      contact({
        phone: '+919994035636',
        requirements:
          '4000 sqft residential plots in Koramangala 3rd block or HSR Layout.',
      }),
      '2026-09-19T12:00:00.000Z'
    );

    expect(patch).toMatchObject({
      email: 'kpanand9999@gmail.com',
      company: 'Magic Bricks',
      max_budget: 120_000_000,
      secondary_phones: ['+919443201111'],
      areas_of_interest: ['Sector 6 HSR Layout'],
      requirements:
        '4000 sqft residential plots in Koramangala 3rd block or HSR Layout.\nUp to ₹12 Cr',
    });
  });

  it('[CTM-021] keeps a do-not-contact block from either side of a merge', () => {
    const blocked = contact({
      do_not_contact: true,
      do_not_contact_at: '2026-11-20T10:00:00.000Z',
      do_not_contact_by: 'user-1',
      do_not_contact_reason: 'deals via his son',
    });

    expect(
      buildContactMergePatch(blocked, contact(), '2026-11-27T00:00:00.000Z')
    ).toMatchObject({
      do_not_contact: true,
      do_not_contact_at: '2026-11-20T10:00:00.000Z',
      do_not_contact_by: 'user-1',
      do_not_contact_reason: 'deals via his son',
    });
    expect(
      buildContactMergePatch(contact(), blocked, '2026-11-27T00:00:00.000Z')
    ).not.toHaveProperty('do_not_contact');
  });

  const stopped = contact({
    is_dead: true,
    dead_at: '2026-12-20T10:00:00.000Z',
    dead_reason: 'stop_alerts',
  });

  it.each([
    ['a live contact', contact({ is_dead: false })],
    [
      'one with a closed search',
      contact({ is_dead: true, dead_reason: 'closed_enquiry' }),
    ],
  ])('[CNV-018] carries a STOP to all messages onto %s', (_name, target) => {
    expect(
      buildContactMergePatch(stopped, target, '2026-12-23T00:00:00.000Z')
    ).toMatchObject({
      is_dead: true,
      dead_at: '2026-12-20T10:00:00.000Z',
      dead_reason: 'stop_alerts',
      requirement_active: false,
      buyer_alerts_consent: 'declined',
    });
  });

  it.each(['closed_enquiry', 'manual', 'bulk_cleanup'])(
    '[CNV-018] does not carry a %s onto the surviving contact',
    (reason) => {
      expect(
        buildContactMergePatch(
          contact({ is_dead: true, dead_reason: reason }),
          contact(),
          '2026-12-23T00:00:00.000Z'
        )
      ).not.toHaveProperty('is_dead');
    }
  );

  it.each(['pending', 'granted'])(
    '[CNV-018] carries a declined alerts choice over a %s one, without closing the contact',
    (consent) => {
      const patch = buildContactMergePatch(
        contact({ buyer_alerts_consent: 'declined' }),
        contact({ buyer_alerts_consent: consent }),
        '2026-12-23T00:00:00.000Z'
      );
      expect(patch.buyer_alerts_consent).toBe('declined');
      expect(patch).not.toHaveProperty('is_dead');
    }
  );

  it('[CNV-018] never turns alerts on for a contact who declined them', () => {
    expect(
      buildContactMergePatch(
        contact({ buyer_alerts_consent: 'granted' }),
        contact({ buyer_alerts_consent: 'declined' }),
        '2026-12-23T00:00:00.000Z'
      )
    ).not.toHaveProperty('buyer_alerts_consent');
  });

  it('[CNV-018] never lifts the surviving contact’s own STOP', () => {
    expect(
      buildContactMergePatch(contact(), stopped, '2026-12-23T00:00:00.000Z')
    ).not.toHaveProperty('is_dead');
  });
});
