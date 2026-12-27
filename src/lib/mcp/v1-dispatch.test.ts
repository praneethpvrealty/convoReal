import { readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ seen: [] as string[] }));

vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({}) }));

vi.mock('@/lib/auth/api-keys', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/auth/api-keys')>();
  return {
    ...actual,
    withApiKeyAuth:
      (scope: string) =>
      async (
        request: Request,
        context: { params: Promise<Record<string, string>> }
      ) => {
        const url = new URL(request.url);
        state.seen.push(request.headers.get('authorization') ?? '');
        return Response.json({
          scope,
          method: request.method,
          path: url.pathname,
          query: url.search,
          params: await context.params,
          body: request.method === 'POST' ? await request.json() : null,
        });
      },
  };
});

import { dispatchV1, V1_ROUTES } from '@/lib/mcp/v1-dispatch';

const V1_DIR = join(process.cwd(), 'src/app/api/v1');

function routeFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return routeFiles(path);
    return entry.name === 'route.ts' ? [path] : [];
  });
}

beforeEach(() => {
  state.seen = [];
});

describe('[MCP-001] dispatchV1', () => {
  it('covers every /api/v1 route on disk', () => {
    const onDisk = routeFiles(V1_DIR)
      .map((file) => `/${relative(V1_DIR, join(file, '..')).split(sep).join('/')}`)
      .sort();
    expect(Object.keys(V1_ROUTES).sort()).toEqual(onDisk);
  });

  it('calls the handler in-process with params, query and credential', async () => {
    const response = await dispatchV1(
      new URL('https://app.example/api/v1/contacts/abc/matches?limit=5'),
      { method: 'GET', headers: { authorization: 'Bearer cvr_at_x' } }
    );
    expect(await response.json()).toEqual({
      scope: 'read',
      method: 'GET',
      path: '/api/v1/contacts/abc/matches',
      query: '?limit=5',
      params: { id: 'abc' },
      body: null,
    });
    expect(state.seen).toEqual(['Bearer cvr_at_x']);
  });

  it('passes a POST body through to the write handler', async () => {
    const response = await dispatchV1(
      new URL('https://app.example/api/v1/todos'),
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title: 'Call back' }),
      }
    );
    expect(await response.json()).toMatchObject({
      scope: 'write',
      body: { title: 'Call back' },
    });
  });

  it('answers 404 outside /api/v1 and for an unknown route, 405 for a missing method', async () => {
    const status = async (path: string, method = 'GET') =>
      (await dispatchV1(new URL(`https://app.example${path}`), { method }))
        .status;

    expect(await status('/api/account/api-keys')).toBe(404);
    expect(await status('/api/v1/unknown')).toBe(404);
    expect(await status('/api/v1/properties/a/b/c')).toBe(404);
    expect(await status('/api/v1/agenda', 'POST')).toBe(405);
    expect(await status('/api/v1/agenda', 'DELETE')).toBe(405);
    expect(state.seen).toEqual([]);
  });
});
