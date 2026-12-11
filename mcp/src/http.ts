// ============================================================
// Hosted transport: one MCP request in, one response out.
//
// The web app serves this at /api/mcp. It is stateless — a fresh
// server and transport per request, no session id, a JSON response
// rather than an event stream — because a serverless function keeps
// nothing between requests, and no tool here streams or calls back to
// the client. Authentication happens in the route before this runs;
// `config.apiKey` is whatever bearer credential the caller presented.
// ============================================================

import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';

import { ConvoRealClient, type ClientConfig } from './client.ts';
import { createServer } from './server.ts';

export async function handleMcpRequest(
  request: Request,
  config: ClientConfig
): Promise<Response> {
  const server = createServer(new ConvoRealClient(config));
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  await server.connect(transport);
  try {
    return await transport.handleRequest(request);
  } finally {
    await server.close();
  }
}
