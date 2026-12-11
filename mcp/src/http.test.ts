// ============================================================
// The hosted transport, driven the way the web app's /api/mcp route
// drives it: one web Request in, one JSON Response out, with the
// /api/v1 calls going through an injected fetch rather than the
// network.
// ============================================================

import { describe, expect, it } from 'vitest';

import { handleMcpRequest } from './http.ts';

function rpc(body: unknown): Request {
  return new Request('https://app.example/api/mcp', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify(body),
  });
}

function stubFetch(calls: { url: string; authorization: string | null }[]) {
  return (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    calls.push({
      url: input.toString(),
      authorization: new Headers(init?.headers).get('authorization'),
    });
    return Response.json({
      items: [],
      total: 0,
      count: 0,
      offset: 0,
      limit: 25,
      has_more: false,
      next_offset: null,
    });
  }) as typeof fetch;
}

describe('handleMcpRequest', () => {
  it('answers initialize without a session id', async () => {
    const response = await handleMcpRequest(
      rpc({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'test', version: '1.0.0' },
        },
      }),
      { baseUrl: 'https://app.example', apiKey: 'cvr_at_x' }
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('mcp-session-id')).toBeNull();
    const body = (await response.json()) as {
      result: { serverInfo: { name: string } };
    };
    expect(body.result.serverInfo.name).toBe('convoreal-mcp-server');
  });

  it('serves a tool call with no prior initialize, through the injected fetch', async () => {
    const calls: { url: string; authorization: string | null }[] = [];
    const response = await handleMcpRequest(
      rpc({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'convoreal_search_properties', arguments: {} },
      }),
      {
        baseUrl: 'https://app.example',
        apiKey: 'cvr_at_x',
        fetch: stubFetch(calls),
      }
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as { result: { isError?: boolean } };
    expect(body.result.isError).toBeFalsy();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toContain('https://app.example/api/v1/properties');
    expect(calls[0]?.authorization).toBe('Bearer cvr_at_x');
  });
});
