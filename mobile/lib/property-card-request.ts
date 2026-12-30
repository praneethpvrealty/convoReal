import {
  holdsDevicePosition,
  propertyListRequest,
} from '@shared/lib/inventory/near-search-request';

export const INVENTORY_SYNC_HEADER = 'x-inventory-sync';

export interface ListRequest {
  path: string;
  init: ReturnType<typeof propertyListRequest>['init'] & { readOnly?: true };
}

export function listRequest(
  params: URLSearchParams,
  headers?: Record<string, string>
): ListRequest {
  const { path, init } = propertyListRequest(params, headers);
  return { path, init: init.method ? { ...init, readOnly: true } : init };
}

/**
 * The list and map ask for card columns only, and tell the route this
 * client runs the source-inventory sync itself, so the list is never
 * followed by a second sync on the server.
 */
export function cardListRequest(params: URLSearchParams): ListRequest {
  const next = new URLSearchParams(params);
  next.set('fields', 'card');
  return listRequest(next, { [INVENTORY_SYNC_HEADER]: 'client' });
}

const NEAR_ME_CACHE_MS = 5 * 60 * 1000;

/** A search around the device's own position leaves memory soon after the
 *  screen moves on, instead of staying for the week other lists do. */
export function nearSearchCacheOptions(anchor: unknown): { gcTime?: number } {
  return holdsDevicePosition([anchor]) ? { gcTime: NEAR_ME_CACHE_MS } : {};
}

export function syncImportedListings(body: unknown): boolean {
  const data =
    body && typeof body === 'object'
      ? (body as { data?: { imported?: unknown } }).data
      : null;
  return Number(data?.imported) > 0;
}
