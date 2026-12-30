import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  canRunPostgres,
  latestFunction,
  scratchPostgres,
} from '@/lib/migrations/scratch-postgres';
import {
  loadAccountUnderTest,
  trackCreatedTemplates,
} from '../../e2e/support/account-under-test.mjs';

type Row = Record<string, unknown>;
type Tables = Record<string, Row[]>;

const ENV = { E2E_EMAIL: 'Harness@example.test' };
const CONTEXT = { accountId: 'ws-1', userId: 'login-1' };

const template = (over: Row = {}): Row => ({
  id: 't-1',
  account_id: 'ws-1',
  user_id: 'login-1',
  name: 'synthetic_template',
  language: 'kn',
  status: 'DRAFT',
  meta_template_id: null,
  body_text: 'original',
  footer_text: null,
  buttons: null,
  rejection_reason: null,
  translation_reviewed_at: null,
  translation_reviewed_by: null,
  updated_at: 'v1',
  ...over,
});

let edits = 1;
const edit = (row: Row, values: Row) =>
  Object.assign(row, values, { updated_at: `v${(edits += 1)}` });

function fakeAdmin(users: Row[] = [], seed: Tables = {}) {
  const tables: Tables = {
    profiles: [{ id: 'p-1', user_id: 'login-1', account_id: 'ws-1' }],
    accounts: [{ id: 'ws-1', default_language: 'en' }],
    message_templates: [],
    ...seed,
  };
  const deleted: unknown[] = [];
  const faults = {
    table: '',
    page: 0,
    deleteNothing: false,
    beforeWrite: () => {},
  };
  const from = (table: string) => {
    const filters: ((row: Row) => boolean)[] = [];
    let deleting = false;
    let change: Row | null = null;
    const run = () => {
      if (faults.table === table) {
        return { data: null, error: { message: `${table} unavailable` } };
      }
      if (deleting || change) faults.beforeWrite();
      const rows = tables[table].filter((row) => filters.every((f) => f(row)));
      if (change) {
        for (const row of rows) edit(row, change);
      }
      if (!deleting) {
        return { data: rows.map((row) => ({ ...row })), error: null };
      }
      if (faults.deleteNothing) return { data: [], error: null };
      tables[table] = tables[table].filter((row) => !rows.includes(row));
      deleted.push(...rows.map((row) => row.id));
      return { data: rows, error: null };
    };
    const equals = (column: string, value: unknown) => {
      filters.push((row) => row[column] === value);
      return query;
    };
    const query = {
      select: () => query,
      eq: equals,
      is: equals,
      update: (values: Row) => {
        change = values;
        return query;
      },
      delete: () => {
        deleting = true;
        return query;
      },
      then: (resolve: (value: unknown) => unknown) =>
        Promise.resolve(run()).then(resolve),
    };
    return query;
  };
  const listUsers = async ({
    page,
    perPage,
  }: {
    page: number;
    perPage: number;
  }) =>
    faults.page === page
      ? { data: { users: [] }, error: { message: 'list failed' } }
      : {
          data: {
            users: users.slice((page - 1) * perPage, page * perPage),
            total: users.length,
          },
          error: null,
        };
  return {
    admin: { from, auth: { admin: { listUsers } } },
    tables,
    deleted,
    faults,
  };
}

const harness = { id: 'login-1', email: 'harness@example.test' };
const strangers = Array.from({ length: 1500 }, (_, n) => ({
  id: `other-${n}`,
  email: `other-${n}@example.test`,
}));

