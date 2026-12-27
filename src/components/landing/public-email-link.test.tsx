import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import PrivacyPage from '@/app/privacy/page';
import RefundPolicyPage from '@/app/refund-policy/page';
import TermsPage from '@/app/terms/page';
import { BRANDING } from '@/config/branding';
import { ECOMMERCE_CONFIG, REAL_ESTATE_CONFIG } from '@/config/marketing';
import { REFUND_POLICY } from '@/config/refund-policy';
import { MarketingLanding } from './marketing-landing';
import { PublicEmailLink } from './public-email-link';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/;

function addressesCloudflareRewrites(html: string): string[] {
  const scanned = html.replace(
    /<!--email_off-->[\s\S]*?<!--\/email_off-->/g,
    ''
  );
  const text = scanned.replace(/<[^>]*>/g, '\n');
  const mailtoLinks = scanned.match(/href="mailto:[^"]*"/g) ?? [];
  return [...(text.match(new RegExp(EMAIL, 'g')) ?? []), ...mailtoLinks];
}

describe('public pages and Cloudflare email obfuscation [PUB-008]', () => {
  it('detects an unprotected address in text and in a mailto link', () => {
    expect(
      addressesCloudflareRewrites(
        '<p>Email is a.b@example.com, <a href="mailto:c@example.com">write</a></p>'
      )
    ).toEqual(['a.b@example.com', 'href="mailto:c@example.com"']);
  });

  it.each([
    ['marketing home', <MarketingLanding key="home" />],
    ['privacy', <PrivacyPage key="privacy" />],
    ['refund policy', <RefundPolicyPage key="refund" />],
    ['terms', <TermsPage key="terms" />],
  ])('leaves nothing to rewrite on the %s page', (_name, page) => {
    expect(addressesCloudflareRewrites(renderToString(page))).toEqual([]);
  });

  it.each([
    ['real estate', REAL_ESTATE_CONFIG],
    ['ecommerce', ECOMMERCE_CONFIG],
  ])('keeps email addresses out of the %s marketing copy', (_name, config) => {
    expect(JSON.stringify(config)).not.toMatch(EMAIL);
  });

  it('keeps the policy pages showing a working support address', () => {
    expect(renderToString(<PrivacyPage />)).toContain(
      `href="mailto:${BRANDING.supportEmail}?subject=Delete%20my%20account"`
    );
    expect(
      renderToString(<RefundPolicyPage />).split(
        `href="mailto:${REFUND_POLICY.supportEmail}"`
      )
    ).toHaveLength(3);
  });

  it('escapes the address it writes into the markup', () => {
    const html = renderToString(<PublicEmailLink email={'a"><b>@x.com'} />);
    expect(html).not.toContain('<b>');
    expect(html).toContain('a&quot;&gt;&lt;b&gt;@x.com');
  });
});
