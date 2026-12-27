import { describe, it, expect, vi, beforeEach } from 'vitest';

const inserted: Record<string, unknown>[] = [];

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: () => ({
      insert: async (row: Record<string, unknown>) => {
        inserted.push(row);
        return { error: null };
      },
    }),
  }),
}));

vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async () => ({ success: true }),
  rateLimitResponse: () => new Response('limited', { status: 429 }),
}));

const { POST } = await import('./route');

const send = (body: Record<string, unknown>) =>
  POST(
    new Request('http://localhost/api/public/signup-attempt', {
      method: 'POST',
      body: JSON.stringify(body),
    }) as never
  );

beforeEach(() => {
  inserted.length = 0;
});

describe('POST /api/public/signup-attempt [ACC-015]', () => {
  it('stores the source of the visit with the stage', async () => {
    await send({
      session_key: 's1',
      stage: 'succeeded',
      gate: 'no_invite',
      email: 'a@example.com',
      utm_source: 'showcase',
      utm_medium: 'portal_footer',
      utm_campaign: 'own_portal',
      source_host: 'aryavarta.convoreal.com',
    });
    expect(inserted[0]).toMatchObject({
      stage: 'succeeded',
      email: 'a@example.com',
      utm_source: 'showcase',
      utm_medium: 'portal_footer',
      utm_campaign: 'own_portal',
      source_host: 'aryavarta.convoreal.com',
    });
  });

  it('stores nulls for a visit with no source', async () => {
    await send({ session_key: 's2', stage: 'landed', gate: 'no_invite' });
    expect(inserted[0]).toMatchObject({
      utm_source: null,
      utm_medium: null,
      utm_campaign: null,
      source_host: null,
    });
  });

  it('caps an oversized value and drops one that is not text', async () => {
    await send({
      session_key: 's3',
      stage: 'landed',
      gate: 'no_invite',
      utm_source: 'x'.repeat(5000),
      utm_medium: { nested: true },
      source_host: 42,
    });
    expect(inserted[0].utm_source).toHaveLength(100);
    expect(inserted[0].utm_medium).toBe(null);
    expect(inserted[0].source_host).toBe(null);
  });
});