describe('finding the account under test', () => {
  it('finds a login beyond the first thousand', async () => {
    const { admin } = fakeAdmin([...strangers, harness]);
    expect(await loadAccountUnderTest(admin, ENV)).toMatchObject({
      userId: 'login-1',
      profileId: 'p-1',
      accountId: 'ws-1',
    });
  });

  it('accepts matching ids from the environment', async () => {
    const { admin } = fakeAdmin([harness]);
    await expect(
      loadAccountUnderTest(admin, {
        ...ENV,
        E2E_USER_ID: 'login-1',
        E2E_ACCOUNT_ID: 'ws-1',
      })
    ).resolves.toMatchObject(CONTEXT);
  });

  it.each<[string, Row[], Tables, Record<string, string>, string]>([
    ['no email', [harness], {}, { E2E_EMAIL: '' }, 'E2E_EMAIL is not set'],
    ['no login', strangers, {}, {}, 'found 0'],
    [
      'two logins on different pages',
      [harness, ...strangers, { ...harness, id: 'login-2' }],
      {},
      {},
      'found 2',
    ],
    ['another user id', [harness], {}, { E2E_USER_ID: 'x' }, 'E2E_USER_ID'],
    [
      'another account id',
      [harness],
      {},
      { E2E_ACCOUNT_ID: 'x' },
      'E2E_ACCOUNT_ID',
    ],
    ['no profile', [harness], { profiles: [] }, {}, 'found 0'],
    [
      'two profiles',
      [harness],
      {
        profiles: ['ws-1', 'ws-2'].map((id) => ({
          id,
          user_id: 'login-1',
          account_id: id,
        })),
      },
      {},
      'found 2',
    ],
    ['no workspace', [harness], { accounts: [] }, {}, 'found 0'],
  ])('stops for %s', async (_name, users, tables, env, message) => {
    const { admin } = fakeAdmin(users, tables);
    await expect(
      loadAccountUnderTest(admin, { ...ENV, ...env })
    ).rejects.toThrow(message);
  });

  it('stops when a later page or a table cannot be read', async () => {
    const paged = fakeAdmin([harness, ...strangers]);
    paged.faults.page = 2;
    await expect(loadAccountUnderTest(paged.admin, ENV)).rejects.toThrow(
      'page 2'
    );
    for (const table of ['profiles', 'accounts']) {
      const { admin, faults } = fakeAdmin([harness]);
      faults.table = table;
      await expect(loadAccountUnderTest(admin, ENV)).rejects.toThrow(
        `${table} unavailable`
      );
    }
  });
});

