import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const state = vi.hoisted(() => ({ fail: null as Error | null }));

vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({}) }));

vi.mock('@/lib/auth/api-keys', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/auth/api-keys')>();
  return {
    ...actual,
    resolveCredential: async () => {
      if (state.fail) throw state.fail;
      return { accountId: 'acct-1', scopes: ['read'] };
    },
    withApiKeyAuth: () => async (request: Request) =>
      Response.json({
        items: [],
        total: 0,
        count: 0,
        offset: 0,
        limit: 25,
        has_more: false,
        next_offset: null,
        authorization: request.headers.get('authorization'),
      }),
  };
});

import { DELETE, GET, POST } from '@/app/api/mcp/route';
import { UnauthorizedError } from '@/lib/auth/account';
import { __resetRateLimitForTests } from '@/lib/rate-limit';

const URL_ = 'https://www.convoreal.com/api/mcp';

function rpc(body: unknown, token?: string): NextRequest {
  return new NextRequest(URL_, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  state.fail = null;
  __resetRateLimitForTests();
});

describe('[MCP-001] POST /api/mcp', () => {
  it('challenges an anonymous caller with the resource metadata URL', async () => {
    const response = await POST(
      rpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
    );
    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toBe(
      'Bearer resource_metadata="https://www.convoreal.com/.well-known/oauth-protected-resource"'
    );
  });

  it('ignores a bearer that is neither a ConvoReal token nor a key', async () => {
    const response = await POST(
      rpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, 'eyJhbGciOi.x.y')
    );
    expect(response.status).toBe(401);
  });

  it('marks a dead token invalid so the client refreshes', async () => {
    state.fail = new UnauthorizedError('Access token is invalid or has expired');
    const response = await POST(
      rpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, 'cvr_at_dead')
    );
    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toContain(
      'error="invalid_token"'
    );
  });

  it('lists the tools, each saying whether it only reads', async () => {
    const response = await POST(
      rpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, 'cvr_at_live')
    );
    expect(response.status).toBe(200);
    const { result } = await response.json();
    const names = result.tools.map((tool: { name: string }) => name(tool));
    expect(names).toContain('convoreal_search_properties');
    expect(names).toContain('convoreal_create_todo');
    for (const tool of result.tools) {
      expect(typeof tool.annotations.readOnlyHint).toBe('boolean');
      expect(tool.annotations.destructiveHint).toBe(false);
    }
  });

  it('runs a tool against /api/v1 in-process with the caller credential', async () => {
    const response = await POST(
      rpc(
        {
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: {
            name: 'convoreal_search_properties',
            arguments: { response_format: 'json' },
          },
        },
        'cvr_at_live'
      )
    );
    expect(response.status).toBe(200);
    const { result } = await response.json();
    expect(result.isError).toBeFalsy();
    expect(result.content[0].text).toContain('Bearer cvr_at_live');
  });

  it('refuses GET and DELETE', () => {
    expect(GET().status).toBe(405);
    expect(DELETE().status).toBe(405);
  });
});

function name(tool: { name: string }): string {
  return tool.name;
}
