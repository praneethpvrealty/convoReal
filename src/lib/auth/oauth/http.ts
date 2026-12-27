import { NextResponse } from 'next/server';

export const OAUTH_CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers':
    'Authorization, Content-Type, MCP-Protocol-Version',
  'Access-Control-Max-Age': '86400',
};

const NO_STORE = { 'Cache-Control': 'no-store', Pragma: 'no-cache' };

export function oauthJson(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {}
): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: { ...OAUTH_CORS_HEADERS, ...NO_STORE, ...headers },
  });
}

export function oauthError(
  error: string,
  description: string,
  status = 400,
  headers: Record<string, string> = {}
): NextResponse {
  return oauthJson({ error, error_description: description }, status, headers);
}

export function corsPreflight(): NextResponse {
  return new NextResponse(null, { status: 204, headers: OAUTH_CORS_HEADERS });
}