describe('cleaning up test templates', () => {
  async function recorded() {
    const fake = fakeAdmin();
    const tracked = await trackCreatedTemplates(fake.admin, CONTEXT, 'kn');
    fake.tables.message_templates.push(template());
    await tracked.record('t-1');
    const row = () => fake.tables.message_templates[0];
    const submit = (metaId: string | null) => {
      edit(row(), { status: 'PENDING', meta_template_id: metaId });
      tracked.acceptSubmission({ ...row() });
    };
    return { ...fake, tracked, row, submit };
  }

  it('stops before the run when the language already has templates', async () => {
    const { admin, deleted } = fakeAdmin([], {
      message_templates: [template({ id: 'real' })],
    });
    await expect(trackCreatedTemplates(admin, CONTEXT, 'kn')).rejects.toThrow(
      'already has 1 kn templates'
    );
    expect(deleted).toEqual([]);
  });

  it('stops before the run when the templates cannot be read', async () => {
    const { admin, faults } = fakeAdmin();
    faults.table = 'message_templates';
    await expect(trackCreatedTemplates(admin, CONTEXT, 'kn')).rejects.toThrow(
      'unavailable'
    );
  });

  it.each([
    [{}, 'kn'],
    [{ accountId: 'ws-1' }, 'kn'],
    [CONTEXT, ''],
  ])('stops without a full scope', async (context, language) => {
    const { admin } = fakeAdmin();
    await expect(
      trackCreatedTemplates(admin, context, language)
    ).rejects.toThrow('no account, login or language');
  });

  it.each([null, 'dry-run-1'])(
    'deletes the recorded draft with Meta id %s',
    async (metaId) => {
      const { deleted, tracked, submit } = await recorded();
      submit(metaId);
      expect(await tracked.cleanup()).toEqual([]);
      expect(deleted).toEqual(['t-1']);
      expect(await tracked.cleanup()).toEqual([]);
      expect(deleted).toEqual(['t-1']);
    }
  );

  it('leaves and reports templates added by someone else', async () => {
    const { tables, deleted, tracked } = await recorded();
    tables.message_templates.push(
      template({ id: 'colleague', user_id: 'x' }),
      template({ id: 'same-login', name: 'other' })
    );
    const left = await tracked.cleanup();
    expect(deleted).toEqual(['t-1']);
    expect(left.map((row: Row) => row.id)).toEqual(['colleague', 'same-login']);
  });

  it.each<[string, Row]>([
    ['another workspace', { account_id: 'real' }],
    ['another login', { user_id: 'x' }],
    ['another language', { language: 'hi' }],
    ['a submitted template', { status: 'APPROVED' }],
    ['a template at Meta', { meta_template_id: '123' }],
  ])('does not record or delete %s', async (_name, over) => {
    const { admin, tables, deleted } = fakeAdmin();
    const tracked = await trackCreatedTemplates(admin, CONTEXT, 'kn');
    tables.message_templates.push(template(over));
    await expect(tracked.record('t-1')).rejects.toThrow('t-1 is not');
    await tracked.cleanup();
    expect(deleted).toEqual([]);
  });

  it('does not record a missing id or row', async () => {
    const { admin } = fakeAdmin();
    const tracked = await trackCreatedTemplates(admin, CONTEXT, 'kn');
    await expect(tracked.record(undefined)).rejects.toThrow('no id');
    await expect(tracked.record('gone')).rejects.toThrow('not found');
  });

  const EDITS: [string, Row][] = [
    ['wording', { body_text: 'a better translation' }],
    ['footer', { footer_text: 'Reply STOP' }],
    ['buttons', { buttons: [{ type: 'QUICK_REPLY', text: 'Yes' }] }],
    ['status', { status: 'APPROVED' }],
    ['rejection reason', { rejection_reason: 'INVALID_FORMAT' }],
    ['review sign-off', { translation_reviewed_at: 'today' }],
    ['name', { name: 'real_template' }],
    ['Meta id', { meta_template_id: '123' }],
    ['only its version', {}],
  ];

  it.each(EDITS)('keeps a draft whose %s changed', async (_name, values) => {
    const { deleted, tracked, row } = await recorded();
    edit(row(), values);
    await expect(tracked.cleanup()).rejects.toThrow('changed by someone else');
    await expect(tracked.assertUntouched()).rejects.toThrow('someone else');
    expect(deleted).toEqual([]);
    expect(row()).toMatchObject(values);
  });

  it.each(EDITS)(
    'keeps a draft whose %s changed between the check and the delete',
    async (_name, values) => {
      const { deleted, faults, tracked, row } = await recorded();
      faults.beforeWrite = () => edit(row(), values);
      await expect(tracked.cleanup()).rejects.toThrow('was not deleted');
      expect(deleted).toEqual([]);
      expect(row()).toMatchObject(values);
    }
  );

  it('keeps a draft moved to another workspace', async () => {
    const { deleted, tracked, row } = await recorded();
    edit(row(), { account_id: 'real' });
    await expect(tracked.cleanup()).rejects.toThrow('not one this run created');
    expect(deleted).toEqual([]);
  });

  it('keeps a template really submitted to Meta', async () => {
    const { deleted, tracked, submit } = await recorded();
    submit('123');
    await expect(tracked.cleanup()).rejects.toThrow('submitted to Meta');
    expect(deleted).toEqual([]);
  });

  it('follows its own review, submission and rewording', async () => {
    const { deleted, tracked, row, submit } = await recorded();
    edit(row(), {
      translation_reviewed_at: 'today',
      translation_reviewed_by: 'login-1',
    });
    await tracked.acceptReview();
    submit('dry-run-1');
    await tracked.reword('reworded');
    expect(row().body_text).toBe('reworded');
    await tracked.assertUntouched();
    expect(await tracked.cleanup()).toEqual([]);
    expect(deleted).toEqual(['t-1']);
  });

  it.each<[string, Row]>([
    ['made by a colleague', { translation_reviewed_by: 'x' }],
    [
      'that came with new wording',
      { translation_reviewed_by: 'login-1', body_text: 'edited' },
    ],
  ])('does not take over a review %s', async (_name, values) => {
    const { deleted, tracked, row } = await recorded();
    edit(row(), { translation_reviewed_at: 'today', ...values });
    await expect(tracked.acceptReview()).rejects.toThrow('someone else');
    await expect(tracked.cleanup()).rejects.toThrow('someone else');
    expect(deleted).toEqual([]);
  });

  it('does not reword over an edit', async () => {
    const { faults, tracked, row } = await recorded();
    faults.beforeWrite = () => edit(row(), { body_text: 'theirs' });
    await expect(tracked.reword('ours')).rejects.toThrow('someone else');
    expect(row().body_text).toBe('theirs');
  });

  it('keeps an edit made after the submission', async () => {
    const { deleted, tracked, row, submit } = await recorded();
    submit('dry-run-1');
    edit(row(), { body_text: 'theirs' });
    await expect(tracked.cleanup()).rejects.toThrow('body_text');
    expect(deleted).toEqual([]);
  });

  it('refuses a submission of another template, or none', async () => {
    const { tracked, row } = await recorded();
    expect(() => tracked.acceptSubmission(undefined)).toThrow('no template');
    expect(() => tracked.acceptSubmission({ ...row(), id: 't-2' })).toThrow(
      'not one this run created'
    );
  });

  it('reports a failed lookup and a delete that removed nothing', async () => {
    const failed = await recorded();
    failed.faults.table = 'message_templates';
    await expect(failed.tracked.cleanup()).rejects.toThrow('unavailable');
    const empty = await recorded();
    empty.faults.deleteNothing = true;
    await expect(empty.tracked.cleanup()).rejects.toThrow('was not deleted');
  });
});

