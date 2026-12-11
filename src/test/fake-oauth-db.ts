import { randomUUID } from 'node:crypto';

type Row = Record<string, unknown>;
type Filter = (row: Row) => boolean;

const DEFAULTS: Record<string, Row> = {
  oauth_clients: { client_secret_hash: null, client_uri: null },
  oauth_grants: { revoked_at: null, last_used_at: null, resource: null },
  oauth_authorization_codes: { used_at: null, grant_id: null },
  oauth_tokens: { rotated_at: null },
};

export class FakeDb {
  tables: Record<string, Row[]> = {
    oauth_clients: [],
    oauth_grants: [],
    oauth_authorization_codes: [],
    oauth_tokens: [],
    accounts: [],
    profiles: [],
  };

  from(table: string): FakeQuery {
    return new FakeQuery(this, table);
  }

  find(table: string, id: unknown): Row | null {
    return this.tables[table].find((row) => row.id === id) ?? null;
  }

  embed(table: string, row: Row): Row {
    if (table === 'oauth_tokens') {
      const grant = this.find('oauth_grants', row.grant_id);
      return {
        ...row,
        grant: grant ? this.embed('oauth_grants', grant) : null,
        account: this.find('accounts', row.account_id),
      };
    }
    if (table === 'oauth_grants') {
      return { ...row, client: this.find('oauth_clients', row.client_id) };
    }
    return { ...row };
  }
}

class FakeQuery implements PromiseLike<{ data: unknown; error: null }> {
  private op: 'select' | 'insert' | 'update' | 'delete' = 'select';
  private filters: Filter[] = [];
  private payload: Row = {};
  private wantsRows = true;

  constructor(
    private readonly db: FakeDb,
    private readonly table: string
  ) {}

  select(): this {
    this.wantsRows = true;
    return this;
  }

  insert(row: Row): this {
    this.op = 'insert';
    this.payload = row;
    this.wantsRows = false;
    return this;
  }

  update(patch: Row): this {
    this.op = 'update';
    this.payload = patch;
    this.wantsRows = false;
    return this;
  }

  delete(): this {
    this.op = 'delete';
    this.wantsRows = false;
    return this;
  }

  eq(column: string, value: unknown): this {
    this.filters.push((row) => row[column] === value);
    return this;
  }

  is(column: string, value: null): this {
    this.filters.push((row) => (row[column] ?? null) === value);
    return this;
  }

  gt(column: string, value: string): this {
    this.filters.push((row) => String(row[column] ?? '') > value);
    return this;
  }

  lt(column: string, value: string): this {
    this.filters.push(
      (row) => row[column] != null && String(row[column]) < value
    );
    return this;
  }

  or(expression: string): this {
    const clauses = expression.split(',').map((clause) => {
      const [column, , value] = clause.split('.');
      return { column, value };
    });
    this.filters.push((row) =>
      clauses.some(({ column, value }) => row[column] === value)
    );
    return this;
  }

  order(): this {
    return this;
  }

  limit(): this {
    return this;
  }

  returns(): this {
    return this;
  }

  private run(): Row[] {
    const rows = this.db.tables[this.table];
    if (this.op === 'insert') {
      const row = {
        id: randomUUID(),
        created_at: new Date().toISOString(),
        ...DEFAULTS[this.table],
        ...this.payload,
      };
      rows.push(row);
      return [row];
    }

    const matched = rows.filter((row) => this.filters.every((f) => f(row)));
    if (this.op === 'update') {
      for (const row of matched) Object.assign(row, this.payload);
    }
    if (this.op === 'delete') {
      this.db.tables[this.table] = rows.filter((row) => !matched.includes(row));
    }
    return matched;
  }

  private rows(): Row[] {
    return this.run().map((row) => this.db.embed(this.table, row));
  }

  async maybeSingle<T = Row>(): Promise<{ data: T | null; error: null }> {
    return { data: (this.rows()[0] as T | undefined) ?? null, error: null };
  }

  async single<T = Row>(): Promise<{ data: T | null; error: null }> {
    return this.maybeSingle<T>();
  }

  then<A = { data: unknown; error: null }, B = never>(
    resolve?:
      ((value: { data: unknown; error: null }) => A | PromiseLike<A>) | null,
    reject?: ((reason: unknown) => B | PromiseLike<B>) | null
  ): PromiseLike<A | B> {
    const rows = this.rows();
    return Promise.resolve({
      data: this.wantsRows ? rows : null,
      error: null as null,
    }).then(resolve, reject);
  }
}
