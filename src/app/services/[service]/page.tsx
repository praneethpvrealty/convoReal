import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { BRANDING } from '@/config/branding';
import { ChevronRight } from 'lucide-react';
import { PublicSiteShell } from '@/components/showcase/public-site-shell';
import {
  AUTHORITY_SERVICES,
  getAuthorityService,
  tenantHref,
} from '@/lib/seo/authority';
import {
  loadAuthorityContext,
  type AuthoritySearchParams,
} from '@/lib/seo/authority-context';
import { buildPublicBusinessProfile } from '@/lib/seo/business-profile';
import {
  breadcrumbJsonLd,
  faqJsonLd,
  jsonLdScript,
  realEstateAgentJsonLd,
  serviceJsonLd,
} from '@/lib/seo/jsonld';
import { resolveRequestOrigin } from '@/lib/showcase/site-url';
import { resolveShowcasePresentation } from '@/lib/showcase/style';

interface PageProps {
  params: Promise<{ service: string }>;
  searchParams: Promise<AuthoritySearchParams>;
}

export async function generateMetadata({
  params,
  searchParams,
}: PageProps): Promise<Metadata> {
  const context = await loadAuthorityContext(searchParams);
  if (!context) return {};

  const slug = (await params).service;
  const dbService = context.services.find((s) => s.slug === slug);
  const authService = getAuthorityService(slug);

  if (!dbService && !authService) return {};

  const businessName = context.accountName || BRANDING.name;
  const origin = await resolveRequestOrigin();

  if (dbService) {
    const title =
      dbService.meta_title || `${dbService.title} | ${businessName}`;
    const description =
      dbService.meta_description || dbService.description || '';
    return {
      title: { absolute: title },
      description: description,
      alternates: { canonical: `${origin}/services/${dbService.slug}` },
      robots: { index: true, follow: true },
      openGraph: {
        title,
        description,
        url: `${origin}/services/${dbService.slug}`,
      },
    };
  } else if (authService) {
    const title = `${authService.name} | ${businessName}`;
    return {
      title: { absolute: title },
      description: authService.summary,
      alternates: { canonical: `${origin}/services/${authService.slug}` },
      robots: { index: true, follow: true },
      openGraph: {
        title,
        description: authService.summary,
        url: `${origin}/services/${authService.slug}`,
      },
    };
  }

  return {};
}