describe('the language suites', () => {
  const read = (name: string) =>
    readFileSync(join(process.cwd(), 'e2e', name), 'utf8');

  it('look up and delete only through the guarded helpers', () => {
    const db = read('support/db.mjs');
    expect(db).toContain('loadAccountUnderTest(db, process.env)');
    expect(db).not.toContain('listUsers');
    expect(db).not.toContain('.delete(');
    const gate = read('translation-review-gate.mjs');
    expect(gate).not.toContain('.delete(');
    expect(gate.indexOf('await trackTemplates(')).toBeLessThan(
      gate.indexOf('await resetLocale()')
    );
    expect(gate).toContain('await tracked.record(draftId)');
    expect(gate).toMatch(
      /await tracked\.assertUntouched\(\);\s+const allowed = await post\(/
    );
  });
});

describe.skipIf(!canRunPostgres)('a delete that matches the version', () => {
  const db = scratchPostgres('version-delete');
  beforeAll(() => {
    db.start();
    db.sql(
      'postgres',
      `CREATE TABLE t (id int, body text, updated_at timestamptz DEFAULT now());
       ${latestFunction('update_updated_at_column')}
       CREATE TRIGGER set_updated_at BEFORE UPDATE ON t
         FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
       INSERT INTO t VALUES (1, 'original'), (2, 'original');`
    );
  }, 60_000);
  afterAll(() => db.stop());

  const version = (id: number) =>
    db.sql('postgres', `SELECT updated_at FROM t WHERE id = ${id}`);

  it('removes nothing when an uncommitted edit then commits', async () => {
    const checked = version(1);
    const editing = db.session(
      'postgres',
      `BEGIN; UPDATE t SET body = 'theirs' WHERE id = 1;
       SELECT pg_advisory_lock(1); SELECT pg_sleep(1); COMMIT;`
    );
    const waitFor = `SELECT count(*) FROM pg_locks WHERE locktype = 'advisory' AND granted`;
    while (db.sql('postgres', waitFor) === '0') {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const removed = db.sql(
      'postgres',
      `DELETE FROM t WHERE id = 1 AND updated_at = '${checked}' RETURNING id`
    );
    await editing;
    expect(removed).toBe('');
    expect(db.sql('postgres', 'SELECT body FROM t WHERE id = 1')).toBe(
      'theirs'
    );
  });

  it('removes a row nobody changed', () => {
    expect(
      db.sql(
        'postgres',
        `DELETE FROM t WHERE id = 2 AND updated_at = '${version(2)}' RETURNING id`
      )
    ).toBe('2');
  });
});
