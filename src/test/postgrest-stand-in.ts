type Row = Record<string, unknown>;

export interface SentRequest {
  method: string;
  url: string;
  path: string;
  query: URLSearchParams;
  body: Record<string, unknown> | null;
}

const split = (text: string): string[] => {
  const parts: string[] = [];
  let depth = 0;
  let quoted = false;
  let part = '';
  for (const ch of text) {
    if (ch === '"') quoted = !quoted;
    if (!quoted && ch === '(') depth += 1;
    if (!quoted && ch === ')') depth -= 1;
    if (ch === ',' && depth === 0 && !quoted) {
      parts.push(part);
      part = '';
    } else part += ch;
  }
  return [...parts, part];
};

const unquote = (text: string) => text.replace(/^"(.*)"$/, '$1');

function order(value: unknown, against: string): number {
  return typeof value === 'number'
    ? value - Number(against)
    : String(value).localeCompare(against);
}

function matches(row: Row, column: string, expression: string): boolean {
  const dot = expression.indexOf('.');
  const operator = expression.slice(0, dot);
  const raw = expression.slice(dot + 1);
  const value = row[column] ?? null;
  if (operator === 'not') return !matches(row, column, raw);
  if (operator === 'is') return String(value) === raw;
  if (value === null) return false;
  const operand = unquote(raw);
  switch (operator) {
    case 'eq':
      return String(value) === operand;
    case 'neq':
      return String(value) !== operand;
    case 'gt':
      return order(value, operand) > 0;
    case 'gte':
      return order(value, operand) >= 0;
    case 'lt':
      return order(value, operand) < 0;
    case 'lte':
      return order(value, operand) <= 0;
    case 'in':
      return split(raw.slice(1, -1)).map(unquote).includes(String(value));
    case 'ilike':
      return String(value)
        .toLowerCase()
        .includes(operand.replaceAll('%', '').toLowerCase());
    default:
      throw new Error(`stand-in has no operator ${operator}`);
  }
}

function matchesClause(row: Row, clause: string): boolean {
  const group = clause.match(/^(and|or)\((.*)\)$/);
  if (group) {
    const parts = split(group[2]);
    return group[1] === 'and'
      ? parts.every((part) => matchesClause(row, part))
      : parts.some((part) => matchesClause(row, part));
  }
  const dot = clause.indexOf('.');
  return matches(row, clause.slice(0, dot), clause.slice(dot + 1));
}

const NOT_FILTERS = new Set(['select', 'order', 'limit', 'offset']);

function answer(rows: Row[], query: URLSearchParams): Row[] {
  const found = rows.filter((row) =>
    [...query].every(([name, value]) => {
      if (NOT_FILTERS.has(name)) return true;
      return name === 'or'
        ? matchesClause(row, `or${value}`)
        : matches(row, name, value);
    })
  );
  const [column, direction] = (query.get('order') ?? '').split('.');
  if (column) {
    const sign = direction === 'desc' ? -1 : 1;
    found.sort((a, b) => sign * order(a[column], String(b[column])));
  }
  const offset = Number(query.get('offset') ?? 0);
  return found.slice(offset, offset + Number(query.get('limit') ?? Infinity));
}

/**
 * A fetch for the real Supabase client that answers table reads and
 * properties_in_bounds from `rows`, limited to the accounts the caller
 * belongs to as RLS would, and keeps every request it was sent.
 */
export function postgrestStandIn(rows: Row[], memberOf: string[]) {
  const sent: SentRequest[] = [];
  const fetchStandIn = async (
    input: RequestInfo | URL,
    init?: RequestInit
  ): Promise<Response> => {
    const url = String(input);
    const { pathname, searchParams } = new URL(url);
    const body =
      typeof init?.body === 'string'
        ? (JSON.parse(init.body) as Record<string, unknown>)
        : null;
    const path = pathname.replace('/rest/v1', '');
    sent.push({
      method: init?.method ?? 'GET',
      url,
      path,
      query: searchParams,
      body,
    });
    const visible = rows.filter((row) =>
      memberOf.includes(String(row.account_id))
    );
    if (path === '/rpc/properties_in_bounds' && body) {
      const within = visible.filter(
        (row) =>
          row.account_id === body.p_account_id &&
          typeof row.latitude === 'number' &&
          typeof row.longitude === 'number' &&
          row.latitude >= Number(body.p_min_lat) &&
          row.latitude <= Number(body.p_max_lat) &&
          row.longitude >= Number(body.p_min_lng) &&
          row.longitude <= Number(body.p_max_lng)
      );
      return Response.json(answer(within, searchParams));
    }
    if (path === '/properties') {
      const found = answer(visible, searchParams);
      return Response.json(found, {
        headers: { 'content-range': `0-${found.length}/${found.length}` },
      });
    }
    throw new Error(`stand-in has no ${path}`);
  };
  return { fetch: fetchStandIn, sent };
}
