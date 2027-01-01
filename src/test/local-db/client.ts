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
  action: 'select' | 'insert' | 'update';
  values: Row | null;
}
export interface Hooks {
  before?: (request: Request) => Promise<void> | void;
  after?: (request: Request) => Promise<void> | void;
}

const name = (value: string) => {
  if (!/^[a-z_]+$/.test(value)) throw new Error(`Unsupported name ${value}`);
  return `"${value}"`;
};
export const literal = (value: unknown): string =>
  value === null || value === undefined
    ? 'NULL'
    : `'${String(value).replace(/'/g, "''")}'`;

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

    const statement = () => {
      const target = `public.${name(table)}`;
      const where = filters.length ? ` WHERE ${filters.join(' AND ')}` : '';
      const picked = columns
        ? columns.split(',').map((c) => name(c.trim()))
        : [];
      if (request.action === 'select') {
        return `SELECT ${picked.join(', ')} FROM ${target}${where}`;
      }
      const keys = Object.keys(request.values!).map(name).join(', ');
      // jsonb_populate_record converts each value to its column's type, as
      // PostgREST does with a JSON body.
      const source = `SELECT ${keys} FROM jsonb_populate_record(NULL::${target}, ${literal(JSON.stringify(request.values))}::jsonb)`;
      const returning = picked.length ? ` RETURNING ${picked.join(', ')}` : '';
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
      eq(column: string, value: unknown) {
        filters.push(`${name(column)} = ${literal(value)}`);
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
