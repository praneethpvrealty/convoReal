import { describe, expect, it } from 'vitest';

import type { Project } from '@/types';
import {
  buildProjectShareMessage,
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
