import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import {
  advisoryServiceLinks,
  publishedLocalities,
  tenantHref,
} from '@/lib/seo/authority';
import type { AgencyService, Property } from '@/types';

export function AuthorityLinks({
  businessName,
  properties,
  services,
  accountId,
}: {
  businessName: string;
  properties: Property[];
  services: AgencyService[];
  accountId: string;
}) {
  const localities = Array.from(
    publishedLocalities(properties).entries()
  ).slice(0, 12);

  return (
    <section
      data-showcase-advisory
      aria-labelledby="showcase-advisory-heading"
      className="border-t border-slate-900 bg-slate-900/30 px-4 py-12 sm:px-6 lg:px-8"
    >
      <div className="mx-auto max-w-7xl">
        <h2
          id="showcase-advisory-heading"
          className="df-serif text-2xl font-semibold text-white"
        >
          Property advisory from {businessName}
        </h2>
        <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-400">
          Explore the consultancy&apos;s services and locations represented by
          currently published inventory.
        </p>
        <div className="mt-8 grid gap-8 md:grid-cols-2">
          <div>
            <h3 className="text-sm font-bold text-white">Services</h3>
            <ul className="mt-3 text-sm">
              {advisoryServiceLinks(services).map((service) => (
                <li key={service.slug}>
                  <Link
                    className="hover:text-primary flex min-h-11 items-center justify-between gap-3 border-t border-slate-900 py-2 font-semibold text-slate-200 transition-colors"
                    href={tenantHref(`/services/${service.slug}`, accountId)}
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
          </div>
          {localities.length > 0 && (
            <div>
              <h3 className="text-sm font-bold text-white">
                Consultant locations
              </h3>
              <ul className="mt-3 flex flex-wrap gap-2 text-sm">
                {localities.map(([slug, locality]) => (
                  <li key={slug}>
                    <Link
                      className="hover:border-primary inline-flex min-h-11 items-center rounded-full border border-slate-900 bg-slate-950 px-4 font-semibold text-slate-200 transition-colors"
                      href={tenantHref(
                        `/property-consultants/${slug}`,
                        accountId
                      )}
                    >
                      {locality.name}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
