import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import { ShowcaseView } from '@/components/showcase/showcase-view';
import {
  cachedFetchShowcaseData,
  cachedResolvePropertyById,
  cachedResolveVisitorIsAgent,
  toPublicProperties,
} from '@/lib/showcase/public-data';
import {
  propertyLookupKeyFromSlug,
  propertySlug,
} from '@/lib/showcase/property-slug';
import { resolveRequestOrigin } from '@/lib/showcase/site-url';
import {
  jsonLdScript,
  breadcrumbJsonLd,
  propertyJsonLd,
  realEstateAgentJsonLd,
} from '@/lib/seo/jsonld';
import { buildPublicBusinessProfile } from '@/lib/seo/business-profile';
import {
  isLocationGuarded,
  localityLabel,
} from '@/lib/inventory/location-guard';
import {
  forShowcaseViewer,
  isAgentViewMode,
  isBuyersOnly,
  isTeaserGated,
  opensByDirectLink,
  priceBand,
  teaserTitle,
} from '@/lib/inventory/showcase-visibility';
import {
  grantedReveals,
  resolveShareGrant,
  trackGrantView,
} from '@/lib/inventory/share-grants';
import { isGrantOpenedByMember } from '@/lib/pulse/grant-member';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { BRANDING } from '@/config/branding';
import type { Property } from '@/types';

interface PageProps {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{
    v?: string;
    mode?: string;
    g?: string;
    internal?: string;
    member?: string;
  }>;
}

async function resolveProperty(
  params: PageProps['params']
): Promise<Property | null> {
  const { slug } = await params;
  const lookupKey = propertyLookupKeyFromSlug(slug);
  const accountId = process.env.NEXT_PUBLIC_DEFAULT_ACCOUNT_ID || null;
  return cachedResolvePropertyById(lookupKey, accountId);
}

// The co-broker view is mode=view; the same contact opening the plain
// link is caught by the visitor id the link carries.
async function agentViewFor(
  params: { v?: string; mode?: string },
  accountId: string
): Promise<boolean> {
  if (isAgentViewMode(params.mode)) return true;
  return params.v ? cachedResolveVisitorIsAgent(accountId, params.v) : false;
}

export async function generateMetadata({
  params,
  searchParams,
}: PageProps): Promise<Metadata> {
  const [property, resolvedParams] = await Promise.all([
    resolveProperty(params),
    searchParams,
  ]);
  if (!property) return { title: `Properties | ${BRANDING.name}` };
  if (!opensByDirectLink(property, false)) {
    return {
      title: `Properties | ${BRANDING.name}`,
      robots: { index: false, follow: false },
    };
  }
  // The page 404s for the co-broker view; its unfurl must not name the
  // listing either.
  if (
    isBuyersOnly(property) &&
    (await agentViewFor(resolvedParams, property.account_id))
  ) {
    return {
      title: `Properties | ${BRANDING.name}`,
      robots: { index: false, follow: false },
    };
  }

  // Metadata is gated without consulting ?g=: this is what a messaging
  // app unfurls when the link is FORWARDED, and an unfurl carries no
  // grant. A teaser listing therefore previews as its stub everywhere,
  // and never appears in an index.
  if (isTeaserGated(property)) {
    const gatedOrigin = await resolveRequestOrigin();
    const band = priceBand(property.price);
    return {
      title: teaserTitle(property),
      description: `Confidential listing — details shared on request.${band ? ` Guide price ${band}.` : ''}`,
      alternates: {
        canonical: `${gatedOrigin}/property/${propertySlug(property)}`,
      },
      robots: { index: false, follow: false },
      openGraph: {
        title: teaserTitle(property),
        description: 'Confidential listing — details shared on request.',
        type: 'website',
        url: `${gatedOrigin}/property/${propertySlug(property)}`,
      },
    };
  }

  const description =
    (property.description || '').slice(0, 160) ||
    [
      property.type,
      isLocationGuarded(property) ? localityLabel(property) : property.location,
    ]
      .filter(Boolean)
      .join(' · ');

  const origin = await resolveRequestOrigin();
  const canonicalUrl = `${origin}/property/${propertySlug(property)}`;
  const heroImage = `${origin}/api/properties/${property.id}/og-image`;
  const data = await cachedFetchShowcaseData(property.account_id, false);
  const siteName = data.accountName || BRANDING.name;
  const title = `${property.title} | ${siteName}`;

  return {
    title: { absolute: title },
    description,
    alternates: { canonical: canonicalUrl },
    robots: { index: property.is_published, follow: true },
    openGraph: {
      title,
      description,
      type: 'website',
      url: canonicalUrl,
      images: [{ url: heroImage }],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [heroImage],
    },
  };
}

