import type { Metadata } from 'next';
import { MarketingLanding } from '@/components/landing/marketing-landing';
import { MARKETING_HOME_METADATA } from '@/lib/marketing/home-metadata';
import { fallbackSiteUrl } from '@/lib/showcase/site-url';

export const dynamic = 'force-static';

export const metadata: Metadata = {
  ...MARKETING_HOME_METADATA,
  alternates: { canonical: fallbackSiteUrl() },
};

export default function MarketingHomePage() {
  return <MarketingLanding />;
}
