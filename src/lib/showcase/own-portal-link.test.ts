import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { OWN_PORTAL_LINK_LABEL, ownPortalSignupUrl } from './own-portal-link';

describe('[PRP-088] own-portal sign-up link', () => {
  it('points at sign-up on the main site, not the portal host', () => {
    const url = new URL(ownPortalSignupUrl());
    expect(url.origin).toBe('https://www.convoreal.com');
    expect(url.pathname).toBe('/signup');
  });

  it('tags the visit so analytics can attribute it to a portal footer', () => {
    const params = new URL(ownPortalSignupUrl()).searchParams;
    expect(params.get('utm_source')).toBe('showcase');
    expect(params.get('utm_medium')).toBe('portal_footer');
    expect(params.get('utm_campaign')).toBe('own_portal');
  });

  it('carries no parameter that identifies the portal owner or the visitor', () => {
    expect([...new URL(ownPortalSignupUrl()).searchParams.keys()]).toEqual([
      'utm_source',
      'utm_medium',
      'utm_campaign',
    ]);
  });

  it('is rendered in the portal footer', () => {
    const view = readFileSync(
      join(process.cwd(), 'src/components/showcase/showcase-view.tsx'),
      'utf8'
    );
    const footer = view.slice(
      view.indexOf('<footer'),
      view.indexOf('</footer>')
    );
    expect(footer).toContain('href={ownPortalSignupUrl()}');
    expect(footer).toContain('{OWN_PORTAL_LINK_LABEL}');
    expect(footer).toContain('rel="noopener"');
    expect(OWN_PORTAL_LINK_LABEL).toBe('Get your own portal like this');
  });
});
