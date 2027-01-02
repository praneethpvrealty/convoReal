import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { unstable_cache } from 'next/cache';
import { isGrantOpenedByMember } from '@/lib/pulse/grant-member';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { ShowcaseView } from '@/components/showcase/showcase-view';
import { AuthorityLinks } from '@/components/showcase/authority-links';
import { MarketingLanding } from '@/components/landing/marketing-landing';
import { MARKETING_HOME_METADATA } from '@/lib/marketing/home-metadata';
import {
  cachedFetchFallbackAccount,
  cachedFetchShowcaseData,
  cachedResolveAccountFromSubdomain,
  cachedResolvePropertyById,
  cachedResolveSellerPage,
  cachedResolveShowcaseRef,
  cachedResolveVisitorIsAgent,
  cachedResolveSharePinnedIds,
  resolveSubdomainFromHost,
  toPublicProperties,
} from '@/lib/showcase/public-data';
import {
  grantedReveals,
  resolveShareGrant,
  trackGrantView,
} from '@/lib/inventory/share-grants';
import {
  forShowcaseViewer,
  isAgentViewMode,
  isBuyersOnly,
  isTeaserGated,
  opensByDirectLink,
  priceBand,
  teaserTitle,
} from '@/lib/inventory/showcase-visibility';
import { propertySlug } from '@/lib/showcase/property-slug';
import {
  filterSellerListings,
  isSellerListing,
} from '@/lib/showcase/seller-page';
import { resolveRequestOrigin } from '@/lib/showcase/site-url';
import {
  jsonLdScript,
  propertyJsonLd,
  realEstateAgentJsonLd,
} from '@/lib/seo/jsonld';
import { buildPublicBusinessProfile } from '@/lib/seo/business-profile';
import { BRANDING } from '@/config/branding';
import {
  resolveShowcasePresentation,
  SHOWCASE_STYLES,
  type ShowcaseStyle,
} from '@/lib/showcase/style';
import { splitFirstScreen } from '@/lib/showcase/first-screen';
import { resolveForwardTokens } from '@/lib/showcase/forward-token';
import { dealFloorFontClassName } from '@/lib/showcase/deal-floor-fonts';

interface PageProps {
  searchParams: Promise<{
    account_id?: string;
    preview_style?: string;
    ref?: string;
    /** Hand-picked listings (codes or ids) a curated share opens on. */
    ids?: string;
    agent_id?: string;
    property_id?: string;
    category?: string;
    code?: string;
    invite?: string;
    mode?: string;
    /** Enables the opt-in invite request on a co-broker share. */
    onboard?: string;
    /** Visitor identity for Showcase Pulse tracking (per-contact share
     *  links append v=<contact_id>). Unlike ref=, it never filters the
     *  catalog — it only attributes engagement events. */
    v?: string;
    /** Sealed id of the contact whose Share button made this link. Unlike
     *  v=, it never identifies the visitor as that contact. */
    via?: string;
    /** Share-instance token (migration 173) — labels which share a visit
     *  came from in Pulse, and opens the listings the share pinned when
     *  it was minted with search results or a hand-picked set. */
    s?: string;
    /** Share-grant token (migration 198) — unmasks the exact address,
     *  map pin and documents for the one property it was minted for.
     *  Expires and is revocable; verified server-side before it widens
     *  anything. Never filters the catalog. */
    g?: string;
    /** Tenant subdomain label, pinned into the URL by the Cloudflare
     *  Worker that fronts *.convoreal.com (see the wildcard section of
     *  docs/domain-rehosting-guide.md). The Worker re-issues the request
     *  against www, so the Host header no longer carries the label — and
     *  it must ride in the URL rather than a header so the edge cache
     *  keys tenants apart. Spoofing it buys nothing: it resolves the
     *  same public catalogue the subdomain itself would. */
    __tenant?: string;
    /** Signed proof that a workspace member opened the link, so the open
     *  is not counted as the recipient's. */
    member?: string;
    __seller?: string;
  }>;
}

