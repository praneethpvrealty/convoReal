import { findLogins } from './test-login.mjs';

function stop(reason) {
  throw new Error(`E2E stopped: ${reason}`);
}

export async function readRows(query, what) {
  const { data, error } = await query;
  if (error) throw new Error(`Could not read ${what}: ${error.message}`);
  if (!Array.isArray(data)) stop(`${what} came back without rows`);
  return data;
}

async function readOne(query, what) {
  const rows = await readRows(query, what);
  if (rows.length !== 1) stop(`expected one ${what}, found ${rows.length}`);
  return rows[0];
}

export async function loadAccountUnderTest(admin, env) {
  const email = env.E2E_EMAIL?.trim().toLowerCase();
  if (!email?.includes('@')) stop('E2E_EMAIL is not set to an email');

  const logins = await findLogins(
    admin,
    (user) => user.email?.trim().toLowerCase() === email
  );
  if (logins.length !== 1) {
    stop(`expected one login for E2E_EMAIL, found ${logins.length}`);
  }
  const userId = logins[0].id;
  const wantedUser = env.E2E_USER_ID?.trim();
  if (wantedUser && wantedUser !== userId) {
    stop('E2E_USER_ID is not the login behind E2E_EMAIL');
  }

  const profile = await readOne(
    admin.from('profiles').select('id, account_id').eq('user_id', userId),
    'profile of the test login'
  );
  if (!profile.id || !profile.account_id) {
    stop('the test login has no workspace');
  }
  const wantedAccount = env.E2E_ACCOUNT_ID?.trim();
  if (wantedAccount && wantedAccount !== profile.account_id) {
    stop('E2E_ACCOUNT_ID is not the workspace of E2E_EMAIL');
  }

  const account = await readOne(
    admin
      .from('accounts')
      .select('id, default_language')
      .eq('id', profile.account_id),
    'workspace of the test login'
  );
  if (account.id !== profile.account_id) stop('another workspace was returned');
  return {
    userId,
    profileId: profile.id,
    accountId: account.id,
    account,
  };
}

const TEMPLATE_COLUMNS =
  'id, account_id, user_id, name, language, status, meta_template_id';

export async function trackCreatedTemplates(admin, context, language) {
  const { accountId, userId } = context ?? {};
  if (!accountId || !userId || !language) {
    stop('the template cleanup has no account, login or language');
  }

  const inLanguage = () =>
    readRows(
      admin
        .from('message_templates')
        .select('id, name')
        .eq('account_id', accountId)
        .eq('language', language),
      `${language} templates`
    );
  const byId = (id) =>
    readRows(
      admin.from('message_templates').select(TEMPLATE_COLUMNS).eq('id', id),
      `template ${id}`
    );
  const assertOwn = (row, id) => {
    if (
      row.id !== id ||
      row.account_id !== accountId ||
      row.user_id !== userId ||
      row.language !== language
    ) {
      stop(`template ${id} is not one this run created`);
    }
  };

  const existing = await inLanguage();
  if (existing.length > 0) {
    stop(
      `the workspace already has ${existing.length} ${language} templates, and this suite needs none`
    );
  }

  const created = new Map();

  return {
    async record(id) {
      if (!id) stop('the created template has no id');
      const rows = await byId(id);
      if (rows.length !== 1) stop(`template ${id} was not found`);
      const [row] = rows;
      assertOwn(row, id);
      if (row.status !== 'DRAFT' || row.meta_template_id !== null) {
        stop(`template ${id} is not a new draft`);
      }
      created.set(id, row.name);
    },

    async cleanup() {
      for (const [id, name] of created) {
        const rows = await byId(id);
        if (rows.length === 0) {
          created.delete(id);
          continue;
        }
        const [row] = rows;
        assertOwn(row, id);
        if (row.name !== name) stop(`template ${id} was renamed`);
        const metaId = row.meta_template_id;
        if (metaId !== null && !String(metaId).startsWith('dry-run-')) {
          stop(`template ${id} was really submitted to Meta, so its row stays`);
        }
        const query = admin
          .from('message_templates')
          .delete()
          .eq('id', id)
          .eq('account_id', accountId)
          .eq('user_id', userId)
          .eq('language', language)
          .eq('name', name);
        const deleted = await readRows(
          (metaId === null
            ? query.is('meta_template_id', null)
            : query.eq('meta_template_id', metaId)
          ).select('id'),
          `the deletion of template ${id}`
        );
        if (deleted.length !== 1 || deleted[0].id !== id) {
          stop(`template ${id} was not deleted`);
        }
        created.delete(id);
      }
      return inLanguage();
    },
  };
}
