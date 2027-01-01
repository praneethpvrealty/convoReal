export const PROPERTY_SEARCH_PATH = '/api/properties/search';

const MAX_PARAMS = 60;

export interface PropertyListRequest {
  path: string;
  init: {
    method?: 'POST';
    headers: Record<string, string>;
    body?: string;
  };
}

/**
 * The request for one page of listings. A near search goes in the body of
 * a POST, because a URL is what request logs keep; every other list stays
 * a GET.
 */
export function propertyListRequest(
  params: URLSearchParams,
  headers: Record<string, string> = {}
): PropertyListRequest {
  if (!params.has('near_lat') && !params.has('near_lng')) {
    return { path: `/api/properties?${params.toString()}`, init: { headers } };
  }
  const fields: Record<string, string | string[]> = {};
  params.forEach((value, name) => {
    const held = fields[name];
    fields[name] = held === undefined ? value : [held, value].flat();
  });
  return {
    path: PROPERTY_SEARCH_PATH,
    init: {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ params: fields }),
    },
  };
}

function isCoordinate(value: string | null, limit: number): boolean {
  if (!value?.trim()) return false;
  const number = Number(value);
  return Number.isFinite(number) && Math.abs(number) <= limit;
}

/** The body back as list params, or null when it is not a near search. */
export function nearSearchParams(body: unknown): URLSearchParams | null {
  const fields = (body as { params?: unknown } | null)?.params;
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) {
    return null;
  }
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(fields)) {
    const values: unknown[] = Array.isArray(value) ? value : [value];
    if (!values.every((item) => typeof item === 'string')) return null;
    for (const item of values) params.append(name, item as string);
  }
  if ([...params.keys()].length > MAX_PARAMS) return null;
  return isCoordinate(params.get('near_lat'), 90) &&
    isCoordinate(params.get('near_lng'), 180)
    ? params
    : null;
}

function isDevicePosition(part: unknown): boolean {
  if (typeof part === 'string') {
    if (!part.includes('near_lat=')) return false;
    const params = new URLSearchParams(part);
    return params.has('near_lat') && !params.get('near_place_id');
  }
  if (!part || typeof part !== 'object') return false;
  const { latitude, longitude, place_id } = part as Record<string, unknown>;
  return (
    typeof latitude === 'number' && typeof longitude === 'number' && !place_id
  );
}

/**
 * True for a query keyed by the device's own position rather than a picked
 * place. Its rows carry distances from that position, so neither the key
 * nor the result belongs in a cache that is written to the device.
 */
export function holdsDevicePosition(queryKey: readonly unknown[]): boolean {
  return queryKey.some(isDevicePosition);
}
