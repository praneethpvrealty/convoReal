import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ErrorEvent } from '@sentry/nextjs';
import {
  redactSensitiveText,
  sanitizeSentryEvent,
  sanitizeSentrySpan,
  sentryDataCollection,
  sentryTraceHeaderCleaner,
} from './sanitize';

const API = 'https://www.example.com/api/properties';
const SEARCH_URL = `${API}?search=lake+view&near_lat=12.34&near_lng=56.78#top`;
const LEAK = /lake|view|12\.34|56\.78/i;

const TOKEN = 'Ab3-x_9Z'.repeat(6);
const HEX_TOKEN = '0a1b2c3d'.repeat(8);
const RECORD_ID = '3f2b8c1e-1111-4222-8333-444455556666';
const SITE = 'https://www.example.com';

const SENSITIVE_PATHS: Array<[string, string]> = [
  [`${SITE}/deal/${TOKEN}`, `${SITE}/deal/[token]`],
  [`${SITE}/reveal/${HEX_TOKEN}`, `${SITE}/reveal/[token]`],
  [`${SITE}/i/${TOKEN}?_rsc=1`, `${SITE}/i/[token]`],
  [`/api/invitations/${TOKEN}/peek`, '/api/invitations/[token]/peek'],
  [`/api/beta-invites/${TOKEN}/peek`, '/api/beta-invites/[token]/peek'],
  [
    `/api/public/reveal/${HEX_TOKEN}/image/2`,
    '/api/public/reveal/[token]/image/2',
  ],
  [
    `webcal://www.example.com/api/public/calendar-feed/cvr_cal_${TOKEN}.ics`,
    'webcal://www.example.com/api/public/calendar-feed/[token]',
  ],
  [
    `/api/public/agenda-pdf/${TOKEN}${TOKEN}.${TOKEN}`,
    '/api/public/agenda-pdf/[token]',
  ],
  ['https://wa.me/919800000000?text=hi', 'https://wa.me/[phone]'],
  ['tel:+919800000000', 'tel:[phone]'],
  ['tel:+91 98000 00000', 'tel:[phone]'],
  ['tel:%2B919800000000', 'tel:[phone]'],
  ['geo:12.9876,77.1234?q=12.9876,77.1234(Lake)', 'geo:[location]'],
  ['geo:12.9876543,-77.1234567', 'geo:[location]'],
  [
    'https://www.google.com/maps/place/Lake+View/@12.9876,77.1234,15z/data=!3m1!1e3',
    'https://www.google.com/maps/place/[location]',
  ],
  [
    `https://www.google.com/maps/place/12%C2%B059'15.4%22N+77%C2%B007'24.2%22E/@12.98,77.12,17z`,
    'https://www.google.com/maps/place/[location]',
  ],
  [
    'https://www.google.com/maps/@12.9876,77.1234,17z',
    'https://www.google.com/maps/[location]',
  ],
  [
    'https://www.google.com/maps/search/12.9876,+77.1234',
    'https://www.google.com/maps/search/[location]',
  ],
  [
    'https://places.googleapis.com/v1/places/ChIJSynthetic_Place-0001?sessionToken=abc',
    'https://places.googleapis.com/v1/places/[place]',
  ],
  ['/v1/places/ChIJSynthetic_Place-0001', '/v1/places/[place]'],
  ['https://maps.app.goo.gl/AbCdEf123', 'https://maps.app.goo.gl/[location]'],
  [
    'https://maps.example.com/12.9876,77.1234',
    'https://maps.example.com/[location]',
  ],
];

const USEFUL_PATHS = [
  `/deal/${RECORD_ID}`,
  `/api/account/invitations/${RECORD_ID}`,
  '/api/beta-invites/required-phone',
  '/deal/[token]',
  '/property/3-bhk-apartment-in-whitefield-bengaluru-prop-1784',
  '/api/maps/place-details',
  'https://maps.googleapis.com/maps/api/geocode/json',
  'https://places.googleapis.com/v1/places:autocomplete',
  'https://graph.facebook.com/v21.0/123456789012345/messages',
  '/_next/static/chunks/app/docs/page-0a1b2c3d4e5f6a7b.js',
  '/_next/static/chunks/app/deal/%5Btoken%5D/page-0a1b2c3d4e5f6a7b.js',
];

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

