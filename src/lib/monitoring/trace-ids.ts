type Fields = Record<string, unknown>;

const TRACE_ID_FORMATS: Array<[string, RegExp]> = [
  ['trace_id', /^[\da-f]{32}$/i],
  ['span_id', /^[\da-f]{16}$/i],
  ['parent_span_id', /^[\da-f]{16}$/i],
];

function restoreIds(target: Fields, source: Fields): void {
  for (const [key, format] of TRACE_ID_FORMATS) {
    const id = source[key];
    if (typeof id === 'string' && format.test(id)) target[key] = id;
  }
}

export function restoreTraceIds<T extends { trace?: object } | undefined>(
  sanitized: T,
  original: T
): T {
  const target = sanitized?.trace as Fields | undefined;
  const source = original?.trace as Fields | undefined;
  if (!target || !source) return sanitized;

  restoreIds(target, source);
  const { links } = source;
  if (Array.isArray(links) && Array.isArray(target.links)) {
    target.links.forEach((link, index) => restoreIds(link, links[index] ?? {}));
  }
  return sanitized;
}
