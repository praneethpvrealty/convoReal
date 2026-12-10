import { describe, expect, it } from 'vitest';

import type { Project } from '@/types';
import {
  buildProjectShareMessage,
  projectPickerRows,
  projectPickerWhere,
  projectShareContactResult,
  projectSharePreviewCaption,
  projectShareOfferedToContact,
  projectShareEngagement,
  projectShareSummary,
  projectShareTemplateLine,
  projectShareTotals,
  projectTemplateButtonSuffix,
  withProjectVisitor,
  type ProjectShareStatusRow,
  projectPageUrl,
  shareableProjectUnits,
} from './project-share';

const PROJECT = {
  id: 'proj-1',
  account_id: 'acc-1',
  name: 'Lakeshore Greens',
  slug: 'lakeshore-greens-2',
  sublocality: 'Hoodi',
  city: 'Bengaluru',
  builder: 'Lakeshore Homes',
  total_units: 480,
  towers: 6,
  total_land_acres: 9.5,
  rera_registrations: [
    { number: 'PRM/KA/1', covers: 'Phase 1' },
    { number: 'PRM/KA/2', covers: '' },
  ],
  highlights: ['80% open space', 'Next to the metro'],
  is_published: true,
} as Project;

const UNITS = [
  {
    title: '3 BHK Flat in Lakeshore Greens',
    price: 21500000,
    area_sqft: 1641,
    bedrooms: 3,
    status: 'Available',
    tower: 'B',
    unit_no: '402',
    is_published: true,
  },
  {
    title: '2 BHK Flat in Lakeshore Greens',
    price: 14000000,
    area_sqft: 1100,
    bedrooms: 2,
    status: 'Available',
    tower: null,
    unit_no: null,
    is_published: true,
  },
  {
    title: 'Sold flat',
    price: 9000000,
    status: 'Sold',
    is_published: true,
  },
  {
    title: 'Private flat',
    price: 8000000,
    status: 'Available',
    is_published: false,
  },
];

describe('[PRP-080] sharing a project with its listings', () => {
  it('keeps a confidential listing out of the listings, the pricing and the count', () => {
    const units = [
      ...UNITS,
      {
        title: 'Penthouse 4201',
        price: 990000000,
        area_sqft: 9000,
        bedrooms: 5,
        status: 'Available',
        tower: 'Z',
        unit_no: '4201',
        is_published: true,
        showcase_visibility: 'teaser',
      },
    ];
    expect(shareableProjectUnits(units)).toHaveLength(2);
    const message = buildProjectShareMessage({
      project: PROJECT,
      units,
      showcaseBaseUrl: 'https://www.example.com/?ref=acc-1',
    });
    expect(message).toBe(
      buildProjectShareMessage({
        project: PROJECT,
        units: UNITS,
        showcaseBaseUrl: 'https://www.example.com/?ref=acc-1',
      }).replace(
        '\n\nPhotos and full details:',
        '\n\n1 more listing is available on request.\n\nPhotos and full details:'
      )
    );
    expect(message).not.toContain('4201');
    expect(message).not.toContain('9,000');
    expect(message).not.toContain('99');
  });

  it('shares only listings that are published and available', () => {
    expect(shareableProjectUnits(UNITS).map((u) => u.title)).toEqual([
      '3 BHK Flat in Lakeshore Greens',
      '2 BHK Flat in Lakeshore Greens',
    ]);
  });

  it('writes the project, its RERA numbers, highlights, listings and page link', () => {
    const message = buildProjectShareMessage({
      project: PROJECT,
      units: UNITS,
      showcaseBaseUrl: 'https://www.example.com/?ref=acc-1',
    });
    expect(message).toContain('*Lakeshore Greens*\nHoodi, Bengaluru');
    expect(message).toContain(
      'By Lakeshore Homes · 480 units · 6 towers · 9.5 acres'
    );
    expect(message).toContain('From ₹1.40 Cr');
    expect(message).toContain('RERA numbers:\n• Phase 1: PRM/KA/1\n• PRM/KA/2');
    expect(message).toContain('Highlights:\n• 80% open space');
    expect(message).toContain('Available listings (2):\n1. B 402 — ');
    expect(message).toContain('1,641 sq ft');
    expect(message).toContain('2. 2 BHK Flat in Lakeshore Greens — ');
    expect(message).not.toContain('Sold flat');
    expect(message).not.toContain('Private flat');
    expect(message).not.toContain('Available ·');
    expect(
      message.endsWith(
        'Photos and full details:\nhttps://www.example.com/projects/lakeshore-greens?ref=acc-1'
      )
    ).toBe(true);
  });

  it('leaves out the listings and the link when nothing is public', () => {
    const message = buildProjectShareMessage({
      project: PROJECT,
      units: UNITS.slice(2),
      showcaseBaseUrl: 'https://www.example.com/',
    });
    expect(message).toContain('*Lakeshore Greens*');
    expect(message).not.toContain('Available listings');
    expect(message).not.toContain('https://');
    expect(message).not.toContain('Sold out');
  });

  it('caps a long list and says how many more there are', () => {
    const many = Array.from({ length: 15 }, (_, i) => ({
      ...UNITS[0],
      unit_no: String(100 + i),
    }));
    const message = buildProjectShareMessage({ project: PROJECT, units: many });
    expect(message).toContain('Available listings (15):');
    expect(message).toContain('12. B 111');
    expect(message).not.toContain('13. B 112');
    expect(message).toContain('+ 3 more');
  });

  it('links the page by the project name, which is what the page matches on', () => {
    expect(projectPageUrl('https://brand.example.com/', 'Prestige City!')).toBe(
      'https://brand.example.com/projects/prestige-city'
    );
    expect(projectPageUrl('https://brand.example.com/', '  ')).toBe('');
  });
});

