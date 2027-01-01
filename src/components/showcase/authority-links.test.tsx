import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { AgencyService, Property } from '@/types';
import { AuthorityLinks } from './authority-links';

const properties = [
  { id: '1', city: 'Devanahalli' },
  { id: '2', city: 'Hoskote' },
] as Property[];

const services = [
  { id: 's1', slug: 'loan-services', title: 'Loan services' },
] as AgencyService[];

describe('[PRP-105] advisory block', () => {
  const html = renderToStaticMarkup(
    <AuthorityLinks
      businessName="Acme Realty"
      properties={properties}
      services={services}
      accountId="acct-1"
    />
  );

  it('carries the workspace on every service and location link', () => {
    const hrefs = Array.from(html.matchAll(/href="([^"]+)"/g)).map(
      (match) => match[1]
    );
    expect(hrefs).toContain('/services/property-sourcing?ref=acct-1');
    expect(hrefs).toContain('/property-consultants/devanahalli?ref=acct-1');
    expect(hrefs.every((href) => href.endsWith('?ref=acct-1'))).toBe(true);
  });

  it('lists the workspace’s own service with the standard ones', () => {
    expect(html).toContain('/services/loan-services?ref=acct-1');
    expect(html.indexOf('Loan services')).toBeGreaterThan(
      html.indexOf('Commercial property advisory')
    );
  });

  it('is drawn on the showcase surface, not on a white panel', () => {
    expect(html).toContain('data-showcase-advisory');
    expect(html).not.toMatch(/bg-white|text-blue-|text-slate-9/);
  });
});