/**
 * Property share links get per-property Open Graph tags so WhatsApp
 * (and other messengers) render a rich preview — title, price context,
 * and hero photo — instead of the generic marketing card. The property
 * lookup shares the unstable_cache entry with the page render below,
 * so this costs nothing extra per request.
 */
export async function generateMetadata({
  searchParams,
}: PageProps): Promise<Metadata> {
  const resolvedParams = await searchParams;
  if (resolvedParams.__seller) {
    const sellerPage = await cachedResolveSellerPage(resolvedParams.__seller);
    if (!sellerPage) notFound();
    const data = await cachedFetchShowcaseData(sellerPage.accountId, false);
    const siteName = data.accountName || BRANDING.name;
    const title = `A curated collection · ${siteName}`;
    const description = `Selected listings from ${siteName}.`;
    return {
      title: { absolute: title },
      description,
      robots: { index: false, follow: false },
      openGraph: { title, description, type: 'website' },
      twitter: { card: 'summary', title, description },
    };
  }
  const propertyId = resolvedParams.property_id;
  if (!propertyId) {
    const reqHeaders = await headers();
    const host = reqHeaders.get('host') || '';
    const subdomain =
      resolveSubdomainFromHost(host) ||
      (resolvedParams.__tenant
        ? resolveSubdomainFromHost(
            `${resolvedParams.__tenant.toLowerCase()}.${BRANDING.baseDomain}`
          )
        : null);
    const ref =
      resolvedParams.ref ||
      resolvedParams.account_id ||
      resolvedParams.agent_id;

    if (!subdomain && !ref) return MARKETING_HOME_METADATA;

    let accountId = subdomain
      ? await cachedResolveAccountFromSubdomain(subdomain)
      : null;
    if (!accountId && ref) {
      accountId = (await cachedResolveShowcaseRef(ref))?.accountId ?? null;
    }
    if (!accountId)
      accountId = process.env.NEXT_PUBLIC_DEFAULT_ACCOUNT_ID || null;
    if (!accountId) return MARKETING_HOME_METADATA;

    const data = await cachedFetchShowcaseData(accountId, false);
    const siteName = data.accountName || BRANDING.name;
    const profile = buildPublicBusinessProfile(siteName, data.properties, {
      description: data.settings?.public_business_description,
      areasServed: data.settings?.public_areas_served,
      propertyTypes: data.settings?.public_property_expertise,
    });
    const origin = await resolveRequestOrigin();
    const title = `${siteName} — Properties & Real Estate Consultancy`;

    return {
      title: { absolute: title },
      description: profile.description,
      alternates: { canonical: origin },
      robots: { index: true, follow: true },
      openGraph: {
        title,
        description: profile.description,
        type: 'website',
        url: origin,
      },
      twitter: {
        card: 'summary',
        title,
        description: profile.description,
      },
    };
  }

  const accountId = process.env.NEXT_PUBLIC_DEFAULT_ACCOUNT_ID || null;
  const property = await cachedResolvePropertyById(propertyId, accountId);
  if (!property || !opensByDirectLink(property, false))
    return MARKETING_HOME_METADATA;

  // A buyers-only listing does not exist for the co-broker view, so a
  // mode=view link to it unfurls as the agency, not the listing.
  if (isAgentViewMode(resolvedParams.mode) && isBuyersOnly(property)) {
    return MARKETING_HOME_METADATA;
  }

  // Gated without consulting ?g=: this is the unfurl a forwarded link
  // produces, and an unfurl carries no grant.
  if (isTeaserGated(property)) {
    const origin = await resolveRequestOrigin();
    const band = priceBand(property.price);
    return {
      title: teaserTitle(property),
      description: `Confidential listing — details shared on request.${band ? ` Guide price ${band}.` : ''}`,
      alternates: {
        canonical: `${origin}/property/${propertySlug(property)}`,
      },
      openGraph: {
        title: teaserTitle(property),
        description: 'Confidential listing — details shared on request.',
        type: 'website',
      },
      robots: { index: false, follow: false },
    };
  }

  const description =
    (property.description || '').slice(0, 160) ||
    [property.type, property.location].filter(Boolean).join(' · ');

  // Always point the preview image at our own OG route. It renders the
  // listing's first photo (or a branded card when photoless) via next/og,
  // served from this app — so it never depends on the Supabase image-render
  // transform endpoint, which requires a paid add-on and which messenger
  // crawlers (WhatsApp/Telegram) could not fetch, leaving shares imageless.
  const origin = await resolveRequestOrigin();
  const heroImage = `${origin}/api/properties/${property.id}/og-image`;

  // Share links carry per-visitor tracking params (v=, ref=, mode=) that
  // spawn unbounded duplicate URLs — the canonical collapses them all onto
  // the clean crawlable /property/ route.
  const canonicalUrl = `${origin}/property/${propertySlug(property)}`;
  const data = await cachedFetchShowcaseData(property.account_id, false);
  const siteName = data.accountName || BRANDING.name;
  const title = `${property.title} | ${siteName}`;

  return {
    title: { absolute: title },
    description,
    alternates: { canonical: canonicalUrl },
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
    robots: { index: true, follow: true },
  };
}