describe('[PRP-083] sharing a project with saved contacts', () => {
  const row = (
    over: Partial<ProjectShareStatusRow>
  ): ProjectShareStatusRow => ({
    contact_id: 'c1',
    name: 'Asha Rao',
    phone: '919900000001',
    channel: 'business',
    share_count: 1,
    first_shared_at: '2026-12-09T09:00:00Z',
    last_shared_at: '2026-12-09T09:00:00Z',
    opens: 0,
    listing_views: 0,
    last_opened_at: null,
    ...over,
  });

  it('greets the contact and gives them their own tracked link', () => {
    const message = buildProjectShareMessage({
      project: PROJECT,
      units: UNITS,
      showcaseBaseUrl: 'https://www.example.com/?ref=acc-1',
      recipient: { id: 'contact-9', name: 'Asha Rao' },
    });
    expect(message.startsWith('Hi Asha,\n\n*Lakeshore Greens*')).toBe(true);
    expect(message).toContain(
      'https://www.example.com/projects/lakeshore-greens?ref=acc-1&v=contact-9'
    );
    expect(
      buildProjectShareMessage({
        project: PROJECT,
        units: UNITS,
        showcaseBaseUrl: 'https://www.example.com/?ref=acc-1',
      })
    ).not.toContain('v=');
  });

  it('builds the template button suffix with the account and the contact', () => {
    expect(
      projectTemplateButtonSuffix(
        withProjectVisitor(
          'https://acme.example.com/projects/lakeshore-greens',
          'contact-9'
        ),
        'acc-1'
      )
    ).toBe('projects/lakeshore-greens?v=contact-9&ref=acc-1');
    expect(
      projectTemplateButtonSuffix(
        'https://www.example.com/projects/lakeshore-greens?ref=acc-1&v=contact-9',
        'acc-1'
      )
    ).toBe('projects/lakeshore-greens?ref=acc-1&v=contact-9');
  });

  it('describes the project in one line for the template, from public listings only', () => {
    const line = projectShareTemplateLine({ project: PROJECT, units: UNITS });
    expect(
      line.startsWith(
        'Lakeshore Greens, Hoodi, Bengaluru — 2 available listings'
      )
    ).toBe(true);
    expect(line).not.toContain('\n');
  });

  it('counts who opened and words each contact engagement', () => {
    const rows = [
      row({}),
      row({ contact_id: 'c2', opens: 2, listing_views: 3 }),
      row({ contact_id: 'c3', opens: 0, listing_views: 1 }),
    ];
    expect(projectShareTotals(rows)).toEqual({
      shared: 3,
      opened: 2,
      listingViews: 4,
    });
    expect(projectShareEngagement(rows[0])).toBe('Not opened yet');
    expect(projectShareEngagement(rows[1])).toBe(
      'Opened 2 times · 3 listing views'
    );
    expect(projectShareEngagement(rows[2])).toBe('Opened · 1 listing view');
  });

  it('summarises a send to several contacts', () => {
    expect(
      projectShareSummary([
        { contactId: 'a', sent: true },
        { contactId: 'b', sent: true },
      ])
    ).toBe('Sent to 2 contacts.');
    expect(
      projectShareSummary([
        { contactId: 'a', sent: true },
        { contactId: 'b', sent: false, error: 'No phone number.' },
      ])
    ).toBe('Sent to 1 of 2. 1 not sent: No phone number.');
    expect(
      projectShareSummary([
        { contactId: 'a', sent: true, recorded: true },
        { contactId: 'b', sent: true, recorded: false },
      ])
    ).toBe(
      'Sent to 2 contacts. 1 sent but not recorded here, so that contact will not show under Shared with.'
    );
  });
});

