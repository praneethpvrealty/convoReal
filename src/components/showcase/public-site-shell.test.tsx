import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('@/lib/showcase/deal-floor-fonts', () => ({
  dealFloorFontClassName: 'deal-floor-font',
}));

import { PublicSiteShell } from './public-site-shell';

function shell(showcaseStyle: 'deal-floor' | 'gallery') {
  return renderToStaticMarkup(
    <PublicSiteShell
      siteName="Acme Realty"
      phone="+91 90000 00000"
      showcaseStyle={showcaseStyle}
      homeHref="/?ref=acct-1"
    >
      <main>Body</main>
    </PublicSiteShell>
  );
}

describe('[PRP-105] advisory page frame', () => {
  it('shows the business, a way back to its listings and the portal sign-in', () => {
    const html = shell('deal-floor');
    expect(html).toContain('Acme Realty');
    expect(html).toMatch(/href="\/\?ref=acct-1"[^>]*>Browse properties/);
    expect(html).toMatch(/href="\/dashboard"[^>]*>Portal Login/);
  });

  it('wears the design the workspace chose for its showcase', () => {
    const dealFloor = shell('deal-floor');
    expect(dealFloor).toContain('data-showcase-design="deal-floor"');
    expect(dealFloor).toContain('deal-floor-font');
    const gallery = shell('gallery');
    expect(gallery).toContain('data-showcase-style="gallery"');
    expect(gallery).not.toContain('data-showcase-design');
    expect(gallery).not.toContain('deal-floor-font');
  });

  it('[PRP-088] ends with the showcase footer and its own-portal link', () => {
    const html = shell('gallery');
    expect(html).toContain('Powered by ConvoReal');
    expect(html).toContain('Get your own portal like this');
    expect(html).toContain('utm_medium=portal_footer');
    expect(html).toContain('Inquire: +91 90000 00000');
  });
});
