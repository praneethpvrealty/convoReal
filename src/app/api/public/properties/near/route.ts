import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import {
  AGENT_VIEW_AUDIENCE_FILTER,
  isAgentViewMode,
} from '@/lib/inventory/showcase-visibility';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { randomUUID } from 'node:crypto';
import {
  hasGoogleMapsKey,
  placeDetails,
  placesAutocomplete,
  type PlaceSuggestion,
} from '@/lib/maps/google-places';
import { cachedLookup } from '@/lib/maps/lookup-cache';
import {
  dominantCity,
  geocodeQuery,
  inventoryCentre,
  rankNearbyListings,
  type NearbyCandidate,
  type NearbyCentre,
} from '@/lib/showcase/nearby-search';
import { archivedWorkspaceResponse } from '@/lib/showcase/archived-workspace';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PLACE_BIAS_RADIUS_KM = 30;
type ResolvedCentre = NearbyCentre & { label: string };

function clientIp(request: Request): string {
  const xff = request.headers.get('x-forwarded-for');
  if (xff) return xff.split(',')[0].trim();
  return request.headers.get('x-real-ip')?.trim() || 'unknown';
}

async function resolvePlace(
  texts: string[],
  bias: NearbyCentre | null
): Promise<ResolvedCentre | null> {
  const session = randomUUID();
  const options = {
    regionsOnly: true,
    bias: bias ? { ...bias, radiusKm: PLACE_BIAS_RADIUS_KM } : undefined,
  };
  let first: PlaceSuggestion | undefined;
  for (const text of texts) {
    [first] = await placesAutocomplete(text, session, options);
    if (first) break;
  }
  if (!first) {
    console.warn('[GET /api/public/properties/near] no area matched', {
      texts,
    });
    return null;
  }
  const place = await placeDetails(first.place_id, session);
  return {
    latitude: place.latitude,
    longitude: place.longitude,
    label: place.name || first.main_text,
  };
}

async function cachedPlace(
  texts: string[],
  bias: NearbyCentre | null
): Promise<ResolvedCentre | null> {
  const key = [
    texts.join('~').toLocaleLowerCase(),
    bias ? `${bias.latitude.toFixed(1)},${bias.longitude.toFixed(1)}` : '',
  ].join('|');
  try {
    return await cachedLookup<ResolvedCentre>('near-place', key, () =>
      resolvePlace(texts, bias)
    );
  } catch (err) {
    console.warn('[GET /api/public/properties/near] place lookup failed', {
      texts,
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const accountId = searchParams.get('account_id')?.trim() || '';
  const query = searchParams.get('q')?.trim().replace(/\s+/g, ' ') || '';
  const agentView = isAgentViewMode(searchParams.get('mode'));

  if (!UUID.test(accountId)) {
    return NextResponse.json(
      { error: 'A valid account_id is required' },
      { status: 400 }
    );
  }
  if (query.length < 3 || query.length > 80) {
    return NextResponse.json(
      { error: 'Search for a place between 3 and 80 characters' },
      { status: 400 }
    );
  }

  const ipLimit = await checkRateLimit(
    `public-near:ip:${clientIp(request)}`,
    RATE_LIMITS.publicNearSearch
  );
  if (!ipLimit.success) return rateLimitResponse(ipLimit);

  const accountLimit = await checkRateLimit(
    `public-near:account:${accountId}`,
    RATE_LIMITS.publicNearSearchAccountDaily
  );
  if (!accountLimit.success) return rateLimitResponse(accountLimit);

  const archived = await archivedWorkspaceResponse(supabaseAdmin(), accountId);
  if (archived) return archived;

  let listingQuery = supabaseAdmin()
    .from('properties')
    .select(
      'id, latitude, longitude, city, locality_canonical, sublocality, location, project, title'
    )
    .eq('account_id', accountId)
    .eq('is_published', true)
    .eq('status', 'Available');
  if (agentView) listingQuery = listingQuery.or(AGENT_VIEW_AUDIENCE_FILTER);
  const { data, error } = await listingQuery;

  if (error) {
    console.error('[GET /api/public/properties/near] select error:', error);
    return NextResponse.json(
      { error: 'Failed to search nearby listings' },
      { status: 500 }
    );
  }

  const rows = (data || []) as NearbyCandidate[];
  const place =
    rows.length > 0 && hasGoogleMapsKey()
      ? await cachedPlace(
          [...new Set([query, geocodeQuery(query, dominantCity(rows))])],
          inventoryCentre(rows)
        )
      : null;
  const label = place?.label || query;

  return NextResponse.json({
    data: {
      label,
      results: rankNearbyListings(rows, place, [...new Set([label, query])]),
    },
  });
}