describe('[JRN-009] sharedProjectListingIds', () => {
  it('returns the ids of the listings the message names and no others', async () => {
    const { sharedProjectListingIds } = await import('./project-share');
    const unit = (id: string, extra: Record<string, unknown> = {}) => ({
      id,
      status: 'Available',
      is_published: true,
      ...extra,
    });
    const many = Array.from({ length: 14 }, (_, i) => unit(`p-${i}`));
    expect(sharedProjectListingIds(many)).toHaveLength(12);
    expect(
      sharedProjectListingIds([
        unit('open'),
        unit('sold', { status: 'Sold' }),
        unit('draft', { is_published: false }),
        unit('teaser', { showcase_visibility: 'teaser' }),
      ])
    ).toEqual(['open']);
  });
});

describe('[PRP-083] projectShareResultTitle', () => {
  it('names the result by how many sends went out', async () => {
    const { projectShareResultTitle } = await import('./project-share');
    expect(projectShareResultTitle([{ sent: true }, { sent: true }])).toBe(
      'Project shared'
    );
    expect(projectShareResultTitle([{ sent: true }, { sent: false }])).toBe(
      'Not all sent'
    );
    expect(projectShareResultTitle([{ sent: false }])).toBe('Could not share');
  });
});

describe('[PRP-083] projectShareWasRecorded', () => {
  it('is false when the confirm call failed or the ledger write did not land', async () => {
    const { projectShareWasRecorded } = await import('./project-share');
    expect(projectShareWasRecorded({ sent: true, recorded: true })).toBe(true);
    expect(projectShareWasRecorded({ sent: true })).toBe(true);
    expect(projectShareWasRecorded({ sent: true, recorded: false })).toBe(
      false
    );
    expect(projectShareWasRecorded({ sent: false })).toBe(false);
  });
});

describe('[PRP-085] sharing a project from a contact record', () => {
  it('is offered only with a contact and only for clients', () => {
    expect(
      projectShareOfferedToContact({ hasContact: true, audience: 'client' })
    ).toBe(true);
    expect(
      projectShareOfferedToContact({ hasContact: true, audience: 'agent' })
    ).toBe(false);
    expect(
      projectShareOfferedToContact({ hasContact: false, audience: 'client' })
    ).toBe(false);
  });

  it('lists projects by name and searches name, locality and city', () => {
    const projects = [
      {
        id: '2',
        name: 'Zenith Park',
        sublocality: 'Hebbal',
        city: 'Bengaluru',
      },
      { id: '1', name: 'Lakeshore Greens', sublocality: null, city: 'Mysuru' },
    ];
    expect(projectPickerRows(projects, '').map((p) => p.id)).toEqual([
      '1',
      '2',
    ]);
    expect(projectPickerRows(projects, ' hebbal ').map((p) => p.id)).toEqual([
      '2',
    ]);
    expect(projectPickerRows(projects, 'mysuru').map((p) => p.id)).toEqual([
      '1',
    ]);
    expect(projectPickerWhere(projects[0])).toBe('Hebbal, Bengaluru');
    expect(projectPickerWhere(projects[1])).toBe('Mysuru');
  });

  it('captions the preview by first name, or as this contact when unnamed', () => {
    expect(projectSharePreviewCaption('Asha Rao')).toMatch(
      /^Asha gets this with a greeting/
    );
    expect(projectSharePreviewCaption(null)).toMatch(
      /^This contact gets this with a greeting/
    );
    expect(projectSharePreviewCaption('  ')).toMatch(/^This contact gets/);
  });

  it('words the result of a business send to one contact', () => {
    expect(
      projectShareContactResult({ sent: false, error: 'No phone.' })
    ).toEqual({ tone: 'error', message: 'No phone.' });
    expect(projectShareContactResult({ sent: true, recorded: false })).toEqual({
      tone: 'warning',
      message:
        'Sent from the business number, but not recorded here, so this contact will not show under Shared with.',
    });
    expect(
      projectShareContactResult({
        sent: true,
        recorded: true,
        delivery: 'template',
      })
    ).toEqual({
      tone: 'success',
      message:
        'Project sent from the business number on the approved template.',
    });
    expect(
      projectShareContactResult({
        sent: true,
        recorded: true,
        delivery: 'free_text',
      }).message
    ).toBe('Project sent from the business number.');
  });
});
