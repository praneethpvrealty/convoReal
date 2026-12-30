import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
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
  ...over,
});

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
    beforeDelete: () => {},
  };
  const from = (table: string) => {
    const filters: ((row: Row) => boolean)[] = [];
    let deleting = false;
    const run = () => {
      if (faults.table === table) {
        return { data: null, error: { message: `${table} unavailable` } };
      }
      if (deleting) faults.beforeDelete();
      const rows = tables[table].filter((row) => filters.every((f) => f(row)));
      if (!deleting) return { data: rows, error: null };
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
    return { ...fake, tracked };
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
      const { tables, deleted, tracked } = await recorded();
      tables.message_templates[0].meta_template_id = metaId;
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

  it.each<[string, Row, string]>([
    ['moved', { account_id: 'real' }, 'not one this run created'],
    ['renamed', { name: 'real_template' }, 'was renamed'],
    ['really submitted', { meta_template_id: '123' }, 'submitted to Meta'],
  ])('keeps a recorded row that was %s', async (_name, over, message) => {
    const { tables, deleted, tracked } = await recorded();
    Object.assign(tables.message_templates[0], over);
    await expect(tracked.cleanup()).rejects.toThrow(message);
    expect(deleted).toEqual([]);
  });

  it('keeps a row submitted between the check and the delete', async () => {
    const { tables, deleted, faults, tracked } = await recorded();
    faults.beforeDelete = () => {
      tables.message_templates[0].meta_template_id = '123';
    };
    await expect(tracked.cleanup()).rejects.toThrow('was not deleted');
    expect(deleted).toEqual([]);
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
  });
});