export default async function ServicePage({ params, searchParams }: PageProps) {
  const context = await loadAuthorityContext(searchParams);
  if (!context) notFound();

  const slug = (await params).service;
  const dbService = context.services.find((s) => s.slug === slug);
  const authService = dbService ? null : getAuthorityService(slug);

  if (!dbService && !authService) notFound();

  const origin = await resolveRequestOrigin();
  const businessName = context.accountName || BRANDING.name;
  const profile = buildPublicBusinessProfile(businessName, context.properties, {
    description: context.settings?.public_business_description,
    areasServed: context.settings?.public_areas_served,
    propertyTypes: context.settings?.public_property_expertise,
  });
  const businessId = `${origin}#business`;
  const url = `${origin}/services/${slug}`;
  const title = dbService?.title ?? authService?.name ?? '';
  const summary = dbService
    ? dbService.description
    : (authService?.summary ?? '');
  const homeHref = tenantHref('/', context.accountId);
  const whatsAppPhone =
    context.engineWhatsAppPhone ||
    context.settings?.contact_phone?.replace(/[^0-9]/g, '');
  const otherServices = [
    ...context.services
      .filter((service) => service.slug)
      .map((service) => ({
        slug: service.slug as string,
        name: service.title,
      })),
    ...AUTHORITY_SERVICES.filter(
      (service) => !context.services.some((s) => s.slug === service.slug)
    ).map((service) => ({ slug: service.slug, name: service.name })),
  ].filter((service) => service.slug !== slug);

  const structuredData = [
    realEstateAgentJsonLd({
      name: businessName,
      url: origin,
      telephone: context.settings?.contact_phone,
      profile,
    }),
    serviceJsonLd({
      name: title,
      description: dbService
        ? dbService.meta_description || dbService.description || ''
        : (authService?.summary ?? ''),
      url,
      providerId: businessId,
      areasServed: profile.areasServed,
    }),
    ...(authService ? [faqJsonLd(authService.faq)] : []),
    breadcrumbJsonLd([
      { name: businessName, url: origin },
      { name: title, url },
    ]),
  ];

  return (
    <PublicSiteShell
      siteName={businessName}
      phone={context.settings?.contact_phone}
      showcaseStyle={resolveShowcasePresentation(context.settings).style}
      homeHref={homeHref}
    >
      {structuredData.map((data, index) => (
        <script
          key={index}
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: jsonLdScript(data) }}
        />
      ))}
      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-10 sm:px-6 md:py-16 lg:px-8">
        <Link
          className="text-primary flex min-h-11 w-fit items-center text-sm font-semibold hover:underline"
          href={homeHref}
        >
          ← View current properties
        </Link>
        <p className="df-eyebrow mt-4 text-xs font-bold tracking-wider text-slate-400 uppercase">
          Property advisory
        </p>
        <h1 className="df-serif mt-3 text-4xl font-bold tracking-tight text-white md:text-5xl">
          {title}
        </h1>
        {summary && (
          <p className="mt-5 max-w-3xl text-lg leading-8 text-slate-400">
            {summary}
          </p>
        )}

        {dbService?.content && (
          <section className="mt-12 rounded-2xl border border-slate-900 bg-slate-900/40 p-6 text-base leading-7 whitespace-pre-line text-slate-300 sm:p-7">
            {dbService.content}
          </section>
        )}

        {authService && (
          <>
            <section className="mt-12 rounded-2xl border border-slate-900 bg-slate-900/40 p-6 sm:p-7">
              <h2 className="df-serif text-2xl font-semibold text-white">
                How the consultancy can help
              </h2>
              <ol className="mt-6 space-y-4">
                {authService.details.map((detail, index) => (
                  <li key={detail} className="flex gap-4">
                    <span className="text-primary font-semibold">
                      {index + 1}
                    </span>
                    <span className="leading-7 text-slate-300">{detail}</span>
                  </li>
                ))}
              </ol>
            </section>
            <section className="mt-12">
              <h2 className="df-serif text-2xl font-semibold text-white">
                Common questions
              </h2>
              <div className="mt-6 space-y-4">
                {authService.faq.map((entry) => (
                  <article
                    key={entry.question}
                    className="rounded-2xl border border-slate-900 bg-slate-900/40 p-6"
                  >
                    <h3 className="font-semibold text-white">
                      {entry.question}
                    </h3>
                    <p className="mt-2 leading-7 text-slate-400">
                      {entry.answer}
                    </p>
                  </article>
                ))}
              </div>
            </section>
          </>
        )}

        <aside className="border-primary/30 bg-primary/8 mt-12 rounded-2xl border p-6 sm:p-7">
          <h2 className="df-serif text-2xl font-semibold text-white">
            {dbService
              ? 'Ready to learn more?'
              : 'Start with current property information'}
          </h2>
          <p className="mt-2 text-slate-300">
            {dbService
              ? `Contact ${businessName} to discuss this service in detail.`
              : `Browse the published inventory, then contact ${businessName} to confirm availability and discuss your requirement.`}
          </p>
          <div className="mt-5 flex flex-wrap gap-3">
            {dbService && whatsAppPhone && (
              <Link
                className="bg-primary text-primary-foreground hover:bg-primary-hover inline-flex min-h-11 items-center rounded-xl px-5 text-sm font-bold transition-colors"
                href={`https://wa.me/${whatsAppPhone}?text=${encodeURIComponent(`Hi, I'd like to know more about the ${dbService.title} service.`)}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                Contact on WhatsApp
              </Link>
            )}
            <Link
              className={
                dbService && whatsAppPhone
                  ? 'hover:border-primary inline-flex min-h-11 items-center rounded-xl border border-slate-900 px-5 text-sm font-bold text-slate-200 transition-colors'
                  : 'bg-primary text-primary-foreground hover:bg-primary-hover inline-flex min-h-11 items-center rounded-xl px-5 text-sm font-bold transition-colors'
              }
              href={homeHref}
            >
              Browse properties
            </Link>
          </div>
        </aside>

        {otherServices.length > 0 && (
          <nav aria-labelledby="other-services-heading" className="mt-12">
            <h2
              id="other-services-heading"
              className="text-sm font-bold text-white"
            >
              Other services
            </h2>
            <ul className="mt-3 text-sm">
              {otherServices.map((service) => (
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
        )}
      </main>
    </PublicSiteShell>
  );
}
