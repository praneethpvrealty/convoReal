import { after, NextResponse } from 'next/server';
import type { AccountContext } from '@/lib/auth/account';
import { autoSyncPropertyCatalogIfNeeded } from '@/lib/whatsapp/catalog-sync-helper';
import { checkPlanLimit, gateResponse } from '@/lib/billing/gates';
import { boundingBox } from '@/lib/geo';
import { geocodeAddress, hasGoogleMapsKey } from '@/lib/maps/google-places';
import { resolveMapPin } from '@/lib/maps/resolve-location';
import { sanitizeFloorTenancies } from '@/lib/inventory/floor-tenancies';
import { sanitizeFloorPlans } from '@/lib/inventory/floor-plans';
import { isoDateOrNull } from '@/lib/inventory/iso-date';
import { rentalYieldPercent } from '@/lib/inventory/rental-yield';
import { khataColumns } from '@/lib/inventory/e-khata-fields';
import { toRoomCount } from '@/lib/inventory/room-count';
import { contentPolicyMessage } from '@/lib/moderation/content-policy';

export async function createProperty(
  ctx: AccountContext,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any,
  options: { id?: string } = {}
): Promise<Response> {
  const gate = await checkPlanLimit(ctx, 'properties');
  if (!gate.allowed) return gateResponse(gate);

  if (!body) {
    return NextResponse.json(
      { error: 'Invalid request body' },
      { status: 400 }
    );
  }

  const {
    title,
    description,
    price,
    location,
    type,
    status,
    possession_date,
    bedrooms,
    bathrooms,
    furnishing,
    floor_number,
    total_floors,
    balconies,
    flooring,
    power_backup,
    area_sqft,
    area_unit,
    land_area,
    land_area_unit,
    super_built_area,
    sublocality,
    city,
    state,
    project,
    is_published,
    features,
    images,
    land_zone,
    ideal_for,
    dimensions,
    road_width,
    road_width_unit,
    facing_direction,
    nearby_highlights,
    owner_contact_id,
    google_map_link,
    location_privacy,
    showcase_visibility,
    showcase_audience,
    rental_income,
    floor_tenancies,
    floor_plans,
    listing_source,
    // rental fields
    listing_type,
    rent_per_month,
    maintenance,
    advance,
    gst,
    // JV/JD deal terms
    jv_structure,
    owner_share_percent,
    builder_share_percent,
    goodwill_amount,
    // Built to Suit lease terms
    bts_lease_years,
    bts_lock_in_years,
    bts_escalation_percent,
    // Land/JV deal notes (internal only)
    ownership_status,
    land_use_zoning,
    legal_status,
    conversion_type,
    deal_remarks,
    notes,
    tags,
    documents,
    // locality coordinates (from the form's Places autocomplete pick)
    latitude,
    longitude,
    locality_place_id,
    locality_canonical,
    interested_contact_ids,
    allow_probable_duplicate,
  } = body;

  // Validation
  if (typeof title !== 'string' || title.trim().length === 0) {
    return NextResponse.json(
      { error: "'title' is required and must be a string" },
      { status: 400 }
    );
  }

  const VALID_LISTING_TYPES = ['Sale', 'Rent', 'JV/JD', 'Built to Suit'];
  const parsedListingType = VALID_LISTING_TYPES.includes(listing_type)
    ? listing_type
    : 'Sale';
  const isRentLike =
    parsedListingType === 'Rent' || parsedListingType === 'Built to Suit';
  let parsedPrice = price;
  if (isRentLike && (parsedPrice === undefined || parsedPrice === null)) {
    parsedPrice = rent_per_month || 0;
  }
  // JV/JD's project value is optional — a price band isn't always known upfront.
  if (
    parsedListingType === 'JV/JD' &&
    (parsedPrice === undefined || parsedPrice === null)
  ) {
    parsedPrice = 0;
  }

  if (typeof parsedPrice !== 'number' || parsedPrice < 0) {
    return NextResponse.json(
      { error: "'price' is required and must be a non-negative number" },
      { status: 400 }
    );
  }

  if (typeof location !== 'string' || location.trim().length === 0) {
    return NextResponse.json(
      { error: "'location' is required and must be a string" },
      { status: 400 }
    );
  }

  if (typeof type !== 'string' || type.trim().length === 0) {
    return NextResponse.json(
      { error: "'type' is required and must be a string" },
      { status: 400 }
    );
  }

  const validStatus =
    typeof status === 'string' && status.trim().length > 0
      ? status.trim()
      : 'Available';

  const insertData = {
    ...(options.id ? { id: options.id } : {}),
    account_id: ctx.accountId,
    user_id: ctx.userId,
    title: title.trim(),
    description: typeof description === 'string' ? description.trim() : null,
    price: parsedPrice,
    location: location.trim(),
    type: type.trim(),
    status: validStatus,
    bedrooms: toRoomCount(bedrooms),
    bathrooms: toRoomCount(bathrooms),
    furnishing:
      typeof furnishing === 'string' ? furnishing.trim() || null : null,
    possession_date: isoDateOrNull(possession_date),
    floor_number: typeof floor_number === 'number' ? floor_number : null,
    total_floors: typeof total_floors === 'number' ? total_floors : null,
    balconies: typeof balconies === 'number' ? balconies : null,
    flooring: typeof flooring === 'string' ? flooring.trim() || null : null,
    power_backup:
      typeof power_backup === 'string' ? power_backup.trim() || null : null,
    area_sqft: typeof area_sqft === 'number' ? area_sqft : null,
    area_unit: typeof area_unit === 'string' ? area_unit.trim() : 'Sq.Ft.',
    land_area: typeof land_area === 'number' ? land_area : null,
    land_area_unit:
      typeof land_area_unit === 'string' ? land_area_unit.trim() : 'Sq.Ft.',
    super_built_area:
      typeof super_built_area === 'number' ? super_built_area : null,
    sublocality: typeof sublocality === 'string' ? sublocality.trim() : null,
    city: typeof city === 'string' ? city.trim() : null,
    state: typeof state === 'string' ? state.trim() : null,
    project: typeof project === 'string' ? project.trim() : null,
    land_zone: typeof land_zone === 'string' ? land_zone.trim() : null,
    ideal_for: typeof ideal_for === 'string' ? ideal_for.trim() : null,
    ownership_status:
      typeof ownership_status === 'string'
        ? ownership_status.trim() || null
        : null,
    land_use_zoning:
      typeof land_use_zoning === 'string'
        ? land_use_zoning.trim() || null
        : null,
    legal_status:
      typeof legal_status === 'string' ? legal_status.trim() || null : null,
    conversion_type:
      typeof conversion_type === 'string'
        ? conversion_type.trim() || null
        : null,
    deal_remarks:
      typeof deal_remarks === 'string' ? deal_remarks.trim() || null : null,
    dimensions: typeof dimensions === 'string' ? dimensions.trim() : null,
    road_width: typeof road_width === 'number' ? road_width : null,
    road_width_unit:
      typeof road_width_unit === 'string' ? road_width_unit.trim() : 'Feet',
    facing_direction:
      typeof facing_direction === 'string' ? facing_direction.trim() : null,
    ...khataColumns(body),
    nearby_highlights: Array.isArray(nearby_highlights)
      ? nearby_highlights.filter((h) => typeof h === 'string')
      : [],
    owner_contact_id:
      typeof owner_contact_id === 'string' && owner_contact_id.trim().length > 0
        ? owner_contact_id.trim()
        : null,
    is_published: typeof is_published === 'boolean' ? is_published : false,
    features: Array.isArray(features)
      ? features.filter((f) => typeof f === 'string')
      : [],
    images: Array.isArray(images)
      ? images.filter((img) => typeof img === 'string')
      : [],
    documents: Array.isArray(documents)
      ? documents.filter((d) => typeof d === 'string')
      : [],
    google_map_link:
      typeof google_map_link === 'string' ? google_map_link.trim() : null,
    location_privacy:
      location_privacy === 'exact' || location_privacy === 'locality'
        ? location_privacy
        : null,
    showcase_visibility:
      showcase_visibility === 'teaser' || showcase_visibility === 'open'
        ? showcase_visibility
        : null,
    showcase_audience:
      showcase_audience === 'buyers_only' || showcase_audience === 'all'
        ? showcase_audience
        : null,
    rental_income: typeof rental_income === 'number' ? rental_income : null,
    // Derived here rather than trusted: a rental's price is its
    // monthly rent, so a client that divides one by the other stores a
    // 1200% yield. See src/lib/inventory/rental-yield.ts.
    roi: rentalYieldPercent(
      parsedListingType,
      parsedPrice,
      typeof rental_income === 'number' ? rental_income : null
    ),
    floor_tenancies: sanitizeFloorTenancies(floor_tenancies),
    floor_plans: sanitizeFloorPlans(floor_plans),
    listing_source: listing_source === 'agent' ? 'agent' : 'owner',
    listing_type: parsedListingType,
    rent_per_month: typeof rent_per_month === 'number' ? rent_per_month : null,
    maintenance: typeof maintenance === 'number' ? maintenance : null,
    advance: typeof advance === 'number' ? advance : null,
    gst: typeof gst === 'number' ? gst : null,
    jv_structure: ['Revenue Share', 'Area Share', 'Hybrid'].includes(
      jv_structure
    )
      ? jv_structure
      : null,
    owner_share_percent:
      typeof owner_share_percent === 'number' ? owner_share_percent : null,
    builder_share_percent:
      typeof builder_share_percent === 'number' ? builder_share_percent : null,
    goodwill_amount:
      typeof goodwill_amount === 'number' ? goodwill_amount : null,
    bts_lease_years:
      typeof bts_lease_years === 'number' ? bts_lease_years : null,
    bts_lock_in_years:
      typeof bts_lock_in_years === 'number' ? bts_lock_in_years : null,
    bts_escalation_percent:
      typeof bts_escalation_percent === 'number'
        ? bts_escalation_percent
        : null,
    notes: typeof notes === 'string' ? notes.trim() || null : null,
    tags: Array.isArray(tags)
      ? tags
          .filter((t) => typeof t === 'string' && t.trim().length > 0)
          .map((t) => t.trim())
      : [],
    latitude:
      typeof latitude === 'number' && Number.isFinite(latitude)
        ? latitude
        : null,
    longitude:
      typeof longitude === 'number' && Number.isFinite(longitude)
        ? longitude
        : null,
    locality_place_id:
      typeof locality_place_id === 'string'
        ? locality_place_id.trim() || null
        : null,
    geocode_attempted_at: null as string | null,
    locality_canonical:
      typeof locality_canonical === 'string'
        ? locality_canonical.trim() || null
        : null,
  };

  // A map pin is an exact point; coordinates derived from address text
  // are a guess that lands on the wrong same-named locality often
  // enough to matter. The pin therefore wins outright, including over
  // the locality centroid autocomplete supplies.
  if (insertData.google_map_link) {
    try {
      const pin = await resolveMapPin(insertData.google_map_link);
      insertData.google_map_link = pin.mapLink;
      if (pin.coordinates) {
        insertData.latitude = pin.coordinates.latitude;
        insertData.longitude = pin.coordinates.longitude;
      }
    } catch (pinErr) {
      console.warn(
        '[POST /api/properties] Map-pin coordinates failed:',
        pinErr
      );
    }
  }

  // Best-effort geocode when the location was typed rather than picked
  // from autocomplete (e.g. WhatsApp-intake listings) so radius search
  // covers these properties too. Never blocks the save on failure.
  if (
    insertData.latitude === null &&
    insertData.location &&
    hasGoogleMapsKey()
  ) {
    try {
      const geo = await geocodeAddress(
        [insertData.location, insertData.city, insertData.state]
          .filter(Boolean)
          .join(', ')
      );
      if (geo) {
        insertData.latitude = geo.latitude;
        insertData.longitude = geo.longitude;
        insertData.locality_place_id =
          insertData.locality_place_id || geo.place_id;
      } else {
        insertData.geocode_attempted_at = new Date().toISOString();
      }
    } catch (geoErr) {
      console.warn('[POST /api/properties] Geocode fallback failed:', geoErr);
    }
  }

  if (
    !allow_probable_duplicate &&
    insertData.latitude !== null &&
    insertData.longitude !== null
  ) {
    const { assessPropertyDuplicate } =
      await import('@/lib/inventory/property-duplicates');
    const box = boundingBox(insertData.latitude, insertData.longitude, 0.1);
    const { data: nearbyRows, error: nearbyError } = await ctx.supabase
      .from('properties')
      .select(
        'id, property_code, title, type, listing_type, project, area_sqft, land_area, price, floor_number, location, latitude, longitude'
      )
      .eq('account_id', ctx.accountId)
      .gte('latitude', box.minLat)
      .lte('latitude', box.maxLat)
      .gte('longitude', box.minLng)
      .lte('longitude', box.maxLng)
      .limit(20);

    if (nearbyError) {
      console.error(
        '[POST /api/properties] Duplicate candidate lookup failed:',
        nearbyError
      );
    } else {
      const candidates = (nearbyRows ?? [])
        .map((candidate) => {
          if (candidate.latitude == null || candidate.longitude == null)
            return null;
          const assessment = assessPropertyDuplicate(
            {
              ...insertData,
              latitude: insertData.latitude as number,
              longitude: insertData.longitude as number,
            },
            {
              ...candidate,
              latitude: Number(candidate.latitude),
              longitude: Number(candidate.longitude),
            }
          );
          return assessment ? { ...candidate, ...assessment } : null;
        })
        .filter(
          (candidate): candidate is NonNullable<typeof candidate> =>
            candidate !== null
        )
        .sort(
          (left, right) =>
            right.score - left.score ||
            left.distanceMeters - right.distanceMeters
        )
        .slice(0, 5);

      if (candidates.length > 0) {
        return NextResponse.json(
          {
            error: 'A nearby listing may already represent this property.',
            code: 'PROBABLE_PROPERTY_DUPLICATE',
            radiusMeters: 100,
            candidates,
          },
          { status: 409 }
        );
      }
    }
  }

  const { data: rawData, error: insertError } = await ctx.supabase
    .from('properties')
    .insert(insertData)
    .select('id')
    .single();

  if (insertError || !rawData) {
    const refused = contentPolicyMessage(insertError);
    if (refused) return NextResponse.json({ error: refused }, { status: 422 });
    console.error('[POST /api/properties] Insert error:', insertError);
    return NextResponse.json(
      { error: 'Failed to create property' },
      { status: 500 }
    );
  }

  if (interested_contact_ids !== undefined) {
    const interestedContactIds = Array.isArray(interested_contact_ids)
      ? interested_contact_ids
      : [];

    // Link the new ones
    if (interestedContactIds.length > 0) {
      const { data: linkedContacts } = await ctx.supabase
        .from('contacts')
        .update({ last_inquired_property_id: rawData.id })
        .in('id', interestedContactIds)
        .select('id');
      // The listing exists either way; an unlinked contact is a log
      // line rather than a failed creation.
      if (linkedContacts?.length !== interestedContactIds.length) {
        console.warn(
          '[api/properties] Interested contacts not all linked:',
          `${linkedContacts?.length ?? 0} of ${interestedContactIds.length}`
        );
      }
    }
  }

  // Fetch the final created property with relations
  const { data: finalData, error: fetchError } = await ctx.supabase
    .from('properties')
    .select(
      '*, owner:contacts!properties_owner_contact_id_fkey(name, phone, classification, name_tag), interested_contacts:contacts!contacts_last_inquired_property_id_fkey(id, name, phone, classification, name_tag)'
    )
    .eq('id', rawData.id)
    .eq('account_id', ctx.accountId)
    .single();

  if (fetchError || !finalData) {
    console.error('[POST /api/properties] Fetch final error:', fetchError);
    return NextResponse.json(
      { error: 'Failed to retrieve created property' },
      { status: 500 }
    );
  }

  after(() =>
    autoSyncPropertyCatalogIfNeeded(
      ctx.supabase,
      finalData.id,
      ctx.accountId
    ).catch((err) => {
      console.error('[POST /api/properties] Auto-sync background error:', err);
    })
  );

  // Keep the response fast while ensuring the match-and-alert work is
  // allowed to finish after this serverless request returns.
  after(async () => {
    try {
      const { generateMatchEventForProperty, radarAdminClient } =
        await import('@/lib/radar/engine');
      await generateMatchEventForProperty(
        radarAdminClient(),
        ctx.accountId,
        finalData.id
      );
    } catch (err) {
      console.error('[POST /api/properties] Radar background error:', err);
    }
  });

  return NextResponse.json(finalData, { status: 201 });
}
