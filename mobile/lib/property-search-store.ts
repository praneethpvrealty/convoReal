import { create } from 'zustand';

import {
  EMPTY_PROPERTY_FILTERS,
  type PropertyFilters,
} from './property-filters';
import type { PickedLocality } from './types';

export type ListingFilter = 'All' | 'Sale' | 'Rent' | 'JV/JD' | 'Built to Suit';

export const DEFAULT_LOCALITY_RADIUS_KM = 10;

/**
 * A near-search anchor: either a picked locality (autocomplete) or the
 * device's GPS fix ("Near me"). Feeds /api/properties `near_*` params.
 */
export interface NearAnchor {
  latitude: number;
  longitude: number;
  /** Human label shown in the chip ("Near me" or the locality name). */
  label: string;
  /** Google place_id — present for locality picks, absent for GPS. */
  place_id?: string;
  radiusKm: number;
}

interface PropertySearchState {
  search: string;
  listing: ListingFilter;
  near: NearAnchor | null;
  locations: string[];
  /** Off by default: results are Available-only until the chip widens them. */
  includeUnavailable: boolean;
  /** Type, status, source, showcase, price band and sort — everything
   *  behind the Filters chip. */
  filters: PropertyFilters;
  setSearch: (v: string) => void;
  /** Replaces the whole query, as a link that promises a full list must. */
  openSearch: (v: string) => void;
  setListing: (v: ListingFilter) => void;
  setNear: (v: NearAnchor | null) => void;
  addLocation: (label: string) => void;
  removeLocation: (label: string) => void;
  setRadius: (km: number) => void;
  setIncludeUnavailable: (v: boolean) => void;
  setFilters: (v: PropertyFilters) => void;
}

const EMPTY_SEARCH = {
  search: '',
  listing: 'All' as ListingFilter,
  near: null,
  locations: [],
  includeUnavailable: true,
  filters: EMPTY_PROPERTY_FILTERS,
};

/**
 * Shared between the Properties list and the map screen so both render
 * the same result set (and share one React Query cache entry).
 */
export const usePropertySearch = create<PropertySearchState>((set) => ({
  ...EMPTY_SEARCH,
  setSearch: (search) => set({ search }),
  openSearch: (search) => set({ ...EMPTY_SEARCH, search }),
  setListing: (listing) => set({ listing }),
  setNear: (near) => set(near ? { near, locations: [] } : { near: null }),
  addLocation: (label) =>
    set((state) => {
      const trimmed = label.trim();
      if (
        !trimmed ||
        state.locations.some(
          (item) => item.toLowerCase() === trimmed.toLowerCase()
        )
      ) {
        return {};
      }
      return { locations: [...state.locations, trimmed], near: null };
    }),
  removeLocation: (label) =>
    set((state) => ({
      locations: state.locations.filter((item) => item !== label),
    })),
  setRadius: (radiusKm) =>
    set((s) => (s.near ? { near: { ...s.near, radiusKm } } : {})),
  setIncludeUnavailable: (includeUnavailable) => set({ includeUnavailable }),
  setFilters: (filters) => set({ filters }),
}));

export function nearFromLocality(
  pick: PickedLocality,
  radiusKm = DEFAULT_LOCALITY_RADIUS_KM
): NearAnchor {
  return {
    latitude: pick.latitude,
    longitude: pick.longitude,
    label: pick.label,
    place_id: pick.place_id,
    radiusKm,
  };
}
