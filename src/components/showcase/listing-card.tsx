'use client';

import { memo, type MouseEvent } from 'react';
import {
  Bath,
  BedDouble,
  Bookmark,
  BookmarkCheck,
  Building,
  MapPin,
  Maximize2,
  MessageCircle,
  Share2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { AddToInventory } from '@/components/showcase/add-to-inventory';
import { ListingPhoto } from '@/components/showcase/listing-photo';
import { ListingStatusStamp } from '@/components/showcase/listing-status-stamp';
import { PlotFace } from '@/components/showcase/plot-face';
import { PropertyRatingBar } from '@/components/showcase/property-rating-bar';
import { formatCurrency } from '@/lib/format/currency';
import { listingAvailabilityNotice } from '@/lib/inventory/listing-status';
import { storagePublicUrl } from '@/lib/storage/url';
import { fullWidthPhotoSizes } from '@/lib/storage/photo-sizes';
import type { Property } from '@/types';

const CARD_PHOTO_SIZES = fullWidthPhotoSizes('50vw');

export interface ListingCardActions {
  open: (property: Property) => void;
  share: (property: Property, event: MouseEvent) => void;
  toggleShortlist: (propertyId: string) => void;
  rate: (property: Property, rating: number) => void;
  toggleMissReason: (property: Property, reason: string) => void;
  hide: (property: Property) => void;
  unhide: (property: Property) => void;
  trackEnquiry: (property: Property) => void;
  markSignedOut: () => void;
}

interface ListingCardProps {
  property: Property;
  position: number;
  total: number;
  currency: string;
  agencyDesign: boolean;
  dealFloor: boolean;
  isAgentMode: boolean;
  photosReady: boolean;
  signedOut: boolean;
  shortlisted: boolean;
  interest: 'interested' | 'not_interested' | undefined;
  rating: { rating: number; miss_reasons: string[] } | undefined;
  nearbyKm: number | null;
  enquiryHref: string | null;
  /** Must keep its identity between renders, or every card redraws. */
  actions: ListingCardActions;
}

/** One listing in the showcase grid. Redraws only when its own props change. */
export const ListingCard = memo(function ListingCard({
  property,
  position,
  total,
  currency,
  agencyDesign,
  dealFloor,
  isAgentMode,
  photosReady,
  signedOut,
  shortlisted,
  interest,
  rating,
  nearbyKm,
  enquiryHref,
  actions,
}: ListingCardProps) {
  const formatPrice = (amount: number) => formatCurrency(amount, currency);
  const hasImages = property.images && property.images.length > 0;
  const mainImage = hasImages ? storagePublicUrl(property.images[0]) : null;
  const isLand = [
    'Residential Land/ Plot',
    'Commercial Plot',
    'Commercial Land',
    'Industrial Land',
    'Agricultural Land',
    'Land',
  ].includes(property.type);

  if (interest === 'not_interested') {
    return (
      <div className="flex h-52 flex-col items-center justify-center space-y-3 rounded-2xl border border-dashed border-slate-900 bg-slate-900/10 p-6 text-center transition-all duration-300">
        <Building className="size-8 text-slate-700 opacity-40" />
        <div>
          <h4 className="line-clamp-1 text-sm font-bold text-slate-400">
            {property.title}
          </h4>
          <p className="text-[11px] text-slate-500">
            You marked this property as not interested.
          </p>
        </div>
        <Button
          size="sm"
          variant="outline"
          onClick={() => actions.unhide(property)}
          className="border-slate-850 cursor-pointer bg-slate-950 px-3 py-1 text-xs font-semibold text-slate-300 hover:border-slate-700 hover:bg-slate-900"
        >
          Show property again
        </Button>
      </div>
    );
  }

  return (
    <div
      className={`showcase-listing-card hover:shadow-primary/4 group relative flex flex-col overflow-hidden rounded-3xl border bg-slate-900/20 transition-all duration-500 hover:border-slate-800 hover:shadow-2xl ${
        interest === 'interested'
          ? 'border-emerald-500/35 shadow-lg ring-1 shadow-emerald-950/10 ring-emerald-500/20'
          : 'border-slate-900/60'
      }`}
    >
      {/* Image Container */}
      <div
        onClick={() => actions.open(property)}
        className="showcase-listing-image relative h-52 w-full shrink-0 cursor-pointer overflow-hidden bg-slate-950"
      >
        {mainImage ? (
          <ListingPhoto
            sizes={CARD_PHOTO_SIZES}
            src={photosReady ? mainImage : undefined}
            alt={property.title}
            loading="lazy"
            decoding="async"
            className="showcase-listing-photo h-full w-full object-cover transition-transform duration-700 group-hover:scale-105"
          />
        ) : dealFloor ? (
          <PlotFace property={property} />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-slate-950 text-slate-600">
            <Building className="size-12 opacity-30" />
            <span className="text-[11px] font-semibold text-slate-500">
              No Photos Available
            </span>
          </div>
        )}

        {/* Subtle gradient overlay at the bottom of the image */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-slate-950/60 to-transparent" />

        {/* Overlay Category Tag */}
        <div className="showcase-listing-type text-primary absolute top-3 left-3 rounded-full border border-slate-800/80 bg-slate-950/80 px-2.5 py-0.5 text-[10px] font-extrabold tracking-wider uppercase backdrop-blur-md">
          {property.type}
        </div>

        <ListingStatusStamp
          status={property.status}
          listingType={property.listing_type}
        />

        {agencyDesign && !listingAvailabilityNotice(property.status) && (
          <Button
            type="button"
            variant="outline"
            aria-label={`Shortlist ${property.title}`}
            aria-pressed={shortlisted}
            title={shortlisted ? 'Remove from shortlist' : 'Shortlist'}
            className="showcase-photo-shortlist absolute top-3 right-3 size-11 rounded-xl"
            onClick={(event) => {
              event.stopPropagation();
              actions.toggleShortlist(property.id);
            }}
          >
            {shortlisted ? (
              <BookmarkCheck className="size-5" />
            ) : (
              <Bookmark className="size-5" />
            )}
          </Button>
        )}

        <div className="showcase-card-position" aria-hidden="true">
          <span>{String(position).padStart(2, '0')}</span>
          <span className="showcase-card-position-divider">/</span>
          <span>{String(total).padStart(2, '0')}</span>
        </div>

        {interest === 'interested' && (
          <div className="absolute top-3 right-3 rounded-full bg-emerald-500/90 px-2.5 py-0.5 text-[9px] font-extrabold tracking-wider text-white uppercase shadow-md backdrop-blur-sm">
            Interested
          </div>
        )}
      </div>

      {/* Body Content */}
      <div className="showcase-listing-body flex flex-1 flex-col justify-between p-5">
        <div>
          {agencyDesign && (
            <div className="mb-3">
              {' '}
              <span className="showcase-listing-price text-lg leading-tight font-black text-white">
                {property.listing_type === 'Rent' ||
                property.listing_type === 'Built to Suit' ? (
                  <span>
                    {formatPrice(property.rent_per_month || 0)}
                    /mo
                  </span>
                ) : property.listing_type === 'JV/JD' ? (
                  <span>
                    {property.owner_share_percent &&
                    property.builder_share_percent
                      ? `${property.owner_share_percent}:${property.builder_share_percent} share`
                      : 'Enquire'}
                  </span>
                ) : property.teaser_gated ? (
                  <span>{property.price_band || 'On request'}</span>
                ) : (
                  formatPrice(property.price)
                )}
              </span>
            </div>
          )}
          <div className="mb-1 flex items-center justify-between gap-2">
            <span className="truncate text-[10px] font-bold tracking-widest text-slate-500 uppercase">
              {property.project ? `🏢 ${property.project}` : ''}
            </span>
            {property.property_code && (
              <span className="shrink-0 rounded border border-slate-900/30 bg-slate-950/40 px-1.5 py-0.5 font-mono text-[9px] font-bold text-slate-400">
                {property.property_code}
              </span>
            )}
          </div>
          <h3
            onClick={() => actions.open(property)}
            className="showcase-listing-title group-hover:text-primary line-clamp-1 cursor-pointer text-base font-bold text-white transition-colors"
            title={property.title}
          >
            {property.title}
          </h3>
          <div className="mt-1 mb-3 flex items-center gap-1 text-xs text-slate-400">
            <MapPin className="text-slate-650 size-3.5 shrink-0" />
            <span className="truncate">
              {property.sublocality && property.city
                ? `${property.sublocality}, ${property.city}`
                : property.city ||
                  property.sublocality ||
                  'Location shared on inquiry'}
            </span>
            {nearbyKm !== null && (
              <span className="bg-primary/10 text-primary ml-auto shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold">
                {nearbyKm} km away
              </span>
            )}
          </div>

          {/* Specs Grid */}
          <div className="showcase-listing-facts text-slate-350 mb-4 grid grid-cols-3 gap-2 border-y border-slate-900/60 py-3 text-xs font-semibold">
            {[
              'Flat/ Apartment',
              'Residential House',
              'Villa',
              'Builder Floor Apartment',
              'Penthouse',
              'Studio Apartment',
              'Farm House',
              'House',
            ].includes(property.type) ? (
              <>
                <div className="flex flex-col items-center justify-center rounded-xl border border-slate-900/60 bg-slate-950/40 py-2">
                  <BedDouble className="mb-0.5 size-3.5 text-slate-500" />
                  <span>
                    {property.bedrooms ? `${property.bedrooms} BHK` : '--'}
                  </span>
                </div>
                <div className="flex flex-col items-center justify-center rounded-xl border border-slate-900/60 bg-slate-950/40 py-2">
                  <Bath className="mb-0.5 size-3.5 text-slate-500" />
                  <span>
                    {property.bathrooms ? `${property.bathrooms} Bath` : '--'}
                  </span>
                </div>
              </>
            ) : (
              <>
                <div className="col-span-2 flex flex-col items-center justify-center rounded-xl border border-slate-900/60 bg-slate-950/40 py-2">
                  <span className="text-[10px] text-slate-500">Zoning</span>
                  <span className="max-w-full truncate text-slate-300">
                    {property.land_zone || 'Residential'}
                  </span>
                </div>
              </>
            )}
            <div className="flex flex-col items-center justify-center rounded-xl border border-slate-900/60 bg-slate-950/40 py-2">
              <Maximize2 className="mb-0.5 size-3.5 text-slate-500" />
              <span className="max-w-full truncate">
                {isLand
                  ? property.land_area
                    ? `${property.land_area} ${property.land_area_unit || 'Sq.Ft.'}`
                    : '--'
                  : property.area_sqft
                    ? `${property.area_sqft} ${property.area_unit || 'Sq.Ft.'}`
                    : '--'}
              </span>
            </div>
          </div>
        </div>

        <div>
          {!agencyDesign && !listingAvailabilityNotice(property.status) && (
            <Button
              type="button"
              variant="outline"
              aria-label={`Shortlist ${property.title}`}
              aria-pressed={shortlisted}
              onClick={() => actions.toggleShortlist(property.id)}
              className="mb-3 min-h-11 w-full gap-2"
            >
              {shortlisted ? (
                <BookmarkCheck className="size-4" />
              ) : (
                <Bookmark className="size-4" />
              )}
              {shortlisted ? 'Shortlisted' : 'Shortlist'}
            </Button>
          )}
          {/* Quick rating bar — hidden in agent mode */}
          {!isAgentMode && (
            <div className="showcase-card-rating mb-3 border-b border-slate-900/60 pb-3">
              <PropertyRatingBar
                compact
                value={rating?.rating ?? null}
                missReasons={rating?.miss_reasons ?? []}
                onRate={(value) => actions.rate(property, value)}
                onToggleReason={(reason) =>
                  actions.toggleMissReason(property, reason)
                }
                onHide={() => actions.hide(property)}
              />
            </div>
          )}

          {/* Price & Primary CTA */}
          <div className="showcase-card-actions mt-2 flex items-center justify-between gap-2 pt-2">
            <div className="showcase-card-footer-price flex flex-col">
              <span className="text-slate-550 text-[10px] font-bold tracking-wider uppercase">
                {property.listing_type === 'Rent' ||
                property.listing_type === 'Built to Suit'
                  ? 'Rent'
                  : property.listing_type === 'JV/JD'
                    ? 'JV / JD'
                    : property.teaser_gated
                      ? 'Guide Price'
                      : 'Price'}
              </span>
              <span className="showcase-listing-price text-lg leading-tight font-black text-white">
                {property.listing_type === 'Rent' ||
                property.listing_type === 'Built to Suit' ? (
                  <span>
                    {formatPrice(property.rent_per_month || 0)}
                    /mo
                  </span>
                ) : property.listing_type === 'JV/JD' ? (
                  <span>
                    {property.owner_share_percent &&
                    property.builder_share_percent
                      ? `${property.owner_share_percent}:${property.builder_share_percent} share`
                      : 'Enquire'}
                  </span>
                ) : property.teaser_gated ? (
                  <span>{property.price_band || 'On request'}</span>
                ) : (
                  formatPrice(property.price)
                )}
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <AddToInventory
                propertyId={property.id}
                title={property.title}
                variant="icon"
                probe={false}
                signedOut={signedOut}
                onSignedOut={actions.markSignedOut}
              />
              {enquiryHref && (
                <a
                  href={enquiryHref}
                  onClick={() => actions.trackEnquiry(property)}
                  target="_blank"
                  rel="noreferrer"
                  className="hover:bg-green-550 flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl bg-green-600 text-white shadow-md shadow-green-950/40 transition-all hover:scale-105"
                  title="Inquire via WhatsApp"
                >
                  <MessageCircle className="text-green-650 size-4.5 fill-white" />
                </a>
              )}
              <Button
                size="icon"
                onClick={(e) => actions.share(property, e)}
                className="hover:bg-slate-850 flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl border border-slate-900 bg-slate-950/60 text-slate-300 shadow-md transition-all hover:scale-105 hover:text-white"
                title="Share Listing"
              >
                <Share2 className="size-4" />
              </Button>
              <Button
                size="sm"
                onClick={() => actions.open(property)}
                className="hover:bg-slate-850 cursor-pointer rounded-xl border border-slate-900 bg-slate-950/60 text-xs font-semibold text-white"
              >
                Details
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
});
