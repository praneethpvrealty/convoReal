import type { Property, ShowcaseSettings } from '@/types';
import { propertyEarnsRent } from '@/lib/inventory/earns-rent';
import { listingAvailabilityNotice } from '@/lib/inventory/listing-status';
import { selectPinnedProperties } from '@/lib/inventory/search-filter';
import { CATEGORY_SUBTYPES } from '@/lib/search-parser';
import {
  buildPublicBusinessProfile,
  type PublicBusinessProfile,
} from '@/lib/seo/business-profile';
import {
  dealFloorKindCounts,
  featuredProperty,
  newThisWeek,
  newThisWeekPreviews,
  topLocalities,
  type DealFloorKindCount,
} from '@/lib/showcase/deal-floor';
import {
  showcaseSpecialities,
  type ShowcaseSpeciality,
} from '@/lib/showcase/specialities';

export const LISTINGS_PER_BATCH = 12;

const FULL_CATALOGUE_LIMIT = 24;
const CATALOGUE_DELAY_MS = 100;

/** Everything the showcase shows about the catalogue as a whole, worked
 *  out from every listing so it is right before the browser has them. */
export interface CatalogueOverview {
  total: number;
  kinds: DealFloorKindCount[];
  featuredId: string | null;
  localities: Array<{ name: string; count: number }>;
  newCount: number;
  newPreviewIds: string[];
  propertyTypes: string[];
  businessProfile: PublicBusinessProfile;
  hasRentalIncome: boolean;
  introduction: string | null;
  specialities: ShowcaseSpeciality[];
}

function propertyTypeOptions(properties: Property[]): string[] {
  const types = new Set(
    properties.map((property) => property.type).filter(Boolean)
  );
  const groups = ['Residential', 'Commercial', 'Agricultural'].filter((group) =>
    CATEGORY_SUBTYPES[group].some((type) => types.has(type))
  );
  return ['All', ...groups, ...types];
}

export function catalogueOverview(
  properties: Property[],
  siteName: string,
  settings: ShowcaseSettings | null,
  dealFloor: boolean
): CatalogueOverview {
  return {
    total: properties.length,
    kinds: dealFloor ? dealFloorKindCounts(properties) : [],
    featuredId: dealFloor ? (featuredProperty(properties)?.id ?? null) : null,
    localities: dealFloor ? topLocalities(properties, 4) : [],
    newCount: dealFloor ? newThisWeek(properties) : 0,
    newPreviewIds: dealFloor
      ? newThisWeekPreviews(properties).map((property) => property.id)
      : [],
    propertyTypes: propertyTypeOptions(properties),
    businessProfile: buildPublicBusinessProfile(siteName, properties, {
      description: settings?.public_business_description,
      areasServed: settings?.public_areas_served,
      propertyTypes: settings?.public_property_expertise,
    }),
    hasRentalIncome: properties.some(propertyEarnsRent),
    introduction: dealFloor
      ? settings?.public_business_description?.trim() || null
      : null,
    specialities: dealFloor
      ? showcaseSpecialities(properties, settings?.public_property_expertise)
      : [],
  };
}

export function newestFirst(a: Property, b: Property): number {
  return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
}

export function availableFirst(properties: Property[]): Property[] {
  return [
    ...properties.filter((p) => !listingAvailabilityNotice(p.status)),
    ...properties.filter((p) => listingAvailabilityNotice(p.status)),
  ];
}

export interface FirstScreen {
  properties: Property[];
  overview?: CatalogueOverview;
  catalogue?: Promise<Property[]>;
}

/**
 * Splits a large catalogue into the rows the first paint renders and a
 * promise for all of them. React writes a client component's props into
 * the response ahead of its HTML, so a whole catalogue passed as props
 * holds the page behind the loading screen until every row has
 * downloaded. The promise settles after the first render has gone out,
 * which puts the rest of the rows behind the HTML in the same response.
 */
export function splitFirstScreen(
  properties: Property[],
  options: {
    siteName: string;
    settings: ShowcaseSettings | null;
    dealFloor: boolean;
    keepKeys: Array<string | null | undefined>;
  }
): FirstScreen {
  if (properties.length <= FULL_CATALOGUE_LIMIT) return { properties };

  const overview = catalogueOverview(
    properties,
    options.siteName,
    options.settings,
    options.dealFloor
  );
  const keys = [
    ...options.keepKeys,
    overview.featuredId,
    ...overview.newPreviewIds,
  ].filter((key): key is string => Boolean(key));
  const shown = new Set([
    ...availableFirst([...properties].sort(newestFirst)).slice(
      0,
      LISTINGS_PER_BATCH
    ),
    ...(keys.length > 0 ? selectPinnedProperties(properties, keys) : []),
  ]);

  return {
    properties: properties.filter((property) => shown.has(property)),
    overview,
    catalogue: new Promise((resolve) =>
      setTimeout(() => resolve(properties), CATALOGUE_DELAY_MS)
    ),
  };
}
