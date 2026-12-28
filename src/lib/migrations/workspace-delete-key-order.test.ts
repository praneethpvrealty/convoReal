import { execFileSync } from 'node:child_process';
import {
  chownSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const DIR = join(process.cwd(), 'supabase/migrations');
const MIGRATION = '20261228105000_deal_guards_allow_workspace_delete.sql';
const BUILT_ON = '20261227100200_login_delete_keeps_workspace_rows.sql';
const PREVIOUS = {
  deal_events_immutable: BUILT_ON,
  deal_updates_immutable: BUILT_ON,
  enforce_deal_document_lifecycle: BUILT_ON,
  deal_co_broker_payouts_guard: '20260928054500_deal_co_broking_hardening.sql',
} as const;
type Guard = keyof typeof PREVIOUS;
const guards = Object.keys(PREVIOUS) as Guard[];

const TRANCHES = 'deal_payment_tranches_guard';
const TRANCHES_BEFORE = '20260924150100_deal_payment_tranches_guards.sql';
const NOT_COVERED_HERE = ['guard_pipeline_stage_delete'];

const prefix = (name: string) => Number(name.slice(0, name.indexOf('_')));
const read = (name: string) =>
  readFileSync(join(DIR, name), 'utf8').replace(/--[^\n]*/g, '');
const migrations = readdirSync(DIR)
  .filter((name) => name.endsWith('.sql'))
  .sort((a, b) => prefix(a) - prefix(b))
  .map(read);
const migration = read(MIGRATION);

function functionIn(sql: string, name: string): string | null {
  const start = sql.search(
    new RegExp(`^CREATE OR REPLACE FUNCTION (public\\.)?${name}\\(`, 'm')
  );
  return start === -1
    ? null
    : sql.slice(start, sql.indexOf('\n$$;', start) + 4);
}

function latestFunction(name: string): string {
  const found = migrations.map((sql) => functionIn(sql, name)).filter(Boolean);
  if (found.length === 0) throw new Error(`${name} is not in any migration`);
  return found.at(-1)!;
}

const triggers = [
  ...new Map(
    migrations.flatMap((sql) =>
      [
        ...sql.matchAll(
          /CREATE (?:OR REPLACE )?TRIGGER (\w+)\s+BEFORE ([^;]*?) ON ([\w.]+)[^;]*?EXECUTE FUNCTION (?:public\.)?(\w+)\(\);/g
        ),
      ].map(([statement, name, events, table, guard]) => [
        name,
        { statement, events, table, guard },
      ])
    )
  ).values(),
];

const ASKS_FOR_THE_WORKSPACE =
  /\s+(?:AND|OR NOT) EXISTS \(SELECT 1 FROM accounts a WHERE a\.id = OLD\.account_id\)/g;

describe('[ACC-034] the guards on a deal’s kept records, as written', () => {
  it.each(guards)('%s gains the workspace test and nothing else', (name) => {
    const body = functionIn(migration, name)!;
    expect(body.match(ASKS_FOR_THE_WORKSPACE)).toHaveLength(1);
    expect(body).toContain('SECURITY DEFINER\nSET search_path = public');
    const words = (sql: string) =>
      sql
        .replace('SECURITY DEFINER', '')
        .replace('FUNCTION public.', 'FUNCTION ')
        .split(/\s+/);
    expect(words(body.replace(ASKS_FOR_THE_WORKSPACE, ''))).toEqual(
      words(functionIn(read(PREVIOUS[name]), name)!)
    );
    expect(migration).toContain(
      `REVOKE ALL ON FUNCTION public.${name}() FROM PUBLIC, anon, authenticated;`
    );
  });

  it('holds for every workspace trigger that can refuse a delete, including a later one', () => {
    const refusing = triggers
      .filter(
        ({ events, table }) =>
          /\bDELETE\b/.test(events) && !table.startsWith('auth.')
      )
      .map(({ guard }) => guard)
      .filter((guard) => latestFunction(guard).includes('RAISE EXCEPTION'));
    expect(refusing).toEqual(expect.arrayContaining(guards));
    expect(
      refusing.filter(
        (guard) =>
          !NOT_COVERED_HERE.includes(guard) &&
          !latestFunction(guard).match(ASKS_FOR_THE_WORKSPACE)
      )
    ).toEqual([]);
  });

  it('does not run before the migration it is built on', () => {
    expect(migration.replace(/\s+/g, ' ').trim()).toMatch(
      /^DO \$\$ BEGIN IF NOT EXISTS \( SELECT 1 FROM pg_trigger WHERE tgrelid = 'auth\.users'::regclass AND tgname = 'hand_over_workspace_rows' \) THEN RAISE EXCEPTION 'Apply 20261227100200_login_delete_keeps_workspace_rows\.sql first'; END IF; END \$\$;/
    );
  });

  it('can be applied by the Supabase connector, which holds some statements', () => {
    expect(readFileSync(join(DIR, MIGRATION), 'utf8')).not.toMatch(/\bdrop\b/i);
  });
});

const TABLES = [
  'deals',
  'deal_documents',
  'deal_events',
  'deal_updates',
  'deal_co_broker_payouts',
  'deal_payment_tranches',
] as const;
const ORDERS = {
  'built by the migrations': TABLES,
  'restored from pg_dump': [...TABLES].sort(),
};
type Order = keyof typeof ORDERS;
const orders = Object.keys(ORDERS) as Order[];

const LOCKED =
  'An approved, executed or superseded document is superseded, not deleted';
const RECEIVED = 'A tranche with money received cannot be removed';
const KEPT = {
  'timeline event': ['deal_events', 'deal_events are immutable'],
  'published update': ['deal_updates', 'deal_updates are immutable'],
  'approved document': ['deal_documents', LOCKED],
  'executed document': ['deal_documents', LOCKED],
  'superseded document': ['deal_documents', LOCKED],
  'paid payout': [
    'deal_co_broker_payouts',
    'A payout that has been paid cannot be removed',
  ],
  'received tranche': ['deal_payment_tranches', RECEIVED],
  'part-received tranche': ['deal_payment_tranches', RECEIVED],
} as const;
const LOOSE = {
  'draft document': 'deal_documents',
  'unlabelled document': 'deal_documents',
  'unpaid payout': 'deal_co_broker_payouts',
  'scheduled tranche': 'deal_payment_tranches',
} as const;
const records = [...Object.keys(KEPT), ...Object.keys(LOOSE)].sort();
const recordsOf = (workspace: string) =>
  records.map((name) => `${workspace}: ${name}`);

const id = (name: string) => `md5('${name}')::uuid`;
const seed = (workspace: string) => {
  const owner = `${id(workspace)}, ${id(`${workspace} deal`)}`;
  const paying = `${id(workspace)}, ${id(`${workspace} paying deal`)}`;
  return `
INSERT INTO accounts VALUES (${id(workspace)}, '${workspace}');
INSERT INTO deals VALUES
  (${id(`${workspace} deal`)}, ${id(workspace)}),
  (${id(`${workspace} paying deal`)}, ${id(workspace)});
INSERT INTO deal_events VALUES (${owner}, 'timeline event');
INSERT INTO deal_updates VALUES (${owner}, 'published update');
INSERT INTO deal_documents (account_id, deal_id, name, status, superseded_by) VALUES
  (${owner}, 'approved document', 'approved', NULL),
  (${owner}, 'executed document', 'executed', NULL),
  (${owner}, 'superseded document', 'reviewed', gen_random_uuid()),
  (${owner}, 'draft document', 'draft', NULL),
  (${owner}, 'unlabelled document', NULL, NULL);
INSERT INTO deal_co_broker_payouts (account_id, deal_id, name, paid_at, paid_amount) VALUES
  (${owner}, 'paid payout', current_date, 5),
  (${owner}, 'unpaid payout', NULL, NULL);
INSERT INTO deal_payment_tranches VALUES
  (${paying}, 'received tranche', current_date, NULL),
  (${paying}, 'part-received tranche', NULL, 5),
  (${paying}, 'scheduled tranche', NULL, NULL);`;
};

const schema = `
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE SCHEMA auth;
CREATE TABLE auth.users (id uuid PRIMARY KEY);
CREATE TABLE profiles (id uuid PRIMARY KEY);
CREATE TABLE accounts (id uuid PRIMARY KEY, name text);
CREATE TABLE contacts (id uuid PRIMARY KEY);
CREATE TABLE deals (id uuid PRIMARY KEY, account_id uuid);
CREATE TABLE deal_stakeholders (id uuid, deal_id uuid, role text);
CREATE TABLE deal_events (account_id uuid, deal_id uuid, name text, actor_id uuid);
CREATE TABLE deal_updates (account_id uuid, deal_id uuid, name text, published_by uuid);
CREATE TABLE deal_documents (
  account_id uuid, deal_id uuid, name text, status text, superseded_by uuid,
  uploaded_by uuid, contact_id uuid, id uuid DEFAULT gen_random_uuid()
);
CREATE TABLE deal_co_broker_payouts (
  account_id uuid, deal_id uuid, name text, stakeholder_id uuid, paid_at date, paid_amount numeric
);
CREATE TABLE deal_payment_tranches (
  account_id uuid, deal_id uuid, name text, received_at date, received_amount numeric
);
CREATE VIEW records AS SELECT a.name || ': ' || r.name AS record FROM (
  ${TABLES.slice(1)
    .map((table) => `SELECT account_id, name FROM ${table}`)
    .join(' UNION ALL ')}
) r LEFT JOIN accounts a ON a.id = r.account_id;
ALTER TABLE accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE deals ENABLE ROW LEVEL SECURITY;
GRANT ALL ON ALL TABLES IN SCHEMA public TO authenticated;
${seed('ours')}
${seed('theirs')}
`;

const guardTriggers = triggers
  .filter(({ guard }) => [...guards, TRANCHES].includes(guard))
  .map(({ statement }) => statement)
  .join('\n');

const keysIn = (order: Order) =>
  [
    ...ORDERS[order].map(
      (table) =>
        `ALTER TABLE ${table} ADD FOREIGN KEY (account_id) REFERENCES accounts ON DELETE CASCADE;`
    ),
    ...TABLES.slice(1).map(
      (table) =>
        `ALTER TABLE ${table} ADD FOREIGN KEY (deal_id) REFERENCES deals ON DELETE CASCADE;`
    ),
  ].join('\n');

const bin = [
  ...(process.env.PATH ?? '').split(':'),
  ...(existsSync('/usr/lib/postgresql')
    ? readdirSync('/usr/lib/postgresql')
        .sort((a, b) => Number(b) - Number(a))
        .map((version) => `/usr/lib/postgresql/${version}/bin`)
    : []),
].find((dir) => dir !== '' && existsSync(join(dir, 'initdb')));

const isRoot = process.getuid?.() === 0;
const serverUser = isRoot
  ? readFileSync('/etc/passwd', 'utf8').match(/^postgres:[^:]*:(\d+):(\d+):/m)
  : null;
const canRunPostgres = bin !== undefined && (!isRoot || serverUser !== null);

describe.skipIf(!canRunPostgres)(
  '[ACC-034] deleting a workspace, with its keys in either order',
  () => {
    let dir = '';
    let started = false;

    const run = (command: string, args: string[], input = '') =>
      execFileSync(join(bin!, command), args, {
        input,
        cwd: dir,
        encoding: 'utf8',
        stdio: ['pipe', command === 'psql' ? 'pipe' : 'ignore', 'pipe'],
        ...(serverUser && {
          uid: Number(serverUser[1]),
          gid: Number(serverUser[2]),
        }),
      });

    const sql = (database: string, input: string) =>
      run(
        'psql',
        [
          ...['-XqAt', '-v', 'ON_ERROR_STOP=1'],
          ...['-h', dir, '-U', 'postgres', database],
        ],
        input
      ).trim();

    const attempt = (
      order: Order,
      statement: string,
      { database = 'postgres', role = 'postgres' } = {}
    ) =>
      JSON.parse(
        sql(
          database,
          `BEGIN;
          ${keysIn(order)}
          CREATE TEMP TABLE refusal (reason text) ON COMMIT DROP;
          GRANT INSERT ON refusal TO authenticated;
          SET LOCAL ROLE ${role};
          DO $attempt$ BEGIN
            ${statement};
          EXCEPTION WHEN integrity_constraint_violation THEN
            INSERT INTO refusal VALUES (SQLERRM);
          END $attempt$;
          RESET ROLE;
          SELECT json_build_object(
            'refusal', (SELECT reason FROM refusal),
            'left', (SELECT json_agg(record ORDER BY record COLLATE "C") FROM records)
          );
          ROLLBACK;`
        )
      ) as { refusal: string | null; left: string[] };

    const everything = [...recordsOf('ours'), ...recordsOf('theirs')];
    const deleteWorkspace = `DELETE FROM accounts WHERE name = 'ours'`;
    const inEveryOrder = <T>(cases: T[]) =>
      orders.flatMap((order) => cases.map((item) => ({ order, item })));

    beforeAll(() => {
      dir = mkdtempSync(join(tmpdir(), 'key-order-'));
      if (serverUser) {
        chownSync(dir, Number(serverUser[1]), Number(serverUser[2]));
      }
      const data = join(dir, 'data');
      run('initdb', ['-D', data, '-U', 'postgres', '-A', 'trust', '--no-sync']);
      run('pg_ctl', [
        ...['-D', data, '-w', '-l', join(dir, 'log')],
        ...['-o', `-F -k ${dir} -c listen_addresses=''`, 'start'],
      ]);
      started = true;
      sql('postgres', schema);
      sql('postgres', 'CREATE DATABASE previous TEMPLATE postgres;');
      sql(
        'previous',
        guards
          .map((name) => functionIn(read(PREVIOUS[name]), name))
          .concat(latestFunction(TRANCHES))
          .join('\n') + guardTriggers
      );
      sql(
        'postgres',
        [...guards, TRANCHES].map(latestFunction).join('\n') + guardTriggers
      );
    }, 60_000);

    afterAll(() => {
      if (started) {
        run('pg_ctl', ['-D', join(dir, 'data'), '-m', 'immediate', 'stop']);
      }
      if (dir) rmSync(dir, { recursive: true, force: true });
    });

    it('was refused by the guards before this change once a dump was restored', () => {
      const previous = { database: 'previous' };
      expect(
        attempt('built by the migrations', deleteWorkspace, previous)
      ).toEqual({ refusal: null, left: recordsOf('theirs') });
      expect(
        attempt('restored from pg_dump', deleteWorkspace, previous)
      ).toEqual({ refusal: KEPT['paid payout'][1], left: everything });
    });

    it.each(orders)(
      'was refused for a received tranche whatever the order, here %s',
      (order) => {
        const before = functionIn(read(TRANCHES_BEFORE), TRANCHES)!;
        expect(attempt(order, `${before} ${deleteWorkspace}`)).toEqual({
          refusal: RECEIVED,
          left: everything,
        });
      }
    );

    it.each(orders)(
      'takes the workspace’s records and no other’s when %s',
      (order) => {
        expect(attempt(order, deleteWorkspace)).toEqual({
          refusal: null,
          left: recordsOf('theirs'),
        });
      }
    );

    it.each(
      inEveryOrder(Object.keys(KEPT) as (keyof typeof KEPT)[]).flatMap((row) =>
        ['postgres', 'authenticated'].map((role) => ({ ...row, role }))
      )
    )(
      'still refuses $role to delete a $item while its workspace exists, $order',
      ({ order, item, role }) => {
        const [table, reason] = KEPT[item];
        expect(
          attempt(order, `DELETE FROM ${table} WHERE name = '${item}'`, {
            role,
          })
        ).toEqual({ refusal: reason, left: everything });
      }
    );

    it.each(inEveryOrder(Object.keys(LOOSE) as (keyof typeof LOOSE)[]))(
      'still lets a $item be deleted, $order',
      ({ order, item }) => {
        expect(
          attempt(order, `DELETE FROM ${LOOSE[item]} WHERE name = '${item}'`)
        ).toEqual({
          refusal: null,
          left: everything.filter((record) => !record.endsWith(`: ${item}`)),
        });
      }
    );

    it.each(orders)(
      'still lets a deleted deal take its records, %s',
      (order) => {
        expect(
          attempt(order, `DELETE FROM deals WHERE id = ${id('ours deal')}`)
        ).toEqual({
          refusal: null,
          left: everything.filter(
            (record) =>
              record.startsWith('theirs: ') || record.endsWith(' tranche')
          ),
        });
      }
    );

    it.each(orders)(
      'still refuses to delete a deal that has received money, %s',
      (order) => {
        expect(
          attempt(
            order,
            `DELETE FROM deals WHERE id = ${id('ours paying deal')}`
          )
        ).toEqual({ refusal: RECEIVED, left: everything });
      }
    );

    it.each([
      [`deal_events SET name = 'x'`, 'deal_events are immutable'],
      [`deal_updates SET name = 'x'`, 'deal_updates are immutable'],
      [
        `deal_documents SET name = 'x' WHERE superseded_by IS NOT NULL`,
        'A superseded document cannot change',
      ],
      [
        `deal_documents SET status = 'draft' WHERE status = 'executed'`,
        'Document status only moves forward',
      ],
      [
        `deal_co_broker_payouts SET paid_at = NULL, paid_amount = NULL WHERE paid_at IS NOT NULL`,
        'A paid payout cannot be marked unpaid. Correct the amount or date instead',
      ],
    ])('still refuses UPDATE %s', (change, reason) => {
      expect(attempt('restored from pg_dump', `UPDATE ${change}`)).toEqual({
        refusal: reason,
        left: everything,
      });
    });
  }
);
