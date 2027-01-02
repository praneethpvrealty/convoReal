import type { ErrorEvent, init } from '@sentry/react-native';
import { restoreTraceIds } from '@shared/lib/monitoring/trace-ids';

type InitOptions = Parameters<typeof init>[0];
type Breadcrumb = Parameters<NonNullable<InitOptions['beforeBreadcrumb']>>[0];
type TransactionEvent = Parameters<
  NonNullable<InitOptions['beforeSendTransaction']>
>[0];

const SENSITIVE_KEY =
  /(?:authorization|cookie|token|secret|password|phone|email|message|body|payload|content|address|contact)/i;

const SAFE_METADATA_KEYS = new Set([
  'server.address',
  'http.request.body.size',
  'http.request_content_length',
  'http.response.body.size',
  'http.response_content_length',
]);

const RECORD_SEGMENT =
  /(\/(?:[\da-fA-F]{8}(?:-[\da-fA-F]{4}){3}-[\da-fA-F]{12}|(?![a-z\d-]*(?:\d-?){8})(?:[a-z]{1,20}|\d{1,6})(?:-(?:[a-z]{1,20}|\d{1,6}))+))(?=$|[/\s"'`<>),;:])/;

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

const PATH_VALUES: Array<[RegExp, string]> = [
  [
    /(\/(?:agenda-pdf|beta-invites|calendar-feed|deal|deal-share|docs|i|invitations|join|req|reveal|share-grant)\/)(?![\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}(?![\w~%-]))[\w.~%-]{32,}/gi,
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

function stripUrlValues(value: unknown, maxDepth: number, depth = 0): unknown {
  if (typeof value === 'string') return cleanUrls(value);
  if (!value || typeof value !== 'object') return value;
  if (value instanceof Error) return cleanUrls(String(value));
  if (depth > maxDepth) return '[truncated]';
  if (Array.isArray(value))
    return value.map((item) => stripUrlValues(item, maxDepth, depth + 1));

  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .filter(([key]) => !URL_QUERY_KEY.test(key))
      .map(([key, child]) => [
        key,
        typeof child === 'string' && URL_KEY.test(key)
          ? maskPathValues(cutUrlQuery(child))
          : stripUrlValues(child, maxDepth, depth + 1),
      ])
  );
}

export function redactSensitiveText(value: string): string {
  return cleanUrls(value)
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]')
    .replace(/\bBearer\s+[^\s,;]+/gi, 'Bearer [token]')
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[jwt]')
    .replace(/(?:\+?\d[\s().-]*){8,}/g, '[phone]')
    .replace(/\b(?:[A-F0-9]{32,}|[A-Za-z0-9_-]{40,})\b/gi, '[token]');
}

function redactTraceText(value: string): string {
  return cleanUrls(value)
    .split(RECORD_SEGMENT)
    .map((part, index) => (index % 2 ? part : redactSensitiveText(part)))
    .join('');
}

function sanitizeValue(
  value: unknown,
  redact = redactSensitiveText,
  depth = 0
): unknown {
  if (depth > 5) return '[truncated]';
  if (typeof value === 'string') return redact(value);
  if (Array.isArray(value))
    return value
      .slice(0, 25)
      .map((item) => sanitizeValue(item, redact, depth + 1));
  if (!value || typeof value !== 'object') return value;

  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .filter(
        ([key]) => SAFE_METADATA_KEYS.has(key) || !SENSITIVE_KEY.test(key)
      )
      .slice(0, 50)
      .map(([key, child]) => [key, sanitizeValue(child, redact, depth + 1)])
  );
}

function componentsOnly(path: unknown): Record<string, unknown>[] {
  if (!Array.isArray(path)) return [];
  return path.map(({ name, element, file }) => ({ name, element, file }));
}

export function sanitizeSentryBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb {
  if (breadcrumb.category === 'touch' || Array.isArray(breadcrumb.data?.path)) {
    const path = componentsOnly(breadcrumb.data?.path);
    return {
      ...breadcrumb,
      message: `Touch event within element: ${path[0]?.name ?? 'unknown'}`,
      data: { path },
    };
  }

  return {
    ...breadcrumb,
    message: breadcrumb.message && cleanUrls(breadcrumb.message),
    data: stripUrlValues(breadcrumb.data, 2) as Breadcrumb['data'],
  };
}

function stripEventUrls(event: ErrorEvent | TransactionEvent): void {
  delete event.request;
  event.user = event.user?.id ? { id: String(event.user.id) } : undefined;
  if (event.transaction) event.transaction = redactTraceText(event.transaction);
  event.breadcrumbs = event.breadcrumbs?.map(sanitizeSentryBreadcrumb);
  event.contexts = stripUrlValues(event.contexts, 5) as ErrorEvent['contexts'];
  event.tags = stripUrlValues(event.tags, 5) as ErrorEvent['tags'];
  event.extra = stripUrlValues(event.extra, 5) as ErrorEvent['extra'];
}

export function sanitizeTraceName(context: { transaction?: string }): void {
  if (context.transaction)
    context.transaction = redactTraceText(context.transaction);
}

export function sanitizeSentryTransaction(
  event: TransactionEvent
): TransactionEvent {
  stripEventUrls(event);
  event.contexts = restoreTraceIds(
    sanitizeValue(event.contexts, redactTraceText) as typeof event.contexts,
    event.contexts
  );
  event.tags = sanitizeValue(event.tags, redactTraceText) as typeof event.tags;
  event.extra = sanitizeValue(
    event.extra,
    redactTraceText
  ) as typeof event.extra;
  event.breadcrumbs?.forEach((breadcrumb) => {
    if (breadcrumb.message)
      breadcrumb.message = redactTraceText(breadcrumb.message);
    breadcrumb.data = sanitizeValue(
      breadcrumb.data,
      redactTraceText
    ) as typeof breadcrumb.data;
  });
  event.spans?.forEach((span) => {
    if (span.description) span.description = redactTraceText(span.description);
    span.data = sanitizeValue(
      stripUrlValues(span.data, 5),
      redactTraceText
    ) as typeof span.data;
  });
  return event;
}

export function sanitizeSentryEvent(event: ErrorEvent): ErrorEvent {
  stripEventUrls(event);
  event.message = event.message
    ? redactSensitiveText(event.message)
    : event.message;
  event.exception?.values?.forEach((exception) => {
    if (exception.value) exception.value = redactSensitiveText(exception.value);
  });
  event.breadcrumbs?.forEach((breadcrumb) => {
    if (breadcrumb.message)
      breadcrumb.message = redactSensitiveText(breadcrumb.message);
    breadcrumb.data = sanitizeValue(breadcrumb.data) as
      Record<string, unknown> | undefined;
  });
  event.contexts = restoreTraceIds(
    sanitizeValue(event.contexts) as ErrorEvent['contexts'],
    event.contexts
  );
  event.extra = sanitizeValue(event.extra) as ErrorEvent['extra'];
  return event;
}
