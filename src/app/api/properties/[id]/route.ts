import { after, NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import {
  PROPERTY_CHANGED_CODE,
  PROPERTY_EDIT_VERSION_SELECT,
  propertyEditVersions,
} from '@/lib/inventory/edit-version';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import {
  autoSyncPropertyCatalogIfNeeded,
  catalogSyncPendingFields,
} from '@/lib/whatsapp/catalog-sync-helper';
import { geocodeAddress, hasGoogleMapsKey } from '@/lib/maps/google-places';
import { resolveMapPin } from '@/lib/maps/resolve-location';
import { STARRED_PROPERTY_CAP } from '@/lib/starred-properties';
import { sanitizeFloorTenancies } from '@/lib/inventory/floor-tenancies';
import { sanitizeFloorPlans } from '@/lib/inventory/floor-plans';
import {
  notifyBuyersOfPropertyStatus,
  shouldNotifyBuyersOfPropertyStatus,
} from '@/lib/whatsapp/sold-notification';
import { isoDateOrNull } from '@/lib/inventory/iso-date';
import {
  canViewExactLocation,
  maskPropertyForViewer,
  type LocationViewer,
} from '@/lib/inventory/location-guard';
import {
  applyGatingCustody,
  type PhotoCustodyRow,
} from '@/lib/inventory/gated-photos';
import { rentalYieldPercent } from '@/lib/inventory/rental-yield';
import { khataColumns } from '@/lib/inventory/e-khata-fields';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { dereferencedImages } from '@/lib/storage/image-cleanup';
import {
  listingFiles,
  queueFileDeletion,
} from '@/lib/storage/stored-file-deletion';
import type { Property } from '@/types';
import { toRoomCount } from '@/lib/inventory/room-count';
import { HELD_FILES_MESSAGE } from '@/lib/moderation/held-files';
import { contentPolicyMessage } from '@/lib/moderation/content-policy';

// GET /api/properties/[id]
// Returns a single property with full relations (owner + interested_contacts)
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireRole('viewer');
    const { id } = await params;

    if (!id) {
      return NextResponse.json(
        { error: 'Property ID is required' },
        { status: 400 }
      );
    }

    const { data, error } = await ctx.supabase
      .from('properties')
      .select(
        '*, owner:contacts!properties_owner_contact_id_fkey(name, phone, classification, name_tag), interested_contacts:contacts!contacts_last_inquired_property_id_fkey(id, name, phone, classification, name_tag)'
      )
      .eq('id', id)
      .eq('account_id', ctx.accountId)
      .maybeSingle();

    if (error) {
      console.error('[GET /api/properties/[id]] Select error:', error);
      return NextResponse.json(
        { error: 'Failed to fetch property' },
        { status: 500 }
      );
    }

    if (!data) {
      return NextResponse.json(
        { error: 'Property not found' },
        { status: 404 }
      );
    }

    return NextResponse.json(
      maskPropertyForViewer(data as unknown as Property, {
        role: ctx.role,
        userId: ctx.userId,
      })
    );
  } catch (err) {
    return toErrorResponse(err);
  }
}

function matchesOpenedVersion(
  expected: string,
  row: unknown,
  viewer: LocationViewer
): boolean {
  const seen = maskPropertyForViewer(row as Property, viewer);
  return (
    propertyEditVersions(row as Record<string, unknown>).includes(expected) ||
    propertyEditVersions(seen as unknown as Record<string, unknown>).includes(
      expected
    )
  );
}