export default async function PropertyPage({
  params,
  searchParams,
}: PageProps) {
  const [property, { slug }, resolvedParams] = await Promise.all([
    resolveProperty(params),
    params,
    searchParams,
  ]);
  if (!property) notFound();

  // Share grant (?g=), resolved against this listing so a token lifted
  // from another share cannot widen it. Uncached: revocation has to bite
  // on the next open.
  const shareGrant = resolvedParams.g
    ? await resolveShareGrant(
        supabaseAdmin(),
        resolvedParams.g,
        property.id,
        property.account_id
      )
    : null;
  if (!opensByDirectLink(property, shareGrant !== null)) notFound();

  // A buyers-only listing does not exist for the co-broker view, nor
  // for a visitor the link names as an Agent contact. Decided before
  // the canonical redirect so a stale slug cannot route around it.
  const isAgentMode = isAgentViewMode(resolvedParams.mode);
  const agentView = await agentViewFor(resolvedParams, property.account_id);
  if (agentView && isBuyersOnly(property)) notFound();

  // Stale slugs (title edits, bare uuid/code links) 308 to the canonical
  // form so crawlers converge on one URL per listing.
  const canonicalSlug = propertySlug(property);
  if (decodeURIComponent(slug) !== canonicalSlug) {
    // The grant rides the redirect too — dropping ?g= here would send a
    // recipient with a live key to the masked page instead. So does the
    // co-broker mode, or the canonical page would render the buyer view.
    const carried = new URLSearchParams();
    if (resolvedParams.v) carried.set('v', resolvedParams.v);
    if (resolvedParams.g) carried.set('g', resolvedParams.g);
    if (isAgentMode) carried.set('mode', 'view');
    if (resolvedParams.internal === '1') carried.set('internal', '1');
    if (resolvedParams.member) carried.set('member', resolvedParams.member);
    const suffix = carried.size > 0 ? `?${carried}` : '';
    permanentRedirect(`/property/${canonicalSlug}${suffix}`);
  }
  const { settings, accountName, properties, underContract, agents, profiles } =
    await cachedFetchShowcaseData(property.account_id, isAgentMode);

  const listed = forShowcaseViewer(properties, agentView);
  const catalogue = listed.some((p) => p.id === property.id)
    ? listed
    : [property, ...listed];
  const propertiesList = [
    ...catalogue,
    ...forShowcaseViewer(underContract, agentView).filter(
      (p) => p.id !== property.id
    ),
  ];
  if (
    shareGrant &&
    !(await isGrantOpenedByMember(shareGrant, resolvedParams.member))
  ) {
    await trackGrantView(supabaseAdmin(), shareGrant);
  }

  const publicProperties = toPublicProperties(
    propertiesList,
    agents,
    profiles,
    isAgentMode,
    shareGrant
      ? {
          propertyId: shareGrant.property_id,
          reveals: grantedReveals(shareGrant),
        }
      : null
  );

  const origin = await resolveRequestOrigin();
  const canonicalUrl = `${origin}/property/${canonicalSlug}`;
  const siteName = accountName || BRANDING.name;
  const businessId = `${origin}#business`;
  const businessProfile = buildPublicBusinessProfile(siteName, catalogue, {
    description: settings?.public_business_description,
    areasServed: settings?.public_areas_served,
    propertyTypes: settings?.public_property_expertise,
  });

  // Structured data describes the listing to crawlers in the clear, so
  // a teaser emits none of it — the page is noindex anyway.
  const emitJsonLd = !isTeaserGated(property);

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: jsonLdScript(
            realEstateAgentJsonLd({
              name: siteName,
              url: origin,
              telephone: settings?.contact_phone,
              profile: businessProfile,
            })
          ),
        }}
      />
      {emitJsonLd && (
        <>
          <script
            type="application/ld+json"
            dangerouslySetInnerHTML={{
              __html: jsonLdScript(
                propertyJsonLd(
                  property,
                  canonicalUrl,
                  `${origin}/api/properties/${property.id}/og-image`,
                  businessId
                )
              ),
            }}
          />
          <script
            type="application/ld+json"
            dangerouslySetInnerHTML={{
              __html: jsonLdScript(
                breadcrumbJsonLd([
                  { name: siteName, url: origin },
                  { name: property.title, url: canonicalUrl },
                ])
              ),
            }}
          />
        </>
      )}
      <ShowcaseView
        properties={publicProperties}
        settings={settings}
        accountId={property.account_id}
        siteName={accountName}
        initialPropertyId={property.id}
        initialAgentMode={isAgentMode}
        agentAudience={agentView}
        visitorRef={resolvedParams.v}
        shareGrantToken={shareGrant?.token}
      />
    </>
  );
}
