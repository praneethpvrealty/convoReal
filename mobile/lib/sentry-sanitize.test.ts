import { describe, expect, it } from 'vitest';
import type { ErrorEvent } from '@sentry/react-native';
import {
  redactSensitiveText,
  sanitizeSentryBreadcrumb,
  sanitizeSentryEvent,
  sanitizeSentryTransaction,
  sanitizeTraceName,
} from './sentry-sanitize';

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

describe('personal data in a trace', () => {
  const PERSONAL = 'person@example.com +91 98765 43210 Bearer abc.def';
  const REDACTED = '[email] [phone]Bearer [token]';
  const RAW = /person@|98765|abc\.def/;
  const ids = {
    trace_id: '0af7651916cd43dd8448eb211c80319c',
    span_id: '1234567890123456',
    parent_span_id: '88648b9412345678',
  };
  const links = [
    { trace_id: '9c8395ce12345678cb8f190876aa0b41', span_id: ids.span_id },
  ];
  const clean = (event: object) =>
    sanitizeSentryTransaction({
      type: 'transaction',
      ...event,
    } as unknown as Transaction);

  it('is masked in span names and data, keeping ids, timing and links', () => {
    const span = {
      ...ids,
      links,
      op: 'http.client',
      origin: 'auto.http.browser',
      status: 'ok',
      start_timestamp: 1798554058.277,
      timestamp: 1798554059.5,
      exclusive_time: 1222.5,
    };
    const event = clean({
      spans: [
        {
          ...span,
          description: `Load ${PERSONAL}`,
          data: {
            note: PERSONAL,
            nested: { list: [PERSONAL], email: 'person@example.com' },
            'user.email': 'person@example.com',
          },
        },
      ],
    });

    expect(event.spans?.[0]).toEqual({
      ...span,
      description: `Load ${REDACTED}`,
      data: { note: REDACTED, nested: { list: [REDACTED] } },
    });
  });

  it('is masked in the root span and everything attached to the trace', () => {
    const event = clean({
      transaction: 'Open person@example.com',
      user: { id: 'opaque-id', email: 'person@example.com' },
      contexts: {
        trace: { ...ids, links, op: 'navigation', data: { note: PERSONAL } },
        lead: { note: PERSONAL },
      },
      tags: { note: PERSONAL, surface: 'list' },
      extra: { note: PERSONAL },
      breadcrumbs: [{ message: PERSONAL, data: { note: PERSONAL } }],
    });

    expect(event.transaction).toBe('Open [email]');
    expect(event.user).toEqual({ id: 'opaque-id' });
    expect(event.contexts?.trace).toEqual({
      ...ids,
      links,
      op: 'navigation',
      data: { note: REDACTED },
    });
    expect(event.tags).toEqual({ note: REDACTED, surface: 'list' });
    expect(JSON.stringify(event)).not.toMatch(RAW);
  });

  it('gives the trace name and its upload header the same text', () => {
    const transaction = `/contacts/${RECORD_ID} person@example.com`;
    const header = { transaction };
    sanitizeTraceName(header);

    expect(header.transaction).toBe(`/contacts/${RECORD_ID} [email]`);
    expect(clean({ transaction }).transaction).toBe(header.transaction);
  });

  it('keeps request and screen measurements', () => {
    const data = {
      'http.method': 'GET',
      'http.response.status_code': 200,
      'http.response_content_length': 5120,
      'http.response.body.size': 5120,
      'server.address': 'www.example.com',
      'sentry.op': 'http.client',
      'sentry.sample_rate': 0.1,
      'route.name': 'properties/[id]',
      'route.has_been_seen': true,
      'frames.total': 120,
    };

    expect(clean({ spans: [{ data }] }).spans?.[0].data).toEqual(data);
  });

  it.each([
    `/api/properties/${RECORD_ID}`,
    `${SITE}/api/contacts/${RECORD_ID}/notes`,
    '/property/3-bhk-apartment-in-whitefield-bengaluru-prop-1784',
    '/deal/[token]',
    'Time To Initial Display',
  ])('keeps the endpoint: %s', (path) => {
    const span = clean({
      spans: [{ description: `GET ${path}`, data: { url: path } }],
    }).spans?.[0];

    expect(span).toEqual({ description: `GET ${path}`, data: { url: path } });
  });

  it.each([
    [`Bearer ${RECORD_ID}`, 'Bearer [token]'],
    [`/files/${TOKEN}`, '/files/[token]'],
    [`/files/${HEX_TOKEN}`, '/files/[token]'],
    ['/call/98765-43210', '/call/[phone]'],
    ['/call/lead-98765-43210', '/call/lead-[phone]'],
    ['/invite/jo-doe@example.com', '/invite/[email]'],
  ])('does not mistake %s for a record', (raw, expected) => {
    expect(clean({ spans: [{ description: raw }] }).spans?.[0]).toMatchObject({
      description: expected,
    });
  });

  it('cannot recognise free text that has no pattern', () => {
    expect(
      clean({ spans: [{ description: 'Load Asha Rao, 12 Lake View' }] })
        .spans?.[0].description
    ).toBe('Load Asha Rao, 12 Lake View');
  });
});

describe('sensitive values in URL paths', () => {
  it.each(SENSITIVE_PATHS)('masks %s on every route', (raw, clean) => {
    expect(
      sanitizeSentryBreadcrumb({
        category: 'console',
        message: `Failed ${raw}`,
        data: { url: raw, arguments: [raw] },
      })
    ).toEqual({
      category: 'console',
      message: `Failed ${clean}`,
      data: { url: clean, arguments: [clean] },
    });

    const trace = sanitizeSentryTransaction({
      type: 'transaction',
      transaction: raw,
      tags: { url: raw, page: raw },
      spans: [{ description: `GET ${raw}`, data: { 'url.full': raw } }],
    } as unknown as Transaction);
    expect(trace.transaction).toBe(clean);
    expect(trace.tags).toEqual({ url: clean, page: clean });
    expect(trace.spans?.[0]).toEqual({
      description: `GET ${clean}`,
      data: { 'url.full': clean },
    });

    const event = sanitizeSentryEvent({
      type: undefined,
      message: `Failed ${raw}`,
      exception: { values: [{ type: 'Error', value: `Failed ${raw}` }] },
      tags: { route: raw },
      extra: { last: raw },
    } as ErrorEvent);
    expect(event.message).toBe(`Failed ${clean}`);
    expect(event.exception?.values?.[0].value).toBe(`Failed ${clean}`);
    expect(event.tags).toEqual({ route: clean });
    expect(event.extra).toEqual({ last: clean });
  });

  it.each(USEFUL_PATHS)('keeps ordinary route information: %s', (path) => {
    expect(
      sanitizeSentryBreadcrumb({ message: `GET ${path} 404` }).message
    ).toBe(`GET ${path} 404`);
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
});

describe('the trace name sent alongside a trace', () => {
  const ids = {
    trace_id: '0af7651916cd43dd8448eb211c80319c',
    public_key: '0a1b2c3d4e5f60718293a4b5c6d7e8f9',
    sampled: 'true',
  };

  it('is cleaned like the trace itself, leaving the ids alone', () => {
    const context = { ...ids, transaction: `/deal/${TOKEN}?search=lake+view` };
    sanitizeTraceName(context);

    expect(context).toEqual({ ...ids, transaction: '/deal/[token]' });
  });

  it('is left out when the trace has no name', () => {
    const context: typeof ids & { transaction?: string } = { ...ids };
    sanitizeTraceName(context);

    expect(context).toEqual(ids);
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