// PUT /api/properties/[id]
// Updates an existing property listing
export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireRole('agent');

    // Rate limiting to prevent abuse
    const limit = await checkRateLimit(
      `agent:updateProperty:${ctx.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);

    const { id } = await params;
    if (!id) {
      return NextResponse.json(
        { error: 'Property ID is required' },
        { status: 400 }
      );
    }

    const body = await request.json().catch(() => null);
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
      seller_final_price,
      seller_final_price_per_sqft,
      sold_price,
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
      is_starred,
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
    } = body;

    // Validate only if passed
    const updateData: Record<string, unknown> = {};

    if (latitude !== undefined) {
      updateData.latitude =
        typeof latitude === 'number' && Number.isFinite(latitude)
          ? latitude
          : null;
    }
    if (longitude !== undefined) {
      updateData.longitude =
        typeof longitude === 'number' && Number.isFinite(longitude)
          ? longitude
          : null;
    }
    if (locality_place_id !== undefined) {
      updateData.locality_place_id =
        typeof locality_place_id === 'string'
          ? locality_place_id.trim() || null
          : null;
    }
    if (locality_canonical !== undefined) {
      updateData.locality_canonical =
        typeof locality_canonical === 'string'
          ? locality_canonical.trim() || null
          : null;
    }

    if (title !== undefined) {
      if (typeof title !== 'string' || title.trim().length === 0) {
        return NextResponse.json(
          { error: "'title' cannot be empty" },
          { status: 400 }
        );
      }
      updateData.title = title.trim();
    }

    if (price !== undefined) {
      if (typeof price !== 'number' || price < 0) {
        return NextResponse.json(
          { error: "'price' must be a non-negative number" },
          { status: 400 }
        );
      }
      updateData.price = price;
    }

    // What the seller will accept (migration 216) — internal, and never
    // in a public payload: PUBLIC_PROPERTY_FIELDS does not list it.
    // Stamped with when and how it was set so an agent can tell a figure
    // they typed from one a bot proposal wrote.
    const sellerPriceEdits = (
      [
        ['seller_final_price', seller_final_price],
        ['seller_final_price_per_sqft', seller_final_price_per_sqft],
      ] as const
    ).filter(([, value]) => value !== undefined);

    for (const [key, value] of sellerPriceEdits) {
      if (value !== null && (typeof value !== 'number' || value < 0)) {
        return NextResponse.json(
          { error: `'${key}' must be a non-negative number or null` },
          { status: 400 }
        );
      }
      updateData[key] = value;
    }

    // One stamp for the edit, not one per field: clearing the total
    // while setting a rate is still a manual decision made just now.
    if (sellerPriceEdits.length > 0) {
      const anySet = sellerPriceEdits.some(([, value]) => value !== null);
      updateData.seller_final_price_at = anySet
        ? new Date().toISOString()
        : null;
      updateData.seller_final_price_source = anySet ? 'manual' : null;
    }

    if (sold_price !== undefined) {
      // Optional final sale price (set while Sold; null clears it).
      if (
        sold_price !== null &&
        (typeof sold_price !== 'number' || sold_price < 0)
      ) {
        return NextResponse.json(
          { error: "'sold_price' must be a non-negative number or null" },
          { status: 400 }
        );
      }
      updateData.sold_price = sold_price;
    }

    if (location !== undefined) {
      if (typeof location !== 'string' || location.trim().length === 0) {
        return NextResponse.json(
          { error: "'location' cannot be empty" },
          { status: 400 }
        );
      }
      updateData.location = location.trim();
    }

    if (type !== undefined) {
      if (typeof type !== 'string' || type.trim().length === 0) {
        return NextResponse.json(
          { error: "'type' cannot be empty" },
          { status: 400 }
        );
      }
      updateData.type = type.trim();
    }

    if (status !== undefined) {
      if (typeof status !== 'string' || status.trim().length === 0) {
        return NextResponse.json(
          { error: "'status' cannot be empty" },
          { status: 400 }
        );
      }
      updateData.status = status.trim();
    }

    if (description !== undefined) {
      updateData.description =
        typeof description === 'string' ? description.trim() : null;
    }

    if (bedrooms !== undefined) {
      updateData.bedrooms = toRoomCount(bedrooms);
    }

    if (bathrooms !== undefined) {
      updateData.bathrooms = toRoomCount(bathrooms);
    }

    if (area_sqft !== undefined) {
      updateData.area_sqft = typeof area_sqft === 'number' ? area_sqft : null;
    }

    if (area_unit !== undefined) {
      updateData.area_unit =
        typeof area_unit === 'string' ? area_unit.trim() : 'Sq.Ft.';
    }

    if (land_area !== undefined) {
      updateData.land_area = typeof land_area === 'number' ? land_area : null;
    }

    if (land_area_unit !== undefined) {
      updateData.land_area_unit =
        typeof land_area_unit === 'string' ? land_area_unit.trim() : 'Sq.Ft.';
    }

    if (super_built_area !== undefined) {
      updateData.super_built_area =
        typeof super_built_area === 'number' ? super_built_area : null;
    }

    if (sublocality !== undefined) {
      updateData.sublocality =
        typeof sublocality === 'string' ? sublocality.trim() : null;
    }

    if (city !== undefined) {
      updateData.city = typeof city === 'string' ? city.trim() : null;
    }

    if (state !== undefined) {
      updateData.state = typeof state === 'string' ? state.trim() : null;
    }

    if (project !== undefined) {
      updateData.project = typeof project === 'string' ? project.trim() : null;
    }

    if (is_published !== undefined) {
      updateData.is_published =
        typeof is_published === 'boolean' ? is_published : false;
    }

    if (is_starred !== undefined) {
      const nextStarred = is_starred === true;
      if (nextStarred) {
        // Cap enforced server-side so racing clients can't exceed it.
        const { count } = await ctx.supabase
          .from('properties')
          .select('id', { count: 'exact', head: true })
          .eq('account_id', ctx.accountId)
          .eq('is_starred', true)
          .neq('id', id);
        if ((count ?? 0) >= STARRED_PROPERTY_CAP) {
          return NextResponse.json(
            {
              error: `You can star up to ${STARRED_PROPERTY_CAP} properties. Unstar one first.`,
            },
            { status: 400 }
          );
        }
      }
      updateData.is_starred = nextStarred;
    }

    if (features !== undefined) {
      updateData.features = Array.isArray(features)
        ? features.filter((f) => typeof f === 'string')
        : [];
    }

    if (images !== undefined) {
      updateData.images = Array.isArray(images)
        ? images.filter((img) => typeof img === 'string')
        : [];
    }

    if (documents !== undefined) {
      updateData.documents = Array.isArray(documents)
        ? documents.filter((d) => typeof d === 'string')
        : [];
    }

    if (land_zone !== undefined) {
      updateData.land_zone =
        typeof land_zone === 'string' ? land_zone.trim() : null;
    }

    if (ideal_for !== undefined) {
      updateData.ideal_for =
        typeof ideal_for === 'string' ? ideal_for.trim() : null;
    }

    if (ownership_status !== undefined) {
      updateData.ownership_status =
        typeof ownership_status === 'string'
          ? ownership_status.trim() || null
          : null;
    }

    if (land_use_zoning !== undefined) {
      updateData.land_use_zoning =
        typeof land_use_zoning === 'string'
          ? land_use_zoning.trim() || null
          : null;
    }

    if (legal_status !== undefined) {
      updateData.legal_status =
        typeof legal_status === 'string' ? legal_status.trim() || null : null;
    }

    if (conversion_type !== undefined) {
      updateData.conversion_type =
        typeof conversion_type === 'string'
          ? conversion_type.trim() || null
          : null;
    }

    if (deal_remarks !== undefined) {
      updateData.deal_remarks =
        typeof deal_remarks === 'string' ? deal_remarks.trim() || null : null;
    }

    if (dimensions !== undefined) {
      updateData.dimensions =
        typeof dimensions === 'string' ? dimensions.trim() : null;
    }

    if (road_width !== undefined) {
      updateData.road_width =
        typeof road_width === 'number' ? road_width : null;
    }

    if (road_width_unit !== undefined) {
      updateData.road_width_unit =
        typeof road_width_unit === 'string' ? road_width_unit.trim() : 'Feet';
    }

    if (facing_direction !== undefined) {
      updateData.facing_direction =
        typeof facing_direction === 'string' ? facing_direction.trim() : null;
    }

    Object.assign(updateData, khataColumns(body));

    if (furnishing !== undefined) {
      updateData.furnishing =
        typeof furnishing === 'string' ? furnishing.trim() || null : null;
    }

    if (possession_date !== undefined) {
      updateData.possession_date = isoDateOrNull(possession_date);
    }

    if (floor_number !== undefined) {
      updateData.floor_number =
        typeof floor_number === 'number' ? floor_number : null;
    }

    if (total_floors !== undefined) {
      updateData.total_floors =
        typeof total_floors === 'number' ? total_floors : null;
    }

    if (balconies !== undefined) {
      updateData.balconies = typeof balconies === 'number' ? balconies : null;
    }

    if (flooring !== undefined) {
      updateData.flooring =
        typeof flooring === 'string' ? flooring.trim() || null : null;
    }

    if (power_backup !== undefined) {
      updateData.power_backup =
        typeof power_backup === 'string' ? power_backup.trim() || null : null;
    }

    if (nearby_highlights !== undefined) {
      updateData.nearby_highlights = Array.isArray(nearby_highlights)
        ? nearby_highlights.filter((h) => typeof h === 'string')
        : [];
    }

    if (tags !== undefined) {
      updateData.tags = Array.isArray(tags)
        ? tags
            .filter((t) => typeof t === 'string' && t.trim().length > 0)
            .map((t) => t.trim())
        : [];
    }

    if (owner_contact_id !== undefined) {
      updateData.owner_contact_id =
        typeof owner_contact_id === 'string' &&
        owner_contact_id.trim().length > 0
          ? owner_contact_id.trim()
          : null;
    }

    if (google_map_link !== undefined) {
      updateData.google_map_link =
        typeof google_map_link === 'string' ? google_map_link.trim() : null;
    }
    if (location_privacy !== undefined) {
      updateData.location_privacy =
        location_privacy === 'exact' || location_privacy === 'locality'
          ? location_privacy
          : null;
    }
    if (showcase_visibility !== undefined) {
      updateData.showcase_visibility =
        showcase_visibility === 'teaser' || showcase_visibility === 'open'
          ? showcase_visibility
          : null;
    }
    if (showcase_audience !== undefined) {
      updateData.showcase_audience =
        showcase_audience === 'buyers_only' || showcase_audience === 'all'
          ? showcase_audience
          : null;
    }

    if (rental_income !== undefined) {
      updateData.rental_income =
        typeof rental_income === 'number' ? rental_income : null;
    }

    if (floor_plans !== undefined) {
      updateData.floor_plans = sanitizeFloorPlans(floor_plans);
    }
    if (floor_tenancies !== undefined) {
      updateData.floor_tenancies = sanitizeFloorTenancies(floor_tenancies);
    }

    if (listing_source !== undefined) {
      updateData.listing_source =
        listing_source === 'agent' ? 'agent' : 'owner';
    }

    const VALID_LISTING_TYPES = ['Sale', 'Rent', 'JV/JD', 'Built to Suit'];
    if (listing_type !== undefined) {
      updateData.listing_type = VALID_LISTING_TYPES.includes(listing_type)
        ? listing_type
        : 'Sale';
    }

    if (rent_per_month !== undefined) {
      updateData.rent_per_month =
        typeof rent_per_month === 'number' ? rent_per_month : null;
    }

    if (maintenance !== undefined) {
      updateData.maintenance =
        typeof maintenance === 'number' ? maintenance : null;
    }

    if (advance !== undefined) {
      updateData.advance = typeof advance === 'number' ? advance : null;
    }

    if (gst !== undefined) {
      updateData.gst = typeof gst === 'number' ? gst : null;
    }

    if (jv_structure !== undefined) {
      updateData.jv_structure = [
        'Revenue Share',
        'Area Share',
        'Hybrid',
      ].includes(jv_structure)
        ? jv_structure
        : null;
    }

    if (owner_share_percent !== undefined) {
      updateData.owner_share_percent =
        typeof owner_share_percent === 'number' ? owner_share_percent : null;
    }

    if (builder_share_percent !== undefined) {
      updateData.builder_share_percent =
        typeof builder_share_percent === 'number'
          ? builder_share_percent
          : null;
    }

    if (goodwill_amount !== undefined) {
      updateData.goodwill_amount =
        typeof goodwill_amount === 'number' ? goodwill_amount : null;
    }

    if (bts_lease_years !== undefined) {
      updateData.bts_lease_years =
        typeof bts_lease_years === 'number' ? bts_lease_years : null;
    }

    if (bts_lock_in_years !== undefined) {
      updateData.bts_lock_in_years =
        typeof bts_lock_in_years === 'number' ? bts_lock_in_years : null;
    }

    if (bts_escalation_percent !== undefined) {
      updateData.bts_escalation_percent =
        typeof bts_escalation_percent === 'number'
          ? bts_escalation_percent
          : null;
    }

    if (notes !== undefined) {
      updateData.notes =
        typeof notes === 'string' ? notes.trim() || null : null;
    }

    // Verify it exists in this account before updating (defensive check)
    const { data: existing, error: findError } = await ctx.supabase
      .from('properties')
      .select(
        `id, user_id, updated_at, location_privacy, private_images, gated_locked_images, moderation_hold_at, rental_income, ${PROPERTY_EDIT_VERSION_SELECT}` as const
      )
      .eq('id', id)
      .eq('account_id', ctx.accountId)
      .maybeSingle();

    if (findError) {
      console.error('[PUT /api/properties/[id]] Find error:', findError);
      return NextResponse.json(
        { error: 'Error checking property existence' },
        { status: 500 }
      );
    }

    if (!existing) {
      return NextResponse.json(
        { error: 'Property not found or access denied' },
        { status: 404 }
      );
    }

    const expectedVersion =
      typeof body.expected_version === 'string' ? body.expected_version : null;
    const viewer = { role: ctx.role, userId: ctx.userId };
    const propertyChanged = () =>
      NextResponse.json(
        {
          error:
            'This listing was changed after you opened it. Saving now would replace those changes.',
          code: PROPERTY_CHANGED_CODE,
        },
        { status: 409 }
      );
    if (
      expectedVersion !== null &&
      !matchesOpenedVersion(expectedVersion, existing, viewer)
    ) {
      return propertyChanged();
    }

    // Derived from the row this update leaves behind, never from the
    // client — and recomputed on every update, so a sale that becomes a
    // rental loses the yield it used to have rather than keeping a
    // figure its new price cannot support. See
    // src/lib/inventory/rental-yield.ts.
    {
      const prior = existing as {
        listing_type?: string | null;
        price?: number | null;
        rental_income?: number | null;
      };
      // `in` rather than `??`: this update may be clearing rental_income
      // to null, which is not the same as leaving it alone.
      const settled = <T>(key: string, fallback: T): T =>
        key in updateData ? (updateData[key] as T) : fallback;
      updateData.roi = rentalYieldPercent(
        settled('listing_type', prior.listing_type ?? null),
        settled('price', prior.price ?? null),
        settled('rental_income', prior.rental_income ?? null)
      );
    }

    // A caller who cannot see the exact location received a masked row
    // in their edit form — writing its location fields back would corrupt
    // the address with the locality label (or let them flip the guard).
    if (
      !canViewExactLocation(
        { role: ctx.role, userId: ctx.userId },
        existing as {
          type: string;
          user_id: string | null;
          location_privacy?: string | null;
        }
      )
    ) {
      delete updateData.location;
      delete updateData.google_map_link;
      delete updateData.latitude;
      delete updateData.longitude;
      delete updateData.locality_place_id;
      delete updateData.locality_canonical;
      delete updateData.location_privacy;
      // Same reasoning for the page gate: a viewer who cannot see this
      // listing's location must not be able to un-gate its public page.
      delete updateData.showcase_visibility;
      delete updateData.showcase_audience;
    }

    // Flipping the confidential switch moves the photos, it does not
    // merely hide them. A public-bucket photo resolves to a CDN URL that
    // nothing of ours can watermark, expire or recall, so leaving them
    // there would mean an approved viewer keeps working links forever —
    // the opposite of what the switch promises. See
    // src/lib/inventory/gated-photos.ts.
    //
    // Runs before the write so the arrays and the objects land in one
    // update; a storage failure narrows the plan rather than failing the
    // save, and re-saving retries the stragglers. The photos moved are the
    // ones this save leaves on the listing, so one added or removed along
    // with the switch is honoured.
    let photosMoved = false;
    if (updateData.showcase_visibility !== undefined) {
      const wasGated =
        (existing as { showcase_visibility?: string | null })
          .showcase_visibility === 'teaser';
      const willGate = updateData.showcase_visibility === 'teaser';
      if (wasGated !== willGate) {
        if (existing.moderation_hold_at) {
          return NextResponse.json(
            { error: HELD_FILES_MESSAGE },
            { status: 409 }
          );
        }
        const photoRow = existing as PhotoCustodyRow;
        try {
          const custodyUpdate = await applyGatingCustody(
            supabaseAdmin(),
            ctx.accountId,
            {
              ...photoRow,
              images: (updateData.images as string[]) ?? photoRow.images,
            },
            willGate ? 'lock' : 'unlock'
          );
          if (custodyUpdate) {
            Object.assign(updateData, custodyUpdate);
            photosMoved = true;
          }
        } catch (custodyErr) {
          console.error(
            '[PUT /api/properties/[id]] Photo custody failed:',
            custodyErr
          );
          return NextResponse.json(
            {
              error:
                "Could not move this listing's photos. The confidentiality setting was not changed — please retry.",
            },
            { status: 500 }
          );
        }
      }
    }

    // The pin wins over address-derived coordinates (see POST) whenever
    // this update sets a map link — including when it only re-saves the
    // link the property already had.
    if (
      typeof updateData.google_map_link === 'string' &&
      updateData.google_map_link
    ) {
      try {
        const pin = await resolveMapPin(updateData.google_map_link);
        updateData.google_map_link = pin.mapLink;
        if (pin.coordinates) {
          updateData.latitude = pin.coordinates.latitude;
          updateData.longitude = pin.coordinates.longitude;
        }
      } catch (pinErr) {
        console.warn(
          '[PUT /api/properties/[id]] Map-pin coordinates failed:',
          pinErr
        );
      }
    }

    // An edited address is a new address: lift the self-heal cooldown so a
    // corrected city or state gets another geocode. The fallback below
    // re-stamps it when the full address is a definitive miss.
    if (
      'location' in updateData ||
      'city' in updateData ||
      'state' in updateData
    ) {
      updateData.geocode_attempted_at = null;
    }

    // Best-effort geocode when the location text changed but this update
    // carries no coordinates (typed edit, WhatsApp-intake correction, etc.)
    // so radius search keeps covering the property. Never blocks the save.
    if (
      typeof updateData.location === 'string' &&
      updateData.latitude == null &&
      updateData.longitude == null &&
      hasGoogleMapsKey()
    ) {
      try {
        const geo = await geocodeAddress(
          [updateData.location, updateData.city, updateData.state]
            .filter((v): v is string => typeof v === 'string' && v.length > 0)
            .join(', ')
        );
        if (geo) {
          updateData.latitude = geo.latitude;
          updateData.longitude = geo.longitude;
          if (updateData.locality_place_id === undefined) {
            updateData.locality_place_id = geo.place_id;
          }
        } else {
          updateData.geocode_attempted_at = new Date().toISOString();
        }
      } catch (geoErr) {
        console.warn(
          '[PUT /api/properties/[id]] Geocode fallback failed:',
          geoErr
        );
      }
    }

    Object.assign(
      updateData,
      await catalogSyncPendingFields(ctx.supabase, ctx.accountId)
    );

    // With a version to honour, the write is pinned to the row that was
    // checked: updated_at moves on every write, so an edit landing between
    // the check and this update matches no row. A background write moves it
    // too, so the row is read again and the update retried while the edited
    // fields still match what the form opened with.
    //
    // Not when this save has already moved the listing's photos between
    // buckets: refusing the write then would leave the row naming paths
    // that no longer exist, which is worse than the narrow race.
    let guardAt =
      expectedVersion !== null && !photosMoved
        ? ((existing as { updated_at?: string | null }).updated_at ?? null)
        : null;
    let updated: { id: string }[] | null = null;
    let updateError: unknown = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      const result = guardAt
        ? await ctx.supabase
            .from('properties')
            .update(updateData)
            .eq('id', id)
            .eq('account_id', ctx.accountId)
            .eq('updated_at', guardAt)
            .select('id')
        : await ctx.supabase
            .from('properties')
            .update(updateData)
            .eq('id', id)
            .eq('account_id', ctx.accountId)
            .select('id');
      updated = result.data;
      updateError = result.error;
      if (updateError || updated?.length || !guardAt) break;

      const { data: current } = await ctx.supabase
        .from('properties')
        .select(
          `user_id, updated_at, location_privacy, ${PROPERTY_EDIT_VERSION_SELECT}` as const
        )
        .eq('id', id)
        .eq('account_id', ctx.accountId)
        .maybeSingle();
      if (!current) break;
      if (!matchesOpenedVersion(expectedVersion as string, current, viewer)) {
        return propertyChanged();
      }
      guardAt = (current as { updated_at?: string | null }).updated_at ?? null;
      if (!guardAt) break;
    }

    if (!updateError && !updated?.length) {
      if (guardAt) return propertyChanged();
      return NextResponse.json(
        { error: 'Property not found' },
        { status: 404 }
      );
    }

    if (updateError) {
      console.error('[PUT /api/properties/[id]] Update error:', updateError);
      return NextResponse.json(
        {
          error:
            contentPolicyMessage(updateError) ?? 'Failed to update property',
        },
        { status: contentPolicyMessage(updateError) ? 422 : 500 }
      );
    }

    if (interested_contact_ids !== undefined) {
      const interestedContactIds = Array.isArray(interested_contact_ids)
        ? interested_contact_ids
        : [];

      // Clear contacts that were pointing to this property but are not in the new checked list
      const { data: previouslyLinked } = await ctx.supabase
        .from('contacts')
        .select('id')
        .eq('last_inquired_property_id', id);

      if (previouslyLinked) {
        const previouslyLinkedIds = previouslyLinked.map((c) => c.id);
        const toRemove = previouslyLinkedIds.filter(
          (id) => !interestedContactIds.includes(id)
        );

        if (toRemove.length > 0) {
          await ctx.supabase
            .from('contacts')
            // Detaching contacts whose interest was removed; the listing
            // is already saved and a contact that has since gone needs no
            // detaching.
            // eslint-disable-next-line convoreal/supabase-write-guard
            .update({ last_inquired_property_id: null })
            .in('id', toRemove);
        }
      }

      // Link the new ones
      if (interestedContactIds.length > 0) {
        const { data: linkedContacts } = await ctx.supabase
          .from('contacts')
          .update({ last_inquired_property_id: id })
          .in('id', interestedContactIds)
          .select('id');
        if (linkedContacts?.length !== interestedContactIds.length) {
          console.warn(
            '[PUT /api/properties/[id]] Interested contacts not all linked:',
            `${linkedContacts?.length ?? 0} of ${interestedContactIds.length}`
          );
        }
      }
    }

    // Fetch the updated property with relations
    const { data: finalData, error: fetchErr } = await ctx.supabase
      .from('properties')
      .select(
        '*, owner:contacts!properties_owner_contact_id_fkey(name, phone, classification, name_tag), interested_contacts:contacts!contacts_last_inquired_property_id_fkey(id, name, phone, classification, name_tag)'
      )
      .eq('id', id)
      .eq('account_id', ctx.accountId)
      .single();

    if (fetchErr || !finalData) {
      console.error('[PUT /api/properties/[id]] Fetch final error:', fetchErr);
      return NextResponse.json(
        { error: 'Failed to retrieve updated property' },
        { status: 500 }
      );
    }

    after(() =>
      autoSyncPropertyCatalogIfNeeded(
        ctx.supabase,
        finalData.id,
        ctx.accountId
      ).catch((err) => {
        console.error(
          '[PUT /api/properties/[id]] Auto-sync background error:',
          err
        );
      })
    );

    // Tell everyone who showed interest or received the listing when its
    // buyer-visible lifecycle status changes. Internal moderation states
    // deliberately stay private.
    if (
      shouldNotifyBuyersOfPropertyStatus(existing.status, updateData.status)
    ) {
      notifyBuyersOfPropertyStatus(ctx.accountId, id, updateData.status).catch(
        (err) => {
          console.error(
            '[PUT /api/properties/[id]] Property status notification background error:',
            err
          );
        }
      );
    }

    return NextResponse.json(finalData);
  } catch (err) {
    return toErrorResponse(err);
  }
}

// DELETE /api/properties/[id]
// Deletes a property listing
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireRole('agent');

    // Rate limiting to prevent abuse
    const limit = await checkRateLimit(
      `agent:deleteProperty:${ctx.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);

    const { id } = await params;
    if (!id) {
      return NextResponse.json(
        { error: 'Property ID is required' },
        { status: 400 }
      );
    }

    // Verify it exists in this account before deleting (defensive check)
    const { data: existing, error: findError } = await ctx.supabase
      .from('properties')
      .select(
        'id, images, private_images, gated_locked_images, video_url, documents, floor_plans, floor_tenancies, images_cleanup_state, moderation_held_files'
      )
      .eq('id', id)
      .eq('account_id', ctx.accountId)
      .maybeSingle();

    if (findError) {
      console.error('[DELETE /api/properties/[id]] Find error:', findError);
      return NextResponse.json(
        { error: 'Error checking property existence' },
        { status: 500 }
      );
    }

    if (!existing) {
      return NextResponse.json(
        { error: 'Property not found or access denied' },
        { status: 404 }
      );
    }

    const cleanedUpImages =
      existing.images_cleanup_state === 'dereferenced'
        ? await dereferencedImages(supabaseAdmin(), ctx.accountId, id)
        : [];
    if (!cleanedUpImages) {
      return NextResponse.json(
        { error: 'Failed to delete property' },
        { status: 500 }
      );
    }

    const { data, error } = await ctx.supabase
      .from('properties')
      .delete()
      .eq('id', id)
      .eq('account_id', ctx.accountId)
      .select('id');

    if (error) {
      console.error('[DELETE /api/properties/[id]] Delete error:', error);
      return NextResponse.json(
        { error: 'Failed to delete property' },
        { status: 500 }
      );
    }

    if (!data?.length) {
      return NextResponse.json(
        { error: 'Property not found' },
        { status: 404 }
      );
    }

    await queueFileDeletion(supabaseAdmin(), ctx.accountId, [
      ...listingFiles(existing),
      ...cleanedUpImages,
    ]);

    return new NextResponse(null, { status: 204 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
