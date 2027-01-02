import type { ErrorEvent, NodeOptions } from '@sentry/nextjs';
import { restoreTraceIds } from './trace-ids';

const NETWORK_IDENTITY_KEYS = ['forwarded', '-ip', 'remote-', 'via', '-user'];

export const sentryDataCollection: NonNullable<NodeOptions['dataCollection']> =
  {
    userInfo: false,
    cookies: false,
    httpHeaders: {
      request: { deny: NETWORK_IDENTITY_KEYS },
      response: { deny: NETWORK_IDENTITY_KEYS },
    },
    httpBodies: [],
    urlQueryParams: false,
    genAI: { inputs: false, outputs: false },
    databaseQueryData: false,
    queues: false,
    graphQL: { document: false, variables: false },
  };

const SENSITIVE_KEY =
  /(?:authorization|cookie|token|secret|password|phone|email|message|body|payload|content|address|contact)/i;

const REDACTIONS: Array<[RegExp, string]> = [
  [/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]'],
  [/\bBearer\s+[^\s,;]+/gi, 'Bearer [token]'],
  [/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[jwt]'],
  [/(?:\+?\d[\s().-]*){8,}/g, '[phone]'],
  [/\b(?:[A-F0-9]{32,}|[A-Za-z0-9_-]{40,})\b/gi, '[token]'],
];

export function redactSensitiveText(value: string): string {
  return REDACTIONS.reduce(
    (redacted, [pattern, replacement]) =>
      redacted.replace(pattern, replacement),
    cleanUrls(value)
  );
}

function sanitizeValue(value: unknown, depth = 0): unknown {
  if (depth > 5) return '[truncated]';
  if (typeof value === 'string') return redactSensitiveText(value);
  if (Array.isArray(value))
    return value.slice(0, 25).map((item) => sanitizeValue(item, depth + 1));
  if (!value || typeof value !== 'object') return value;

  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .filter(([key]) => !SENSITIVE_KEY.test(key))
      .slice(0, 50)
      .map(([key, child]) => [key, sanitizeValue(child, depth + 1)])
  );
}

const URL_KEY = /(?:^|[._-])(?:url|uri|href|full|target|from|to)$/i;
const URL_QUERY_KEY =
  /(?:^|[._-])(?:query\w*|search\w*|fragment|params?|parameters?)(?:$|[._-])/i;
const ROUTER_STATE_KEY = /next[-_]router[-_]state[-_]tree$/i;

const CLOSING: Record<string, string | undefined> = {
  '"': '"',
  "'": "'",
  '`': '`',
  '<': '>',
  '(': ')',
};

