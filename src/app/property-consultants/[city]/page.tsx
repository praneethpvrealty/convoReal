import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { BRANDING } from '@/config/branding';
import { ChevronRight } from 'lucide-react';
import { PublicSiteShell } from '@/components/showcase/public-site-shell';
import {
  advisoryServiceLinks,
  publishedLocalities,
  tenantHref,
} from '@/lib/seo/authority';
import {
  loadAuthorityContext,
  type AuthoritySearchParams,
} from '@/lib/seo/authority-context';
import { buildPublicBusinessProfile } from '@/lib/seo/business-profile';
import {
  breadcrumbJsonLd,
  itemListJsonLd,
  jsonLdScript,
  realEstateAgentJsonLd,
} from '@/lib/seo/jsonld';
import { isTeaserGated } from '@/lib/inventory/showcase-visibility';
import { propertySlug } from '@/lib/showcase/property-slug';
import { resolveRequestOrigin } from '@/lib/showcase/site-url';
import { resolveShowcasePresentation } from '@/lib/showcase/style';

interface PageProps {
  params: Promise<{ city: string }>;
  searchParams: Promise<AuthoritySearchParams>;
}

export async function generateMetadata({
  params,
  searchParams,
}: PageProps): Promise<Metadata> {
  const context = await loadAuthorityContext(searchParams);
  const locality = context
    ? publishedLocalities(context.properties).get((await params).city)
    : null;
  if (!context || !locality) return {};
  const businessName = context.accountName || BRANDING.name;
  const origin = await resolveRequestOrigin();
  const title = `Property consultant in ${locality.name} | ${businessName}`;
  const description = `${businessName} publishes current property opportunities in ${locality.name}. Compare available listings and discuss sourcing, land, or commercial property requirements.`;
  return {
    title: { absolute: title },
    description,
    alternates: {
      canonical: `${origin}/property-consultants/${(await params).city}`,
    },
    robots: { index: true, follow: true },
    openGraph: { title, description },
  };
}

export default async function ConsultantCityPage({
  params,
  searchParams,
}: PageProps) {
  const citySlug = (await params).city;
  const context = await loadAuthorityContext(searchParams);
  if (!context) notFound();
  const locality = publishedLocalities(context.properties).get(citySlug);
  if (!locality) notFound();

  const origin = await resolveRequestOrigin();
  const businessName = context.accountName || BRANDING.name;
  const profile = buildPublicBusinessProfile(businessName, context.properties, {
    description: context.settings?.public_business_description,
    areasServed: context.settings?.public_areas_served,
    propertyTypes: context.settings?.public_property_expertise,
  });
  const publicProperties = locality.properties.filter(
    (property) => !isTeaserGated(property)
  );
  const typeCounts = Array.from(
    new Set(
      locality.properties.map((property) => property.type).filter(Boolean)
    )
  );
  const url = `${origin}/property-consultants/${citySlug}`;
  const homeHref = tenantHref('/', context.accountId);

  return (
    <PublicSiteShell
      siteName={businessName}
      phone={context.settings?.contact_phone}
      showcaseStyle={resolveShowcasePresentation(context.settings).style}
      homeHref={homeHref}
    >
      {[
        realEstateAgentJsonLd({
          name: businessName,
          url: origin,
          telephone: context.settings?.contact_phone,
          profile,
        }),
        breadcrumbJsonLd([
          { name: businessName, url: origin },
          { name: `Property consultant in ${locality.name}`, url },
        ]),
        itemListJsonLd(
          `Current properties in ${locality.name}`,
          publicProperties.map((property) => ({
            name: property.title,
            url: `${origin}/property/${propertySlug(property)}`,
          }))
        ),
      ].map((data, index) => (
        <script
          key={index}
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: jsonLdScript(data) }}
        />
      ))}
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-10 sm:px-6 md:py-16 lg:px-8">
        <Link
          className="text-primary flex min-h-11 w-fit items-center text-sm font-semibold hover:underline"
          href={homeHref}
        >
          ← View full property showcase
        </Link>
        <p className="df-eyebrow mt-4 text-xs font-bold tracking-wider text-slate-400 uppercase">
          Consultant locations
        </p>
        <h1 className="df-serif mt-3 text-4xl font-bold tracking-tight text-white md:text-5xl">
          Property consultant in {locality.name}
        </h1>
        <p className="mt-5 max-w-3xl text-lg leading-8 text-slate-400">
          Explore {locality.properties.length} currently published{' '}
          {locality.properties.length === 1 ? 'opportunity' : 'opportunities'}{' '}
          represented by {businessName} in {locality.name}. Confirm availability
          and property facts directly before making a decision.
        </p>
        {typeCounts.length > 0 && (
          <p className="mt-4 text-sm text-slate-400">
            Current inventory types: {typeCounts.join(', ')}.
          </p>
        )}
        <section className="mt-12">
          <h2 className="df-serif text-2xl font-semibold text-white">
            Current properties in {locality.name}
          </h2>
          {publicProperties.length > 0 ? (
            <div className="mt-6 grid gap-4 sm:grid-cols-2">
              {publicProperties.map((property) => (
                <article
                  key={property.id}
                  className="rounded-2xl border border-slate-900 bg-slate-900/40 p-6"
                >
                  <p className="text-xs font-medium tracking-wide text-slate-400 uppercase">
                    {property.type}
                  </p>
                  <h3 className="mt-2 text-lg font-semibold text-white">
                    <Link
                      className="hover:text-primary transition-colors"
                      href={`/property/${propertySlug(property)}`}
                    >
                      {property.title}
                    </Link>
                  </h3>
                  <p className="mt-2 text-sm text-slate-400">
                    {[property.sublocality, property.city]
                      .filter(Boolean)
                      .join(', ')}
                  </p>
                </article>
              ))}
            </div>
          ) : (
            <p className="mt-4 text-slate-400">
              Detailed listing pages are available after the consultancy shares
              access. Contact the team to discuss the current inventory.
            </p>
          )}
        </section>
        <nav aria-labelledby="advisory-services-heading" className="mt-12">
          <h2
            id="advisory-services-heading"
            className="df-serif text-2xl font-semibold text-white"
          >
            Property advisory services
          </h2>
          <ul className="mt-5 text-sm">
            {advisoryServiceLinks(context.services).map((service) => (
              <li key={service.slug}>
                <Link
                  className="hover:text-primary flex min-h-11 items-center justify-between gap-3 border-t border-slate-900 py-2 font-semibold text-slate-200 transition-colors"
                  href={tenantHref(
                    `/services/${service.slug}`,
                    context.accountId
                  )}
                >
                  {service.name}
                  <ChevronRight
                    className="text-primary size-4 shrink-0"
                    aria-hidden="true"
                  />
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </main>
    </PublicSiteShell>
  );
}