// ── Cached data fetchers ─────────────────────────────────────────
// The page uses runtime APIs (headers, searchParams) so it renders
// dynamically.  ISR `revalidate` has no effect on dynamic pages.
// Instead we cache the expensive Supabase queries with unstable_cache
// so repeat visits with the same parameters are instant.

const cachedResolveReferrerPhone = unstable_cache(
  async (
    accountId: string,
    filterContactId: string | null,
    filterUserId: string | null,
    targetPropertyUserId: string | null
  ): Promise<{
    referrerPhone: string | null;
    resolvedContactId: string | null;
  }> => {
    const admin = supabaseAdmin();

    if (filterContactId) {
      const { data: contact } = await admin
        .from('contacts')
        .select('phone')
        .eq('id', filterContactId)
        .maybeSingle();
      return {
        referrerPhone: contact?.phone || null,
        resolvedContactId: filterContactId,
      };
    }

    if (filterUserId) {
      const { data: profile } = await admin
        .from('profiles')
        .select('email')
        .eq('user_id', filterUserId)
        .maybeSingle();
      if (profile?.email) {
        const { data: contact } = await admin
          .from('contacts')
          .select('phone, id')
          .eq('account_id', accountId)
          .eq('email', profile.email)
          .maybeSingle();
        return {
          referrerPhone: contact?.phone || null,
          resolvedContactId: contact?.id || null,
        };
      }
    }

    if (targetPropertyUserId) {
      const { data: profile } = await admin
        .from('profiles')
        .select('email')
        .eq('user_id', targetPropertyUserId)
        .maybeSingle();
      if (profile?.email) {
        const { data: contact } = await admin
          .from('contacts')
          .select('phone, id')
          .eq('account_id', accountId)
          .eq('email', profile.email)
          .maybeSingle();
        return {
          referrerPhone: contact?.phone || null,
          resolvedContactId: contact?.id || null,
        };
      }
    }

    return { referrerPhone: null, resolvedContactId: null };
  },
  ['showcase-referrer'],
  { revalidate: 3600 }
);

