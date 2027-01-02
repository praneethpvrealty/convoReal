import { readFileSync } from 'node:fs';

import { afterEach, expect, it, vi } from 'vitest';

import { GET } from '@/app/.well-known/apple-app-site-association/route';

afterEach(() => vi.unstubAllEnvs());

const RESET_PATH = '/reset-password';

interface AppConfig {
  expo: {
    android: { intentFilters: { data: Record<string, string>[] }[] };
  };
}

it('[ACC-046] no phone app takes a reset link away from the browser on iOS', async () => {
  vi.stubEnv('APPLE_TEAM_ID', 'TEAM');
  const { applinks } = await (await GET()).json();
  const claimed: string[] = applinks.details[0].components.map(
    (component: { '/': string }) => component['/']
  );
  expect(claimed).toContain('/dashboard');
  expect(
    claimed.filter((path) => RESET_PATH.startsWith(path.replace(/\/?\*$/, '')))
  ).toEqual([]);
});

it('[ACC-046] no phone app takes a reset link away from the browser on Android', () => {
  const app: AppConfig = JSON.parse(readFileSync('mobile/app.json', 'utf8'));
  const claimed = app.expo.android.intentFilters.flatMap(({ data }) =>
    data.filter(({ scheme }) => scheme === 'https')
  );
  expect(claimed.length).toBeGreaterThan(0);
  for (const filter of claimed) {
    expect(Object.keys(filter).sort()).toEqual([
      'host',
      'pathPrefix',
      'scheme',
    ]);
    expect(RESET_PATH.startsWith(filter.pathPrefix)).toBe(false);
  }
});
