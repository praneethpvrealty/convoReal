import { splitClauses } from '@/test/memory-supabase';
import { runSql, SqlError } from './cluster';

/**
 * The few supabase-js calls the code under test makes, sent to the local
 * database. Like PostgREST, each request is its own transaction under the
 * caller's role and JWT claims, so grants, RLS policies, triggers and
 * constraints all apply. PostgREST and Supabase Auth themselves are not here.
 */

type Row = Record<string, unknown>;
export interface Request {
  table: string;
  action: 'select' | 'insert' | 'update' | 'delete';
  values: Row | null;
}
export interface Hooks {
  before?: (request: Request) => Promise<void> | void;
  after?: (request: Request) => Promise<void> | void;
}

const name = (value: string) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(value))
    throw new Error(`Unsupported name ${value}`);
  return `"${value}"`;
};
export const literal = (value: unknown): string =>
  value === null || value === undefined
    ? 'NULL'
    : `'${String(value).replace(/'/g, "''")}'`;

// The column each embedded table is reached through.
const LINKS: Record<string, string> = {
  accounts: 'account_id',
  contacts: 'contact_id',
  liaisons: 'liaison_id',
  properties: 'property_id',
};

/** One column, or `alias:table(columns)` as the linked row or null. */
function column(table: string, text: string): string {
  if (text === '*') return `${name(table)}.*`;
  const embed = /^(\w+):(\w+)(?:!inner)?\((.*)\)$/.exec(text);
  if (!embed) return `${name(table)}.${name(text)}`;
  const [, alias, linked, list] = embed;
  const inner = splitClauses(list).map((c) => column(linked, c.trim()));
  return `(SELECT to_json(e) FROM (SELECT ${inner.join(', ')} FROM public.${name(linked)}
    WHERE id = ${name(table)}.${name(LINKS[linked])}) e) AS ${name(alias)}`;
}

// prettier-ignore
const OPERATORS: Record<string, string> = {
  eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=',
};
function compare(key: string, operator: string, value: unknown): string {
  if (operator === 'is') {
    return `${name(key)} IS ${value === null || value === 'null' ? 'NULL' : value ? 'TRUE' : 'FALSE'}`;
  }
  const symbol = OPERATORS[operator];
  if (!symbol) throw new Error(`Unsupported operator ${operator}`);
  return `${name(key)} ${symbol} ${literal(value)}`;
}

/** A PostgREST filter such as `a.eq.1,and(b.is.null,c.eq."2")`. */
function clause(text: string): string {
  const group = /^(and|or)\((.*)\)$/.exec(text);
  if (group) {
    const parts = splitClauses(group[2]).map(clause);
    return `(${parts.join(group[1] === 'and' ? ' AND ' : ' OR ')})`;
  }
  const [key, operator, ...rest] = text.split('.');
  return compare(key, operator, rest.join('.').replace(/^"(.*)"$/, '$1'));
}

export function localClient(
  socketDir: string,
  userId: string | null,
  hooks: Hooks = {}
) {
  const role = userId ? 'authenticated' : 'service_role';
  const claims = JSON.stringify({ sub: userId, role });

  function from(table: string) {
    const request: Request = { table, action: 'select', values: null };
    const filters: string[] = [];
    let columns: string | null = null;
    const order: string[] = [];
    let limit = '';

    const statement = () => {
      const target = `public.${name(table)}`;
      const where = filters.length ? ` WHERE ${filters.join(' AND ')}` : '';
      const picked = columns
        ? splitClauses(columns).map((c) => column(table, c.trim()))
        : [];
      if (request.action === 'select') {
        const sorted = order.length ? ` ORDER BY ${order.join(', ')}` : '';
        return `SELECT ${picked.join(', ')} FROM ${target}${where}${sorted}${limit}`;
      }
      const returning = picked.length ? ` RETURNING ${picked.join(', ')}` : '';
      if (request.action === 'delete') {
        return `DELETE FROM ${target}${where}${returning}`;
      }
      const keys = Object.keys(request.values!).map(name).join(', ');
      // jsonb_populate_record converts each value to its column's type, as
      // PostgREST does with a JSON body.
      const source = `SELECT ${keys} FROM jsonb_populate_record(NULL::${target}, ${literal(JSON.stringify(request.values))}::jsonb)`;
      return request.action === 'insert'
        ? `INSERT INTO ${target} (${keys}) ${source}${returning}`
        : `UPDATE ${target} SET (${keys}) = (${source})${where}${returning}`;
    };

    const execute = async () => {
      await hooks.before?.(request);
      const sql = statement();
      const body = columns
        ? `WITH result AS (${sql}) SELECT COALESCE(json_agg(result), '[]') FROM result;`
        : `${sql};`;
      try {
        const output = await runSql(
          socketDir,
          `BEGIN;
           SET LOCAL ROLE ${role};
           DO $claims$ BEGIN PERFORM set_config('request.jwt.claims', ${literal(claims)}, TRUE); END $claims$;
           ${body}
           COMMIT;`
        );
        const data = columns ? (JSON.parse(output) as Row[]) : null;
        await hooks.after?.(request);
        return { data, error: null };
      } catch (error) {
        if (!(error instanceof SqlError)) throw error;
        return {
          data: null,
          error: { code: error.code, message: error.message },
        };
      }
    };

    const query = {
      select(list: string) {
        columns = list;
        return query;
      },
      insert(values: Row) {
        Object.assign(request, { action: 'insert', values });
        return query;
      },
      update(values: Row) {
        Object.assign(request, { action: 'update', values });
        return query;
      },
      delete() {
        request.action = 'delete';
        return query;
      },
      eq(key: string, value: unknown) {
        filters.push(compare(key, 'eq', value));
        return query;
      },
      neq(key: string, value: unknown) {
        filters.push(compare(key, 'neq', value));
        return query;
      },
      gt(key: string, value: unknown) {
        filters.push(compare(key, 'gt', value));
        return query;
      },
      gte(key: string, value: unknown) {
        filters.push(compare(key, 'gte', value));
        return query;
      },
      lt(key: string, value: unknown) {
        filters.push(compare(key, 'lt', value));
        return query;
      },
      lte(key: string, value: unknown) {
        filters.push(compare(key, 'lte', value));
        return query;
      },
      is(key: string, value: unknown) {
        filters.push(compare(key, 'is', value));
        return query;
      },
      not(key: string, operator: string, value: unknown) {
        filters.push(`NOT (${compare(key, operator, value)})`);
        return query;
      },
      in(key: string, values: unknown[]) {
        filters.push(
          values.length
            ? `${name(key)} IN (${values.map(literal).join(', ')})`
            : 'FALSE'
        );
        return query;
      },
      or(expression: string) {
        filters.push(clause(`or(${expression})`));
        return query;
      },
      order(
        key: string,
        options: { ascending?: boolean; nullsFirst?: boolean } = {}
      ) {
        const descending = options.ascending === false;
        const nullsFirst = options.nullsFirst ?? descending;
        order.push(
          `${name(key)} ${descending ? 'DESC' : 'ASC'} NULLS ${nullsFirst ? 'FIRST' : 'LAST'}`
        );
        return query;
      },
      limit(count: number) {
        limit = ` LIMIT ${Number(count)}`;
        return query;
      },
      async maybeSingle() {
        const { data, error } = await execute();
        return { data: data?.[0] ?? null, error };
      },
      then<T>(
        resolve: (value: Awaited<ReturnType<typeof execute>>) => T,
        reject?: (reason: unknown) => T
      ) {
        return execute().then(resolve, reject);
      },
    };
    return query;
  }
  return { from };
}
