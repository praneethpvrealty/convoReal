import { describe, expect, it } from 'vitest';
import type { ErrorEvent } from '@sentry/react-native';
import {
  redactSensitiveText,
  sanitizeSentryBreadcrumb,
  sanitizeSentryEvent,
  sanitizeSentryTransaction,
} from './sentry-sanitize';

const API = 'https://www.example.com/api/properties';
const SEARCH_URL = `${API}?search=lake+view&near_lat=12.34&near_lng=56.78#top`;
const LEAK = /lake|view|12\.34|56\.78/i;

type Transaction = Parameters<typeof sanitizeSentryTransaction>[0];

describe('sanitizeSentryEvent', () => {
  it('removes mobile request and contact data', () => {
    const event = sanitizeSentryEvent({
      type: undefined,
      message: 'Crash for person@example.com +91 98765 43210',
      request: { url: 'convoreal://contact/private' },
      user: { id: 'opaque-id', email: 'person@example.com' },
      extra: { route: '/inbox', payload: { message: 'private' } },
    } as ErrorEvent);

    expect(event.request).toBeUndefined();
    expect(event.user).toEqual({ id: 'opaque-id' });
    expect(event.message).toBe('Crash for [email] [phone]');
    expect(event.extra).toEqual({ route: '/inbox' });
  });
});

