import type { ErrorEvent, init } from '@sentry/react-native';

type InitOptions = Parameters<typeof init>[0];
type Breadcrumb = Parameters<NonNullable<InitOptions['beforeBreadcrumb']>>[0];
type TransactionEvent = Parameters<
  NonNullable<InitOptions['beforeSendTransaction']>
>[0];

const SENSITIVE_KEY =
  /(?:authorization|cookie|token|secret|password|phone|email|message|body|payload|content|address|contact)/i;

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

export function redactSensitiveText(value: string): string {
  return stripUrlQueries(value)
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]')
    .replace(/\bBearer\s+[^\s,;]+/gi, 'Bearer [token]')
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[jwt]')
    .replace(/(?:\+?\d[\s().-]*){8,}/g, '[phone]')
    .replace(/\b(?:[A-F0-9]{32,}|[A-Za-z0-9_-]{40,})\b/gi, '[token]');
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
    message: breadcrumb.message && stripUrlQueries(breadcrumb.message),
    data: stripUrlValues(breadcrumb.data, 2) as Breadcrumb['data'],
  };
}

function stripEventUrls(event: ErrorEvent | TransactionEvent): void {
  delete event.request;
  if (event.transaction) event.transaction = stripUrlQueries(event.transaction);
  event.breadcrumbs = event.breadcrumbs?.map(sanitizeSentryBreadcrumb);
  event.contexts = stripUrlValues(event.contexts, 5) as ErrorEvent['contexts'];
  event.tags = stripUrlValues(event.tags, 5) as ErrorEvent['tags'];
  event.extra = stripUrlValues(event.extra, 5) as ErrorEvent['extra'];
}

export function sanitizeSentryTransaction(
  event: TransactionEvent
): TransactionEvent {
  stripEventUrls(event);
  event.spans?.forEach((span) => {
    if (span.description) span.description = stripUrlQueries(span.description);
    span.data = stripUrlValues(span.data, 5) as typeof span.data;
  });
  return event;
}

export function sanitizeSentryEvent(event: ErrorEvent): ErrorEvent {
  stripEventUrls(event);
  event.user = event.user?.id ? { id: String(event.user.id) } : undefined;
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
  event.contexts = sanitizeValue(event.contexts) as ErrorEvent['contexts'];
  event.extra = sanitizeValue(event.extra) as ErrorEvent['extra'];
  return event;
}
