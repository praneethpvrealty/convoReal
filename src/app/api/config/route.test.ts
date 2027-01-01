import { afterEach, expect, it, vi } from 'vitest';

vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => ({}),
  toErrorResponse: () => new Response(null, { status: 401 }),
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

it('[INB-075] tells the mobile app which domain the deployment runs on', async () => {
  vi.stubEnv('NEXT_PUBLIC_BASE_DOMAIN', 'example.in');
  const { GET } = await import('./route');
  const { data } = await (await GET()).json();
  expect(data.branding.base_domain).toBe('example.in');
});
