import { NextRequest, type NextResponse } from 'next/server';

import * as agenda from '@/app/api/v1/agenda/route';
import * as contactMatches from '@/app/api/v1/contacts/[id]/matches/route';
import * as contactNotes from '@/app/api/v1/contacts/[id]/notes/route';
import * as contact from '@/app/api/v1/contacts/[id]/route';
import * as contacts from '@/app/api/v1/contacts/route';
import * as deals from '@/app/api/v1/deals/route';
import * as portfolioBuyers from '@/app/api/v1/portfolio/buyers/route';
import * as portfolioOwners from '@/app/api/v1/portfolio/owners/route';
import * as portfolioSummary from '@/app/api/v1/portfolio/summary/route';
import * as propertyMatches from '@/app/api/v1/properties/[id]/matches/route';
import * as property from '@/app/api/v1/properties/[id]/route';
import * as properties from '@/app/api/v1/properties/route';
import * as radar from '@/app/api/v1/radar/route';
import * as todos from '@/app/api/v1/todos/route';

type RouteHandler = (
  request: NextRequest,
  context: { params: Promise<Record<string, string>> }
) => Promise<NextResponse>;

type RouteModule = Partial<Record<'GET' | 'POST', RouteHandler>>;

export const V1_PREFIX = '/api/v1';

export const V1_ROUTES: Record<string, RouteModule> = {
  '/agenda': agenda,
  '/contacts': contacts,
  '/contacts/[id]': contact,
  '/contacts/[id]/matches': contactMatches,
  '/contacts/[id]/notes': contactNotes,
  '/deals': deals,
  '/portfolio/buyers': portfolioBuyers,
  '/portfolio/owners': portfolioOwners,
  '/portfolio/summary': portfolioSummary,
  '/properties': properties,
  '/properties/[id]': property,
  '/properties/[id]/matches': propertyMatches,
  '/radar': radar,
  '/todos': todos,
};

function matchRoute(
  path: string
): { module: RouteModule; params: Record<string, string> } | null {
  const segments = path.split('/').filter(Boolean);

  for (const [pattern, routeModule] of Object.entries(V1_ROUTES)) {
    const parts = pattern.split('/').filter(Boolean);
    if (parts.length !== segments.length) continue;

    const params: Record<string, string> = {};
    const matched = parts.every((part, index) => {
      const segment = segments[index];
      if (part.startsWith('[')) {
        params[part.slice(1, -1)] = decodeURIComponent(segment);
        return true;
      }
      return part === segment;
    });
    if (matched) return { module: routeModule, params };
  }
  return null;
}

function notFound(status: number, error: string): Response {
  return Response.json({ error }, { status });
}

export const dispatchV1: typeof fetch = async (input, init) => {
  const url = new URL(
    input instanceof Request ? input.url : input.toString()
  );
  if (!url.pathname.startsWith(`${V1_PREFIX}/`)) {
    return notFound(404, 'Not found');
  }

  let route: ReturnType<typeof matchRoute>;
  try {
    route = matchRoute(url.pathname.slice(V1_PREFIX.length));
  } catch {
    route = null;
  }
  if (!route) return notFound(404, 'Not found');

  const method = (init?.method ?? 'GET').toUpperCase();
  const handler = method === 'GET' || method === 'POST' ? route.module[method] : undefined;
  if (!handler) return notFound(405, 'Method not allowed');

  return handler(
    new NextRequest(url, {
      method,
      headers: init?.headers,
      body: init?.body,
      signal: init?.signal ?? undefined,
    }),
    { params: Promise.resolve(route.params) }
  );
};
