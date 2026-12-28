const TRACE_ID_FORMATS: Array<[string, RegExp]> = [
  ['trace_id', /^[\da-f]{32}$/i],
  ['span_id', /^[\da-f]{16}$/i],
  ['parent_span_id', /^[\da-f]{16}$/i],
];

export function restoreTraceIds<T extends { trace?: object } | undefined>(
  sanitized: T,
  original: T
): T {
  const target = sanitized?.trace as Record<string, unknown> | undefined;
  const source = original?.trace as Record<string, unknown> | undefined;
  if (!target || !source) return sanitized;

  for (const [key, format] of TRACE_ID_FORMATS) {
    const id = source[key];
    if (typeof id === 'string' && format.test(id)) target[key] = id;
  }
  return sanitized;
}