// Server Component: fetches public listings & configuration details
export default async function RootPage({ searchParams }: PageProps) {
  const resolvedParams = await searchParams;

  if (resolvedParams.code) {
    const inviteParam = resolvedParams.invite
      ? `&invite=${encodeURIComponent(resolvedParams.invite)}`
      : '';
    redirect(
      `/auth/callback?code=${encodeURIComponent(resolvedParams.code)}${inviteParam}`
    );
  }

  const reqHeaders = await headers();
  const host = reqHeaders.get('host') || '';
  // Direct visits carry the tenant label in the Host header; visits
  // proxied by the wildcard Worker carry it in ?__tenant= instead.
  // Routing the param through resolveSubdomainFromHost keeps the
  // reserved-label list authoritative for both paths.
  const subdomain =
    resolveSubdomainFromHost(host) ||
    (resolvedParams.__tenant
      ? resolveSubdomainFromHost(
          `${resolvedParams.__tenant.toLowerCase()}.${BRANDING.baseDomain}`
        )
      : null);

  let accountId: string | null =
    process.env.NEXT_PUBLIC_DEFAULT_ACCOUNT_ID || null;
  const ref =
    resolvedParams.ref || resolvedParams.account_id || resolvedParams.agent_id;
  const initialPropertyId = resolvedParams.property_id;
  const sellerSlug = resolvedParams.__seller;
  const sellerPage = sellerSlug
    ? await cachedResolveSellerPage(sellerSlug)
    : null;
  if (sellerSlug && !sellerPage) notFound();

  // If there is no subdomain and no showcase query parameters, serve the product landing page
  if (!subdomain && !ref && !initialPropertyId && !sellerPage) {
    return <MarketingLanding />;
  }

  // ── Phase 1: Resolve accountId in parallel ─────────────────────
  // Property lookup + subdomain lookup + ref resolution all fire at once.
  const [subdomainAccount, resolvedTarget] = await Promise.all([
    subdomain
      ? cachedResolveAccountFromSubdomain(subdomain)
      : Promise.resolve(null),
    initialPropertyId
      ? cachedResolvePropertyById(initialPropertyId, accountId)
      : Promise.resolve(null),
  ]);

  const draftGrant =
    resolvedTarget && !resolvedTarget.is_published && resolvedParams.g
      ? await resolveShareGrant(
          supabaseAdmin(),
          resolvedParams.g,
          resolvedTarget.id,
          resolvedTarget.account_id
        )
      : null;
  let targetProperty =
    resolvedTarget &&
    opensByDirectLink(resolvedTarget, draftGrant !== null) &&
    (!sellerPage ||
      (resolvedTarget.is_published === true &&
        resolvedTarget.account_id === sellerPage.accountId &&
        isSellerListing(resolvedTarget, sellerPage.contactId)))
      ? resolvedTarget
      : null;

  if (subdomainAccount) accountId = subdomainAccount;
  if (sellerPage) {
    if (subdomainAccount && subdomainAccount !== sellerPage.accountId) {
      notFound();
    }
    accountId = sellerPage.accountId;
  }
  if (targetProperty) accountId = targetProperty.account_id;

  // ── Fast path: clean-view shares don't need referrer/contacts/profiles ─
  // 'view' is the public value ('agent' kept for previously shared links —
  // it read as an internal role name to buyers, so links now say mode=view).
  const isAgentMode =
    !sellerPage &&
    (resolvedParams.mode === 'view' || resolvedParams.mode === 'agent');

  let filterContactId: string | null = null;
  let filterUserId: string | null = null;

  if (!isAgentMode && !sellerPage && ref) {
    const resolved = await cachedResolveShowcaseRef(ref);
    if (resolved) {
      if (!subdomainAccount && !targetProperty) accountId = resolved.accountId;
      if (accountId === resolved.accountId) {
        filterContactId = resolved.filterContactId;
        filterUserId = resolved.filterUserId;
      }
    }
  }

  const referredByLink = Boolean(filterContactId || filterUserId);

  // Fallback to default account
  if (!accountId) {
    accountId = await cachedFetchFallbackAccount();
  }

  if (!accountId) {
    return (
      <div className="flex h-screen items-center justify-center bg-slate-950 p-6 text-white">
        <div className="max-w-md space-y-3 text-center">
          <h2 className="text-xl font-bold">Showcase Setup Pending</h2>
          <p className="text-sm text-slate-400">
            Please log in to the admin dashboard and configure your account
            settings.
          </p>
          <a
            href="/login"
            className="bg-primary text-primary-foreground hover:bg-primary-hover inline-block rounded-lg px-4 py-2 text-xs font-bold"
          >
            Go to Login Portal
          </a>
        </div>
      </div>
    );
  }

  // ── Audience: who is looking ─────────────────────────────────
  // The co-broker view is mode=view; the same contact opening the
  // plain link is caught by the visitor id the link carries. A
  // buyers-only listing never reaches either, deep-linked or not.
  const [visitorIsAgent, sharePinnedIds] = await Promise.all([
    !isAgentMode && !sellerPage && resolvedParams.v
      ? cachedResolveVisitorIsAgent(accountId, resolvedParams.v)
      : Promise.resolve(false),
    !sellerPage && resolvedParams.s
      ? cachedResolveSharePinnedIds(accountId, resolvedParams.s)
      : Promise.resolve([]),
  ]);
  const agentView = isAgentMode || visitorIsAgent;
  const forwardTokens = sellerPage
    ? {}
    : resolveForwardTokens(accountId, {
        visitorRef: resolvedParams.v,
        via: resolvedParams.via,
      });
  const targetHiddenFromViewer =
    targetProperty !== null && agentView && isBuyersOnly(targetProperty);
  if (targetHiddenFromViewer) targetProperty = null;

  // ── Phase 2: Fetch showcase data (cached) ────────────────────
  const {
    settings,
    accountName,
    engineWhatsAppPhone,
    properties: catalogueProperties,
    underContract: catalogueUnderContract,
    agents: agentContacts,
    profiles,
    services,
    articles,
  } = await cachedFetchShowcaseData(accountId, isAgentMode);
  // Reduced once, here: every consumer below (the grid, the business
  // profile, the authority links) serializes rows into the page.
  const publishedProperties = forShowcaseViewer(catalogueProperties, agentView);
  const underContract = forShowcaseViewer(catalogueUnderContract, agentView);

  let filteredProperties = [...publishedProperties, ...underContract];

  // Apply referrer filter client-side
  if (sellerPage) {
    filteredProperties = filterSellerListings(
      filteredProperties,
      sellerPage.contactId
    );
  } else if (filterContactId) {
    filteredProperties = filteredProperties.filter(
      (p) => p.owner_contact_id === filterContactId
    );
  } else if (filterUserId) {
    filteredProperties = filteredProperties.filter(
      (p) => p.user_id === filterUserId
    );
  }

  // Merge targeted property if not in list
  const propertiesList = [...filteredProperties];
  if (targetProperty) {
    const exists = propertiesList.some((p) => p.id === targetProperty.id);
    if (!exists) {
      propertiesList.unshift(targetProperty);
    }
  }

  // ── Phase 3: Resolve referrer phone (cached, skip in agent mode) ──
  let referrerPhone: string | null = null;

  if (!isAgentMode && !sellerPage) {
    const referrerResult = await cachedResolveReferrerPhone(
      accountId,
      filterContactId,
      filterUserId,
      targetProperty?.user_id || null
    );
    referrerPhone = referrerResult.referrerPhone;
    if (referrerResult.resolvedContactId) {
      filterContactId = referrerResult.resolvedContactId;
    }
  }

  // ── Share grant (?g=) ───────────────────────────────────────────
  // Resolved against the property the link opens, so a token lifted
  // from one share cannot widen a different listing. Uncached on
  // purpose: revoking a grant has to take effect on the next open, not
  // an hour later.
  const shareGrant =
    draftGrant ??
    (resolvedParams.g && targetProperty
      ? await resolveShareGrant(
          supabaseAdmin(),
          resolvedParams.g,
          targetProperty.id,
          accountId
        )
      : null);

  if (
    shareGrant &&
    !(await isGrantOpenedByMember(shareGrant, resolvedParams.member))
  ) {
    await trackGrantView(supabaseAdmin(), shareGrant);
  }

  const propertiesWithAgent = toPublicProperties(
    propertiesList,
    agentContacts,
    profiles,
    isAgentMode,
    shareGrant
      ? {
          propertyId: shareGrant.property_id,
          reveals: grantedReveals(shareGrant),
        }
      : null
  );
  const agentProfile = filterUserId
    ? profiles.find((profile) => profile.user_id === filterUserId)
    : null;
  const presentation = resolveShowcasePresentation(settings, agentProfile);
  if (
    resolvedParams.preview_style &&
    SHOWCASE_STYLES.includes(resolvedParams.preview_style as ShowcaseStyle)
  ) {
    presentation.style = resolvedParams.preview_style as ShowcaseStyle;
  }

  const proto = reqHeaders.get('x-forwarded-proto') || 'https';
  const origin = host
    ? `${proto}://${host}`
    : (process.env.NEXT_PUBLIC_SITE_URL || BRANDING.websiteUrl).replace(
        /\/$/,
        ''
      );

  const siteName = accountName || BRANDING.name;
  const businessId = `${origin}#business`;
  const businessProfile = buildPublicBusinessProfile(
    siteName,
    publishedProperties,
    {
      description: settings?.public_business_description,
      areasServed: settings?.public_areas_served,
      propertyTypes: settings?.public_property_expertise,
    }
  );

  const pinnedKeys =
    typeof resolvedParams.ids === 'string' && resolvedParams.ids
      ? resolvedParams.ids
          .split(',')
          .map((key) => key.trim())
          .filter(Boolean)
      : sharePinnedIds;
  const firstScreen = splitFirstScreen(propertiesWithAgent, {
    siteName,
    settings,
    dealFloor: presentation.style === 'deal-floor',
    keepKeys: [targetProperty?.id ?? initialPropertyId, ...pinnedKeys],
  });

  // Render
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
      {targetProperty && !isTeaserGated(targetProperty) && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: jsonLdScript(
              propertyJsonLd(
                targetProperty,
                `${origin}/property/${propertySlug(targetProperty)}`,
                `${origin}/api/properties/${targetProperty.id}/og-image`,
                businessId
              )
            ),
          }}
        />
      )}
      {/* Addressed by the row's own id, not the ?property_id= the link
          carried. Share links name a listing by its property code, and
          the teaser reduction strips property_code — so a gated
          listing's own link could not find it in the catalog it was
          sent for, and the recipient landed on the grid with no way to
          reach the gate. Translating here fixes the links already
          sent. */}
      <ShowcaseView
        properties={firstScreen.properties}
        catalogue={firstScreen.catalogue}
        overview={firstScreen.overview}
        settings={settings}
        accountId={accountId}
        siteName={accountName}
        referrerContactId={filterContactId || undefined}
        referredByLink={referredByLink}
        referrerPhone={referrerPhone || undefined}
        engineWhatsAppPhone={engineWhatsAppPhone}
        initialPropertyId={
          targetProperty?.id ??
          (sellerPage || targetHiddenFromViewer ? undefined : initialPropertyId)
        }
        initialCategory={resolvedParams.category}
        initialAgentMode={isAgentMode}
        agentAudience={agentView}
        initialOnboardOffer={resolvedParams.onboard === '1'}
        visitorRef={resolvedParams.v}
        arrivedVia={forwardTokens.arrivedVia}
        shareVia={forwardTokens.shareVia}
        shareId={resolvedParams.s}
        initialIds={pinnedKeys}
        shareGrantToken={shareGrant?.token}
        services={services}
        articles={articles}
        showcaseStyle={presentation.style}
        showcase3dEnabled={presentation.threeDimensional}
        designFontClassName={dealFloorFontClassName}
        sellerPageSlug={sellerPage ? sellerSlug : undefined}
        beforeFooter={
          sellerPage ? undefined : (
            <AuthorityLinks
              businessName={siteName}
              properties={publishedProperties}
              services={services}
              accountId={accountId}
            />
          )
        }
      />
    </>
  );
}