describe('search text and location in captured URLs', () => {
  it('removes the query from a request breadcrumb and keeps the endpoint', () => {
    const breadcrumb = sanitizeSentryBreadcrumb({
      category: 'fetch',
      type: 'http',
      data: { method: 'GET', url: SEARCH_URL, status_code: 200 },
    });

    expect(breadcrumb).toMatchObject({
      category: 'fetch',
      type: 'http',
      data: { method: 'GET', url: API, status_code: 200 },
    });
  });

  it('removes the whole query even when it was never encoded', () => {
    const breadcrumb = sanitizeSentryBreadcrumb({
      category: 'xhr',
      data: { url: `${API}?search=lake view` },
    });

    expect(breadcrumb.data).toEqual({ url: API });
  });

  it.each([
    [
      'a database filter',
      'https://db.example.com/rest/v1/contacts?or=(name.ilike.*lake*,phone.ilike.*lake*)',
      'https://db.example.com/rest/v1/contacts',
    ],
    [
      'a relative path',
      '/api/maps/autocomplete?input=lake',
      '/api/maps/autocomplete',
    ],
    [
      'a deep link',
      'convoreal://properties?search=lake',
      'convoreal://properties',
    ],
  ])('removes the query from %s', (_name, url, expected) => {
    expect(sanitizeSentryBreadcrumb({ data: { url } }).data).toEqual({
      url: expected,
    });
  });

  it('cleans console text, arguments and errors that quote a URL', () => {
    const breadcrumb = sanitizeSentryBreadcrumb({
      category: 'console',
      message: `Request failed: ${SEARCH_URL} (timeout)`,
      data: {
        logger: 'console',
        arguments: [
          SEARCH_URL,
          new Error(`GET ${SEARCH_URL}`),
          { url: SEARCH_URL },
        ],
      },
    });

    expect(breadcrumb.message).toBe(`Request failed: ${API}`);
    expect(breadcrumb.data).toEqual({
      logger: 'console',
      arguments: [API, `Error: GET ${API}`, { url: API }],
    });
  });

  it('copes with a console argument that refers to itself', () => {
    const loop: Record<string, unknown> = { url: SEARCH_URL };
    loop.self = loop;

    const breadcrumb = sanitizeSentryBreadcrumb({
      data: { arguments: [loop] },
    });

    expect(JSON.stringify(breadcrumb)).not.toMatch(LEAK);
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

  it('drops tap labels, which can repeat the text searched for', () => {
    const breadcrumb = sanitizeSentryBreadcrumb({
      category: 'touch',
      message: 'Touch event within element: Search near Lake View',
      data: {
        path: [
          { name: 'Pressable', label: 'Search near Lake View' },
          { name: 'LocalitySearchBox', file: 'properties.tsx' },
        ],
      },
    });

    expect(breadcrumb.message).toBe('Touch event within element: Pressable');
    expect(breadcrumb.data).toEqual({
      path: [
        { name: 'Pressable' },
        { name: 'LocalitySearchBox', file: 'properties.tsx' },
      ],
    });
    expect(JSON.stringify(breadcrumb)).not.toMatch(LEAK);
  });

  it('drops a tap label when the breadcrumb has no component path', () => {
    const breadcrumb = sanitizeSentryBreadcrumb({
      category: 'touch',
      message: 'Touch event within element: Search near Lake View',
    });

    expect(JSON.stringify(breadcrumb)).not.toMatch(LEAK);
  });

  it('cleans a sampled trace without damaging its ids', () => {
    const trace = {
      trace_id: '0af7651916cd43dd8448eb211c80319c',
      span_id: 'b7ad6b7169203331',
      parent_span_id: '1234567890123456',
      op: 'ui.load',
    };
    const event = sanitizeSentryTransaction({
      type: 'transaction',
      transaction: '/properties?search=lake',
      release: 'com.example@1.2.3',
      start_timestamp: 1,
      timestamp: 2,
      request: { url: SEARCH_URL, query_string: 'search=lake' },
      contexts: { trace: { ...trace, data: { 'url.full': SEARCH_URL } } },
      tags: { url: SEARCH_URL, surface: 'list' },
      breadcrumbs: [{ category: 'fetch', data: { url: SEARCH_URL } }],
      spans: [
        {
          trace_id: trace.trace_id,
          span_id: '00f067aa0ba902b7',
          parent_span_id: trace.span_id,
          start_timestamp: 1,
          op: 'http.client',
          description: `GET ${SEARCH_URL}`,
          data: {
            url: SEARCH_URL,
            'http.url': SEARCH_URL,
            'http.query': '?search=lake+view',
            'url.query': 'near_lat=12.34',
            'http.fragment': '#lake',
            'http.method': 'GET',
            'http.response.status_code': 200,
            'server.address': 'www.example.com',
          },
        },
      ],
    } as unknown as Transaction);

    expect(event.request).toBeUndefined();
    expect(event.transaction).toBe('/properties');
    expect(event.contexts?.trace).toEqual({
      ...trace,
      data: { 'url.full': API },
    });
    expect(event.tags).toEqual({ url: API, surface: 'list' });
    expect(event.spans?.[0]).toMatchObject({
      trace_id: trace.trace_id,
      span_id: '00f067aa0ba902b7',
      parent_span_id: trace.span_id,
      description: `GET ${API}`,
    });
    expect(event.spans?.[0].data).toEqual({
      url: API,
      'http.url': API,
      'http.method': 'GET',
      'http.response.status_code': 200,
      'server.address': 'www.example.com',
    });
    expect(JSON.stringify(event)).not.toMatch(LEAK);
  });

  it('cleans every part of an error event that can quote a URL', () => {
    const event = sanitizeSentryEvent({
      type: undefined,
      message: `Failed ${SEARCH_URL}`,
      transaction: '/properties?search=lake',
      exception: { values: [{ type: 'Error', value: `GET ${SEARCH_URL}` }] },
      breadcrumbs: [
        { category: 'xhr', data: { url: SEARCH_URL } },
        { category: 'touch', message: 'Touch event within element: Lake' },
      ],
      contexts: { route: { path: '/properties?search=lake' } },
      extra: { last: SEARCH_URL, queryKey: ['properties', 'lake'] },
    } as ErrorEvent);

    expect(event.message).toBe(`Failed ${API}`);
    expect(event.exception?.values?.[0].value).toBe(`GET ${API}`);
    expect(event.breadcrumbs?.[0].data).toEqual({ url: API });
    expect(event.extra).toEqual({ last: API });
    expect(JSON.stringify(event)).not.toMatch(LEAK);
  });
});
