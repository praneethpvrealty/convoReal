import { describe, expect, it } from 'vitest';
import {
  AUTHORITY_SERVICES,
  getAuthorityService,
  localitySlug,
  advisoryServiceLinks,
  publishedLocalities,
  tenantHref,
} from './authority';
import type { Property } from '@/types';

describe('SEO authority content', () => {
  it('uses unique service slugs with factual FAQs', () => {
    expect(
      new Set(AUTHORITY_SERVICES.map((service) => service.slug)).size
    ).toBe(AUTHORITY_SERVICES.length);
    expect(AUTHORITY_SERVICES.every((service) => service.faq.length >= 2)).toBe(
      true
    );
    expect(getAuthorityService('land-due-diligence')?.name).toContain(
      'due-diligence'
    );
  });

  it('normalizes locality slugs', () => {
    expect(localitySlug('Bengaluru Urban')).toBe('bengaluru-urban');
    expect(localitySlug('  JP Nagar & South ')).toBe('jp-nagar-and-south');
  });

  it('creates locality pages only from published inventory passed to it', () => {
    const rows = [
      { id: '1', city: 'Bengaluru' },
      { id: '2', city: 'Bengaluru' },
      { id: '3', city: null },
    ] as Property[];
    const localities = publishedLocalities(rows);
    expect(localities.get('bengaluru')?.properties).toHaveLength(2);
    expect(localities.size).toBe(1);
  });

  it('[PRP-105] keeps the workspace on every advisory link', () => {
    expect(tenantHref('/services/property-sourcing', 'acct-1')).toBe(
      '/services/property-sourcing?ref=acct-1'
    );
    expect(tenantHref('/', 'acct-1')).toBe('/?ref=acct-1');
    expect(tenantHref('/?mode=view', 'acct-1')).toBe('/?mode=view&ref=acct-1');
    expect(tenantHref('/services/property-sourcing', null)).toBe(
      '/services/property-sourcing'
    );
  });

  it('[PRP-105] lists a workspace’s own services after the standard ones', () => {
    const links = advisoryServiceLinks([
      { slug: 'loan-services', title: 'Loan services' },
      { slug: null, title: 'No page yet' },
      { slug: 'property-sourcing', title: 'Sourcing for investors' },
    ]);
    expect(links.map((link) => link.slug)).toEqual([
      'property-sourcing',
      'land-due-diligence',
      'land-investment-advisory',
      'commercial-property-advisory',
      'loan-services',
    ]);
    expect(links[0].name).toBe('Sourcing for investors');
    expect(links[4].name).toBe('Loan services');
  });
});
