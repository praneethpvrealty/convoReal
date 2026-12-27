import { BRANDING } from '@/config/branding';

export const OWN_PORTAL_LINK_LABEL = 'Get your own portal like this';

export function ownPortalSignupUrl(): string {
  const url = new URL('/signup', BRANDING.websiteUrl);
  url.searchParams.set('utm_source', 'showcase');
  url.searchParams.set('utm_medium', 'portal_footer');
  url.searchParams.set('utm_campaign', 'own_portal');
  return url.toString();
}