function cutUrlQuery(url: string): string {
  return url.split(/[?#]/, 1)[0];
}

function startsUrlQuery(token: string, bare: string): boolean {
  return (
    bare !== token &&
    (bare.includes('://') ||
      /^\(?\//.test(bare) ||
      /^&?[^=&?#]+=/.test(token.slice(bare.length + 1)))
  );
}

function stripLineQueries(line: string): string {
  for (const { 0: token, index } of line.matchAll(/[^\s"'<>`]+/g)) {
    const bare = cutUrlQuery(token);
    if (!startsUrlQuery(token, bare)) continue;

    const queryStart = index + bare.length;
    const closer = CLOSING[token[0]] ?? CLOSING[line[index - 1]];
    const urlEnd = closer ? line.lastIndexOf(closer) : -1;
    return (
      line.slice(0, queryStart) +
      (urlEnd > queryStart ? stripLineQueries(line.slice(urlEnd)) : '')
    );
  }
  return line;
}

const PATH_VALUES: Array<[RegExp, string]> = [
  [
    /(\/(?:agenda-pdf|beta-invites|calendar-feed|deal|deal-share|docs|documents|i|invitations|join|req|reveal|share-grant)\/)(?![\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}(?![\w~%-]))[\w.~%-]{32,}/gi,
    '$1[token]',
  ],
  [/\b(wa\.me\/)(?:\+|%2B)?\d{6,}/gi, '$1[phone]'],
  [
    /\b((?:tel|sms):)(?:\+|%2B|%20|\()*\d(?:(?:%20|[ ().-]){0,3}\d){5,}/gi,
    '$1[phone]',
  ],
  [
    /(\/maps\/(?:place\/|search\/|dir\/|(?=@)))[^\s"<>`]*[^\s"<>`'),.:;]/gi,
    '$1[location]',
  ],
  [/\b(maps\.app\.goo\.gl\/|goo\.gl\/maps\/)[\w-]+/gi, '$1[location]'],
  [/\b(v1\/places\/)[\w.~%-]*[\w~%-]/gi, '$1[place]'],
  [/(?:ChIJ|GhIJ)[\w-]{10,}/g, '[place]'],
  [
    /((?:[Pp]lace|PLACE)[ _-]?[Ii][Dd][Ss]?[\\"']*\s*[:=]\s*[\\"']*)(?=[\w-]*\d|[\w-]+[A-Z])[\w-]{10,}/g,
    '$1[place]',
  ],
  [/\b(geo:)[+-]?[\d.]+(?:(?:,|%2C)[+-]?[\d.]+){1,2}/gi, '$1[location]'],
  [
    /([/@])[+-]?\d{1,3}\.\d+(?:,|%2C)(?:\+|%20| )?[+-]?\d{1,3}\.\d+/gi,
    '$1[location]',
  ],
  [/!3d[+-]?[\d.]+!4d[+-]?[\d.]+/gi, '[location]'],
];

function maskPathValues(url: string): string {
  return PATH_VALUES.reduce(
    (masked, [pattern, replacement]) => masked.replace(pattern, replacement),
    url
  );
}

function cleanUrls(text: string): string {
  return maskPathValues(text.replace(/.+/g, stripLineQueries));
}

interface TraceHeaderClient {
  on(
    hook: 'createDsc',
    callback: (header: { transaction?: string }) => void
  ): unknown;
}

export const sentryTraceHeaderCleaner = {
  name: 'TraceHeaderCleaner',
  setup(client: TraceHeaderClient): void {
    client.on('createDsc', (header) => {
      if (header.transaction)
        header.transaction = cleanUrls(header.transaction);
    });
  },
};

function stripUrlValues(value: unknown, maxDepth: number, depth = 0): unknown {
  if (typeof value === 'string') return cleanUrls(value);
  if (!value || typeof value !== 'object') return value;
  if (value instanceof Error) return cleanUrls(String(value));
  if (depth > maxDepth) return '[truncated]';
  if (Array.isArray(value))
    return value.map((item) => stripUrlValues(item, maxDepth, depth + 1));

  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .filter(
        ([key]) => !URL_QUERY_KEY.test(key) && !ROUTER_STATE_KEY.test(key)
      )
      .map(([key, child]) => [
        key,
        typeof child === 'string' && URL_KEY.test(key)
          ? maskPathValues(cutUrlQuery(child))
          : stripUrlValues(child, maxDepth, depth + 1),
      ])
  );
}

function stripUrlSecrets(rawUrl: string | undefined): string | undefined {
  if (!rawUrl) return rawUrl;
  try {
    const url = new URL(rawUrl);
    return maskPathValues(`${url.origin}${url.pathname}`);
  } catch {
    return maskPathValues(cutUrlQuery(rawUrl));
  }
}

/**
 * ConvoReal handles messages and contact data. Keep Sentry useful for
 * diagnostics while ensuring those customer payloads never leave the app.
 */
export function sanitizeSentryEvent(event: ErrorEvent): ErrorEvent {
  if (event.request) {
    event.request.url = stripUrlSecrets(event.request.url);
    delete event.request.data;
    delete event.request.query_string;
    delete event.request.cookies;
    delete event.request.env;
    delete event.request.headers;
  }

  if (event.user) {
    event.user = event.user.id ? { id: String(event.user.id) } : undefined;
  }

  event.message = event.message
    ? redactSensitiveText(event.message)
    : event.message;
  if (event.logentry?.message) {
    event.logentry.message = redactSensitiveText(event.logentry.message);
  }
  event.exception?.values?.forEach((exception) => {
    if (exception.value) exception.value = redactSensitiveText(exception.value);
  });
  if (event.transaction) event.transaction = cleanUrls(event.transaction);
  event.breadcrumbs?.forEach((breadcrumb) => {
    if (breadcrumb.message)
      breadcrumb.message = redactSensitiveText(breadcrumb.message);
    breadcrumb.data = sanitizeValue(stripUrlValues(breadcrumb.data, 5)) as
      Record<string, unknown> | undefined;
  });
  event.contexts = restoreTraceIds(
    sanitizeValue(stripUrlValues(event.contexts, 5)) as ErrorEvent['contexts'],
    event.contexts
  );
  event.tags = stripUrlValues(event.tags, 5) as ErrorEvent['tags'];
  event.extra = sanitizeValue(
    stripUrlValues(event.extra, 5)
  ) as ErrorEvent['extra'];

  return event;
}

function maskBarePath(attributes: unknown): unknown {
  if (!attributes || typeof attributes !== 'object') return attributes;
  const {
    'server.address': address,
    'url.domain': host = address,
    'url.path': path,
  } = attributes as Record<string, unknown>;
  if (typeof host !== 'string' || typeof path !== 'string') return attributes;

  return {
    ...attributes,
    'url.path': maskPathValues(host + path).slice(host.length),
  };
}

export function sanitizeSentrySpan<
  T extends { name: string; attributes?: object },
>(span: T): T {
  span.name = cleanUrls(span.name);
  span.attributes = maskBarePath(
    stripUrlValues(span.attributes, 5)
  ) as T['attributes'];
  return span;
}
