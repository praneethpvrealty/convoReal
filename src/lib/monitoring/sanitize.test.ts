import { describe, expect, it } from 'vitest';
import type { ErrorEvent } from '@sentry/nextjs';
import {
  redactSensitiveText,
  sanitizeSentryEvent,
  sanitizeSentrySpan,
  sentryDataCollection,
} from './sanitize';

const API = 'https://www.example.com/api/properties';
const SEARCH_URL = `${API}?search=lake+view&near_lat=12.34&near_lng=56.78#top`;
const LEAK = /lake|view|12\.34|56\.78/i;

describe('sanitizeSentryEvent', () => {
  it('removes request, identity, and message secrets', () => {
    const event = sanitizeSentryEvent({
      type: undefined,
      message: 'Failed for person@example.com at +91 98765 43210',
      request: {
        url: 'https://www.convoreal.com/inbox?contact=private#message',
        headers: { authorization: 'Bearer secret' },
        data: { message: 'private' },
        query_string: 'contact=private',
        cookies: { session: 'secret' },
      },
      user: {
        id: 'opaque-user-id',
        email: 'person@example.com',
        ip_address: '127.0.0.1',
      },
      extra: {
        operation: 'webhook',
        payload: { message: 'hello' },
        nested: { authorization: 'secret', safeCount: 3 },
      },
    } as ErrorEvent);

    expect(event.request).toEqual({
      url: 'https://www.convoreal.com/inbox',
    });
    expect(event.user).toEqual({ id: 'opaque-user-id' });
    expect(event.message).toBe('Failed for [email] at [phone]');
    expect(event.extra).toEqual({
      operation: 'webhook',
      nested: { safeCount: 3 },
    });
  });
});

describe('sentryDataCollection', () => {
  it('opts out of every customer-data category Sentry 11 collects by default', () => {
    expect(sentryDataCollection).toMatchObject({
      userInfo: false,
      cookies: false,
      httpBodies: [],
      genAI: { inputs: false, outputs: false },
      databaseQueryData: false,
      queues: false,
      graphQL: { document: false, variables: false },
    });
  });

  it('drops network identity headers and every query param', () => {
    const deny = ['forwarded', '-ip', 'remote-', 'via', '-user'];
    expect(sentryDataCollection.httpHeaders).toEqual({
      request: { deny },
      response: { deny },
    });
    expect(sentryDataCollection.urlQueryParams).toBe(false);
  });
});

