import { QueryClient } from '@tanstack/react-query';
import { persistQueryClient } from '@tanstack/react-query-persist-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const storage = vi.hoisted(() => new Map<string, string>());

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => storage.get(key) ?? null,
    setItem: async (key: string, value: string) => void storage.set(key, value),
    removeItem: async (key: string) => void storage.delete(key),
  },
}));
vi.mock('react-native', () => ({
  AppState: { addEventListener: () => ({ remove: () => {} }) },
  Platform: { OS: 'ios' },
}));

import { nearSearchCacheOptions } from './property-card-request';
import { asyncStoragePersister, keepsOffline, queryCacheBuster } from './query';

const KEY = 'convoreal-query-cache';
const position = { latitude: 12.34, longitude: 56.78, label: 'Near me' };
const place = { ...position, label: 'Testnagar', place_id: 'place-1' };
const rows = { data: [{ id: 'a', distance_km: 1.4 }] };

function persist(client: QueryClient, keep = keepsOffline) {
  return persistQueryClient({
    queryClient: client,
    persister: asyncStoragePersister,
    buster: queryCacheBuster,
    dehydrateOptions: { shouldDehydrateQuery: keep },
  });
}

const settle = () => vi.advanceTimersByTimeAsync(2_000);
const savedKeys = () =>
  JSON.parse(storage.get(KEY)!).clientState.queries.map(
    (query: { queryKey: unknown[] }) => query.queryKey
  );

describe('[PRP-105] the phone does not store a Near me search', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    storage.clear();
  });
  afterEach(() => vi.useRealTimers());

  it('writes other searches, and neither the position nor the distances from it', async () => {
    const client = new QueryClient();
    const [stop] = persist(client);
    await settle();
    client.setQueryData(['properties', '', 'All', position], rows);
    client.setQueryData(['properties-map', '', 'All', position], rows);
    client.setQueryData(
      ['showcase-share-results', 'near_lat=12.34&near_lng=56.78'],
      rows
    );
    client.setQueryData(['properties', '', 'All', place], { data: [] });
    client.setQueryData(['properties', 'villa', 'All', null], { data: [] });
    await settle();
    stop();

    expect(savedKeys()).toEqual([
      ['properties', '', 'All', place],
      ['properties', 'villa', 'All', null],
    ]);
    expect(storage.get(KEY)).not.toContain('distance_km');
  });

  it('drops a position an earlier build saved the next time the cache is written', async () => {
    const before = new QueryClient();
    const [stopBefore] = persist(before, () => true);
    await settle();
    before.setQueryData(['properties', '', 'All', position], rows);
    await settle();
    stopBefore();
    before.clear();
    expect(storage.get(KEY)).toContain('12.34');

    const after = new QueryClient();
    const [stopAfter, restored] = persist(after);
    await settle();
    await restored;
    after.setQueryData(['contacts'], []);
    await settle();
    stopAfter();
    expect(storage.get(KEY)).not.toContain('12.34');
    after.clear();
  });

  it('keeps a Near me result in memory for minutes, not the week other lists get', () => {
    expect(nearSearchCacheOptions(position)).toEqual({ gcTime: 300_000 });
    expect(nearSearchCacheOptions('near_lat=12.34&near_lng=56.78')).toEqual({
      gcTime: 300_000,
    });
    expect(nearSearchCacheOptions(place)).toEqual({});
    expect(nearSearchCacheOptions(null)).toEqual({});
    expect(nearSearchCacheOptions('')).toEqual({});
  });
});
