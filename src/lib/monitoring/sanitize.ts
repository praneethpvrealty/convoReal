import type { ErrorEvent, NodeOptions } from '@sentry/nextjs';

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
    stripUrlQueries(value)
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

function stripUrlQueries(text: string): string {
  return text.replace(/.+/g, stripLineQueries);
}

function stripUrlValues(value: unknown, maxDepth: number, depth = 0): unknown {
  if (typeof value === 'string') return stripUrlQueries(value);
  if (!value || typeof value !== 'object') return value;
  if (value instanceof Error) return stripUrlQueries(String(value));
  if (depth > maxDepth) return '[truncated]';
  if (Array.isArray(value))
    return value.map((item) => stripUrlValues(item, maxDepth, depth + 1));

  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .filter(([key]) => !URL_QUERY_KEY.test(key))
      .map(([key, child]) => [
        key,
        typeof child === 'string' && URL_KEY.test(key)
          ? cutUrlQuery(child)
          : stripUrlValues(child, maxDepth, depth + 1),
      ])
  );
}

function stripUrlSecrets(rawUrl: string | undefined): string | undefined {
  if (!rawUrl) return rawUrl;
  try {
    const url = new URL(rawUrl);
    return `${url.origin}${url.pathname}`;
  } catch {
    return rawUrl.split(/[?#]/, 1)[0];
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
  if (event.transaction) event.transaction = stripUrlQueries(event.transaction);
  event.breadcrumbs?.forEach((breadcrumb) => {
    if (breadcrumb.message)
      breadcrumb.message = redactSensitiveText(breadcrumb.message);
    breadcrumb.data = sanitizeValue(stripUrlValues(breadcrumb.data, 5)) as
      Record<string, unknown> | undefined;
  });
  event.contexts = sanitizeValue(
    stripUrlValues(event.contexts, 5)
  ) as ErrorEvent['contexts'];
  event.tags = stripUrlValues(event.tags, 5) as ErrorEvent['tags'];
  event.extra = sanitizeValue(
    stripUrlValues(event.extra, 5)
  ) as ErrorEvent['extra'];

  return event;
}

export function sanitizeSentrySpan<
  T extends { name: string; attributes?: object },
>(span: T): T {
  span.name = stripUrlQueries(span.name);
  span.attributes = stripUrlValues(span.attributes, 5) as T['attributes'];
  return span;
}