describe('trace ids on an error', () => {
  const trace = {
    trace_id: '0af7651916cd43dd8448eb211c80319c',
    span_id: '88648b9412345678',
    parent_span_id: '1234567890123456',
  };
  const clean = (contexts: object) =>
    sanitizeSentryEvent({ type: undefined, contexts } as ErrorEvent).contexts;

  it('keeps the ids that link the error to its trace', () => {
    const links = [
      { trace_id: '9c8395ce12345678cb8f190876aa0b41', span_id: trace.span_id },
    ];

    expect(clean({ trace: { ...trace, links } })).toEqual({
      trace: { ...trace, links },
    });
  });

  it('still masks anything else that looks like a token or phone', () => {
    expect(
      clean({
        trace: { trace_id: TOKEN, span_id: '+91 98000 00000' },
        job: { run: HEX_TOKEN, reference: '919800000000' },
      })
    ).toEqual({
      trace: { trace_id: '[token]', span_id: '[phone]' },
      job: { run: '[token]', reference: '[phone]' },
    });
  });
});

describe('sanitizeSentryEvent trace ids', () => {
  const ids = {
    trace_id: '0af7651916cd43dd8448eb211c80319c',
    span_id: 'b7ad6b7169203331',
    parent_span_id: '1234567890123456',
  };
  const sanitizeContexts = (contexts: Record<string, unknown>) =>
    sanitizeSentryEvent({ type: undefined, contexts } as ErrorEvent).contexts;

  it('keeps the trace, span and parent span ids', () => {
    expect(sanitizeContexts({ trace: { ...ids } })).toEqual({ trace: ids });
  });

  it('still redacts everything else in contexts', () => {
    expect(
      sanitizeContexts({
        trace: {
          ...ids,
          description: 'call +91 98765 43210',
          data: { note: 'person@example.com', trace_id: ids.trace_id },
        },
        lead: {
          note: 'person@example.com or +91 98765 43210',
          email: 'person@example.com',
          trace_id: ids.trace_id,
          span_id: ids.span_id,
        },
      })
    ).toEqual({
      trace: {
        ...ids,
        description: 'call [phone]',
        data: { note: '[email]', trace_id: '[token]' },
      },
      lead: {
        note: '[email] or [phone]',
        trace_id: '[token]',
        span_id: 'b7ad6b[phone]',
      },
    });
  });

  it('redacts a value under an id key that is not an id', () => {
    expect(
      sanitizeContexts({
        trace: {
          trace_id: 'person@example.com',
          span_id: '+91 98765 43210',
          parent_span_id: ids.trace_id,
        },
      })
    ).toEqual({
      trace: {
        trace_id: '[email]',
        span_id: '[phone]',
        parent_span_id: '[token]',
      },
    });
  });

  it('leaves an event without a trace context alone', () => {
    expect(sanitizeContexts({ os: { name: 'Android' } })).toEqual({
      os: { name: 'Android' },
    });
    expect(
      sanitizeSentryEvent({ type: undefined } as ErrorEvent).contexts
    ).toBeUndefined();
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

describe('sensitive values in URL paths', () => {
  it.each(SENSITIVE_PATHS)('masks %s on every route', (raw, clean) => {
    const event = sanitizeSentryEvent({
      type: undefined,
      message: `Failed ${raw}`,
      transaction: `GET ${raw}`,
      exception: { values: [{ type: 'Error', value: `Failed ${raw}` }] },
      breadcrumbs: [{ category: 'navigation', data: { to: raw } }],
      contexts: { nextjs: { request_path: raw } },
      tags: { url: raw, page: raw },
      extra: { last: raw },
    } as ErrorEvent);

    expect(event.message).toBe(`Failed ${clean}`);
    expect(event.transaction).toBe(`GET ${clean}`);
    expect(event.exception?.values?.[0].value).toBe(`Failed ${clean}`);
    expect(event.breadcrumbs?.[0].data).toEqual({ to: clean });
    expect(event.contexts).toEqual({ nextjs: { request_path: clean } });
    expect(event.tags).toEqual({ url: clean, page: clean });
    expect(event.extra).toEqual({ last: clean });

    expect(
      sanitizeSentrySpan({
        name: `GET ${raw}`,
        attributes: { 'url.full': raw, 'url.path': raw, 'http.target': raw },
      })
    ).toEqual({
      name: `GET ${clean}`,
      attributes: {
        'url.full': clean,
        'url.path': clean,
        'http.target': clean,
      },
    });
  });

  it('masks the token in the page address of an error', () => {
    const event = sanitizeSentryEvent({
      type: undefined,
      request: { url: `${SITE}/join/${TOKEN}?from=wa` },
    } as ErrorEvent);
    expect(event.request).toEqual({ url: `${SITE}/join/[token]` });
  });

  it('drops the Next.js routing header, which spells out the page token', () => {
    const tree = JSON.stringify([
      '',
      { children: ['i', { children: [['token', TOKEN, 'd', null], {}] }] },
    ]);
    const span = sanitizeSentrySpan({
      name: 'GET /i/[token]',
      attributes: {
        'http.request.header.next-router-state-tree': [
          encodeURIComponent(tree),
        ],
        'http.request.header.next-url': [`/i/${TOKEN}`],
        'http.request.header.rsc': ['1'],
      },
    });

    expect(span.attributes).toEqual({
      'http.request.header.next-url': ['/i/[token]'],
      'http.request.header.rsc': ['1'],
    });
  });

  it.each([
    ['maps.app.goo.gl', '/AbCdEf123', '/[location]'],
    ['goo.gl', '/maps/AbCdEf123', '/maps/[location]'],
    ['wa.me', '/919800000000', '/[phone]'],
    ['www.google.com', '/maps/place/Lake+View', '/maps/place/[location]'],
    ['www.example.com', '/api/properties', '/api/properties'],
    ['db.example.com', '/rest/v1/contacts', '/rest/v1/contacts'],
  ])('cleans a path recorded apart from its host: %s%s', (host, raw, path) => {
    const attributes = {
      'url.full': `https://${host}${raw}`,
      'url.path': raw,
      'server.address': host,
    };
    const cleaned = {
      'url.full': `https://${host}${path}`,
      'url.path': path,
      'server.address': host,
    };

    expect(sanitizeSentrySpan({ name: 'GET', attributes }).attributes).toEqual(
      cleaned
    );
    expect(
      sanitizeSentrySpan({
        name: 'GET',
        attributes: { 'url.domain': host, 'url.path': raw },
      }).attributes
    ).toEqual({ 'url.domain': host, 'url.path': path });
  });

  it.each(USEFUL_PATHS)('keeps ordinary route information: %s', (path) => {
    expect(sanitizeSentrySpan({ name: `GET ${path} 404` }).name).toBe(
      `GET ${path} 404`
    );
  });

  it.each([
    'tel: field is required',
    'Took 12.5, 13.25 seconds at step 4/5',
    'Cannot read src/app/docs/[token]/page.tsx',
    'Unsupported scheme geo:',
  ])('leaves ordinary diagnostic text alone: %s', (text) => {
    expect(redactSensitiveText(text)).toBe(text);
  });

  it('keeps the text around a masked path in an error', () => {
    expect(
      redactSensitiveText(
        "Could not open URL 'geo:12.9876,77.1234': No Activity found"
      )
    ).toBe("Could not open URL 'geo:[location]': No Activity found");
    expect(
      redactSensitiveText(
        "GET 'https://www.google.com/maps/place/Lake+View/@12.98,77.12,15z': 503"
      )
    ).toBe("GET 'https://www.google.com/maps/place/[location]': 503");
    expect(redactSensitiveText('GET https://wa.me/919800000000 404')).toBe(
      'GET https://wa.me/[phone] 404'
    );
  });

  it('covers every [token] route in the app', () => {
    const routes = readdirSync(join(process.cwd(), 'src/app'), {
      recursive: true,
      encoding: 'utf8',
    })
      .filter((path) => path.endsWith('/[token]'))
      .map((path) => `/${path.replace(/\([^)]*\)\//g, '')}`);

    expect(routes).toContain('/deal/[token]');
    for (const route of routes) {
      const visited = route.replace('[token]', TOKEN);
      expect(sanitizeSentrySpan({ name: visited }).name).toBe(route);
    }
  });

  it('uses the same rules as the mobile app', () => {
    const rules = (path: string) =>
      readFileSync(join(process.cwd(), path), 'utf8').match(
        /const PATH_VALUES[\s\S]*?\n\];/
      )?.[0];
    const web = rules('src/lib/monitoring/sanitize.ts');

    expect(web).toBeDefined();
    expect(rules('mobile/lib/sentry-sanitize.ts')).toBe(web);
  });
});

describe('trace name in the upload header', () => {
  function headerAfter(header: { transaction?: string; sample_rate?: string }) {
    sentryTraceHeaderCleaner.setup({
      on: (_hook, callback) => callback(header),
    });
    return header;
  }

  it.each([
    [`GET /deal/${TOKEN}?search=lake`, 'GET /deal/[token]'],
    ['open https://wa.me/919876543210?text=hi', 'open https://wa.me/[phone]'],
    ['open geo:12.9716,77.5946?q=home', 'open geo:[location]'],
    ['GET /inventory/[id]', 'GET /inventory/[id]'],
    ['App Start', 'App Start'],
  ])('sends %s as %s', (transaction, cleaned) => {
    expect(headerAfter({ transaction, sample_rate: '0.1' })).toEqual({
      transaction: cleaned,
      sample_rate: '0.1',
    });
  });

  it('adds no name to a header without one', () => {
    expect(headerAfter({ sample_rate: '0.1' })).toEqual({ sample_rate: '0.1' });
  });
});

describe('place IDs in plain text', () => {
  const PLACE = 'ChIJSynthetic_Place-0001';

  it.each([
    [`Place ${PLACE} is no longer valid.`, 'Place [place] is no longer valid.'],
    ['Not found: GhIJSynthetic_Place-0002', 'Not found: [place]'],
    [`{"place_id":"${PLACE}"}`, '{"place_id":"[place]"}'],
    ['Invalid placeId=EicSyntheticAddress01', 'Invalid placeId=[place]'],
    ['Place ID: EhNoDigitsHere_abcdefgh', 'Place ID: [place]'],
    ['PLACE_ID=EhNoDigitsHere_abcdefgh', 'PLACE_ID=[place]'],
    [
      String.raw`{\"place_id\":\"EicSyntheticAddress01\"}`,
      String.raw`{\"place_id\":\"[place]\"}`,
    ],
  ])('masks %s in messages and errors', (raw, clean) => {
    const event = sanitizeSentryEvent({
      type: undefined,
      message: raw,
      exception: { values: [{ type: 'Error', value: raw }] },
      breadcrumbs: [{ message: raw, data: { detail: raw } }],
    } as ErrorEvent);

    expect(event.message).toBe(clean);
    expect(event.exception?.values?.[0].value).toBe(clean);
    expect(event.breadcrumbs?.[0].message).toBe(clean);
    expect(event.breadcrumbs?.[0].data).toEqual({ detail: clean });
  });

  it.each([
    'place_id is required',
    'Place details failed: 404',
    'place_id: unknown_locality',
    'Place ID: Unavailable',
    'Place details response missing coordinates',
  ])('keeps ordinary text: %s', (text) => {
    expect(redactSensitiveText(text)).toBe(text);
  });
});