describe('search text and location in captured URLs', () => {
  it('cleans every part of an error event that can quote a URL', () => {
    const event = sanitizeSentryEvent({
      type: undefined,
      message: `Failed ${SEARCH_URL} (timeout)`,
      transaction: 'GET /api/properties?search=lake',
      request: { url: SEARCH_URL, query_string: 'search=lake' },
      exception: { values: [{ type: 'Error', value: `GET ${SEARCH_URL}` }] },
      breadcrumbs: [
        {
          category: 'http',
          data: { url: SEARCH_URL, 'http.query': '?q=lake' },
        },
        { category: 'fetch', data: { url: `${API}?search=lake view` } },
      ],
      contexts: {
        nextjs: { request_path: '/api/properties?near_lat=12.34' },
      },
      tags: { url: SEARCH_URL, runtime: 'nodejs' },
      extra: { last: SEARCH_URL, queryKey: ['properties', 'lake'] },
    } as unknown as ErrorEvent);

    expect(event.message).toBe(`Failed ${API}`);
    expect(event.transaction).toBe('GET /api/properties');
    expect(event.request).toEqual({ url: API });
    expect(event.exception?.values?.[0].value).toBe(`GET ${API}`);
    expect(event.breadcrumbs?.map(({ data }) => data)).toEqual([
      { url: API },
      { url: API },
    ]);
    expect(event.contexts).toEqual({
      nextjs: { request_path: '/api/properties' },
    });
    expect(event.tags).toEqual({ url: API, runtime: 'nodejs' });
    expect(event.extra).toEqual({ last: API });
    expect(JSON.stringify(event)).not.toMatch(LEAK);
  });

  it.each([
    ['at the end', `Failed ${API}?search=lake view`, `Failed ${API}`],
    [
      'before other text',
      `Failed ${API}?search=lake view (timeout)`,
      `Failed ${API}`,
    ],
    [
      'on a relative path',
      'GET /api/properties?search=lake view',
      'GET /api/properties',
    ],
    ['with no parameter name', `Failed ${API}?lake view`, `Failed ${API}`],
    [
      'inside brackets of its own',
      `(${API}?or=(name.ilike.*lake view*)) failed`,
      `(${API}) failed`,
    ],
    [
      'next to a quote mark',
      `Bad '${API}?search=5' lake view': timeout`,
      `Bad '${API}': timeout`,
    ],
    [
      'in a second URL',
      `'${API}?search=lake view' then ${API}?near_lat=12.34 56.78`,
      `'${API}' then ${API}`,
    ],
  ])('removes a query with a raw space %s', (_where, text, expected) => {
    expect(redactSensitiveText(text)).toBe(expected);
  });

  it.each([
    ['prose', 'Retry 2/3? Yes: listing #42 saved, 50% done'],
    ['a URL with no query', `503 from ${API} (timeout) after 3 tries`],
    ['code', 'a ? b/c : d'],
  ])('leaves %s alone', (_what, text) => {
    expect(redactSensitiveText(text)).toBe(text);
  });

  it.each([
    [
      'after a quoted URL',
      `Could not open '${API}?search=lake view': timeout`,
      `Could not open '${API}': timeout`,
    ],
    [
      'on later lines',
      `503 from ${API}?search=lake view\n    at load (list.ts:12:3)`,
      `503 from ${API}\n    at load (list.ts:12:3)`,
    ],
  ])('keeps diagnostics %s', (_where, text, expected) => {
    expect(redactSensitiveText(text)).toBe(expected);
  });

  it('removes a query with a raw space from a span name', () => {
    const span = sanitizeSentrySpan({ name: `GET ${API}?search=lake view` });

    expect(span.name).toBe(`GET ${API}`);
  });

  it('cleans a span without damaging its ids or release', () => {
    const release = '2ecdb2ad5a401f84be1076998099de4bb1a85b81';
    const span = {
      trace_id: '0af7651916cd43dd8448eb211c80319c',
      span_id: 'b7ad6b7169203331',
      name: `GET ${SEARCH_URL}`,
      is_segment: true,
      attributes: {
        'url.full': SEARCH_URL,
        'url.query': 'search=lake+view',
        'http.query': '?near_lat=12.34',
        'http.target': '/api/properties?search=lake view',
        'http.request.header.referer': [`${API}?search=lake view`],
        'http.route': '/api/properties',
        'http.response.status_code': 200,
        'sentry.op': 'http.server',
        'sentry.release': release,
      },
    };

    const cleaned = sanitizeSentrySpan(span);

    expect(cleaned).toEqual({
      trace_id: '0af7651916cd43dd8448eb211c80319c',
      span_id: 'b7ad6b7169203331',
      name: `GET ${API}`,
      is_segment: true,
      attributes: {
        'url.full': API,
        'http.target': '/api/properties',
        'http.request.header.referer': [API],
        'http.route': '/api/properties',
        'http.response.status_code': 200,
        'sentry.op': 'http.server',
        'sentry.release': release,
      },
    });
    expect(JSON.stringify(cleaned)).not.toMatch(LEAK);
  });

  it('cleans span attributes that carry their value in an object', () => {
    const span = sanitizeSentrySpan({
      name: 'GET',
      attributes: { 'url.full': { type: 'string', value: SEARCH_URL } },
    });

    expect(span.attributes).toEqual({
      'url.full': { type: 'string', value: API },
    });
  });

  it('accepts a span that has no attributes', () => {
    expect(sanitizeSentrySpan({ name: 'render' }).name).toBe('render');
  });
});
