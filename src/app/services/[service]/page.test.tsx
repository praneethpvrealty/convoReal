import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

const state = vi.hoisted(() => ({
  context: null as Record<string, unknown> | null,
}));

vi.mock('@/lib/showcase/deal-floor-fonts', () => ({
  dealFloorFontClassName: 'deal-floor-font',
}));
vi.mock('@/lib/seo/authority-context', () => ({
  loadAuthorityContext: async () => state.context,
}));
vi.mock('@/lib/showcase/site-url', () => ({
  resolveRequestOrigin: async () => 'https://www.convoreal.com',
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));

import ServicePage from './page';

const render = async (service: string) =>
  renderToStaticMarkup(
    await ServicePage({
      params: Promise.resolve({ service }),
      searchParams: Promise.resolve({ ref: 'acct-1' }),
    })
  );

beforeEach(() => {
  state.context = {
    accountId: 'acct-1',
    accountName: 'Acme Realty',
    engineWhatsAppPhone: null,
    takesSellerListings: false,
    settings: {
      contact_phone: '+91 90000 00000',
      showcase_style: 'deal-floor',
    },
    properties: [],
    services: [],
  };
});

describe('[PRP-105] service page', () => {
  it('opens inside the workspace’s own showcase frame', async () => {
    const html = await render('land-due-diligence');
    expect(html).toContain('data-showcase-design="deal-floor"');
    expect(html).toContain('Acme Realty');
    expect(html).toContain('Land due-diligence coordination');
    expect(html).toMatch(/href="\/dashboard"[^>]*>Portal Login/);
    expect(html).toContain('Powered by ConvoReal');
    expect(html).not.toMatch(/bg-white|bg-slate-50|text-blue-/);
  });

  it('keeps every link on the same workspace', async () => {
    const html = await render('land-due-diligence');
    const internal = Array.from(html.matchAll(/href="(\/[^"]*)"/g))
      .map((match) => match[1])
      .filter((href) => href !== '/dashboard' && href !== '/login');
    expect(internal).toContain('/?ref=acct-1');
    expect(internal).toContain('/services/property-sourcing?ref=acct-1');
    expect(internal.every((href) => href.endsWith('ref=acct-1'))).toBe(true);
  });

  it('lists the other services and leaves the open one out', async () => {
    const html = await render('land-due-diligence');
    const nav = html.slice(html.indexOf('Other services'));
    expect(nav).toContain('Property sourcing');
    expect(nav).toContain('Commercial property advisory');
    expect(nav).not.toContain('/services/land-due-diligence');
  });

  it('shows a workspace’s own service as text, with its WhatsApp contact', async () => {
    state.context = {
      ...state.context,
      services: [
        {
          id: 's1',
          slug: 'farm-management',
          title: 'Farm management',
          description: 'Upkeep for managed farmland.',
          content: 'Line one\nLine two <script>alert(1)</script>',
          meta_title: null,
          meta_description: null,
        },
      ],
    };
    const html = await render('farm-management');
    expect(html).toContain('Farm management');
    expect(html).toContain('Line one\nLine two &lt;script&gt;');
    expect(html).not.toContain('<script>alert(1)');
    expect(html).toContain('whitespace-pre-line');
    expect(html).toContain('https://wa.me/919000000000');
    const nav = html.slice(html.indexOf('Other services'));
    expect(nav).toContain('/services/property-sourcing?ref=acct-1');
    expect(nav).not.toContain('/services/farm-management');
  });

  it('builds the WhatsApp link from digits only', async () => {
    state.context = {
      ...state.context,
      engineWhatsAppPhone: '+91 83173 02613',
      takesSellerListings: false,
      services: [
        {
          id: 's1',
          slug: 'loan-services',
          title: 'Loan services',
          description: 'Arranged through banks.',
          content: null,
        },
      ],
    };
    const html = await render('loan-services');
    expect(html).toContain('href="https://wa.me/918317302613?text=');
    const listed = await render('land-due-diligence');
    expect(listed.slice(listed.indexOf('Other services'))).toContain(
      '/services/loan-services?ref=acct-1'
    );
  });

  it('answers not found for a service the workspace does not have', async () => {
    await expect(render('no-such-service')).rejects.toThrow('NEXT_NOT_FOUND');
  });
});
