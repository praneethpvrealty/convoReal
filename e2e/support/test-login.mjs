const USERS_PER_PAGE = 1000;
const MAX_USER_PAGES = 200;
const TEST_INVITE_PREFIXES = ['e2e-', 'daily-ai-smoke-'];

const digits = (value) => String(value ?? '').replace(/\D/g, '');
const lower = (value) =>
  String(value ?? '')
    .trim()
    .toLowerCase();

function refuse(reason) {
  throw new Error(`Refusing to touch a login or workspace: ${reason}`);
}

export async function readRows(query, what) {
  const { data, error } = await query;
  if (error) throw new Error(`Could not read ${what}: ${error.message}`);
  if (!Array.isArray(data)) refuse(`${what} came back without rows`);
  return data;
}

function assertExpected(expected) {
  if (
    !lower(expected?.email).includes('@') ||
    digits(expected?.phone).length < 10 ||
    !expected?.name?.trim() ||
    !TEST_INVITE_PREFIXES.some((prefix) =>
      expected?.invitePrefix?.startsWith(prefix)
    )
  ) {
    refuse('the expected test identity is incomplete');
  }
}

function assertTestIdentity(user, expected) {
  assertExpected(expected);
  if (!user?.id) refuse('the login has no id');
  if (lower(user.email) !== lower(expected.email)) {
    refuse(`login ${user.id} does not have the test email`);
  }
  if (digits(user.phone) !== digits(expected.phone)) {
    refuse(`login ${user.id} does not have the test phone`);
  }
  if (user.user_metadata?.full_name !== expected.name) {
    refuse(`login ${user.id} does not have the test name`);
  }
  const invite = user.user_metadata?.beta_invite;
  if (typeof invite !== 'string' || !invite.startsWith(expected.invitePrefix)) {
    refuse(`login ${user.id} was not created with a test invite`);
  }
}

export async function findLogins(admin, isMatch) {
  const matches = new Map();
  const seen = new Set();
  let total = 0;
  for (let page = 1; ; page += 1) {
    if (page > MAX_USER_PAGES) {
      refuse(`more than ${MAX_USER_PAGES} pages of logins`);
    }
    const { data, error } = await admin.auth.admin.listUsers({
      page,
      perPage: USERS_PER_PAGE,
    });
    if (error) {
      throw new Error(`Could not list logins (page ${page}): ${error.message}`);
    }
    if (!Array.isArray(data?.users)) {
      refuse(`page ${page} of logins came back without users`);
    }
    total = Math.max(total, data.total || 0);
    if (data.users.length === 0) break;
    const before = seen.size;
    for (const user of data.users) {
      if (!user?.id) refuse(`page ${page} holds a login with no id`);
      seen.add(user.id);
      if (isMatch(user)) matches.set(user.id, user);
    }
    if (seen.size === before) refuse(`page ${page} of logins repeats`);
  }
  if (seen.size < total) {
    refuse(`read ${seen.size} of ${total} logins`);
  }
  return [...matches.values()];
}

export async function findTestLogin(admin, expected) {
  assertExpected(expected);
  const matches = await findLogins(
    admin,
    (user) =>
      lower(user.email) === lower(expected.email) ||
      digits(user.phone) === digits(expected.phone)
  );
  if (matches.length > 1) {
    refuse(
      `${matches.length} logins match the test email or phone: ${matches.map((user) => user.id).join(', ')}`
    );
  }
  const [match] = matches;
  if (!match) return null;
  assertTestIdentity(match, expected);
  return match;
}

export async function assertTestPhoneUnused(admin, phone) {
  const local = digits(phone).slice(-10);
  if (local.length !== 10) refuse('the test phone is incomplete');
  const rows = await readRows(
    admin
      .from('profiles')
      .select('id')
      .ilike('phone', `%${local.split('').join('%')}%`)
      .limit(1),
    'profiles with the test phone'
  );
  if (rows.length > 0) {
    refuse('the test phone belongs to an existing profile');
  }
}

export async function findOwnTestWorkspace(admin, userId, expected) {
  assertExpected(expected);
  if (!userId) refuse('no login id was given');
  const owned = await readRows(
    admin
      .from('accounts')
      .select('id, name, updated_at')
      .eq('owner_user_id', userId),
    `workspaces owned by ${userId}`
  );
  const profiles = await readRows(
    admin.from('profiles').select('account_id').eq('user_id', userId),
    `profiles of ${userId}`
  );
  for (const table of ['den_users', 'buyer_users']) {
    const portal = await readRows(
      admin.from(table).select('id').eq('auth_user_id', userId).limit(1),
      `${table} of ${userId}`
    );
    if (portal.length > 0) refuse(`login ${userId} is also in ${table}`);
  }

  if (owned.length > 1) {
    refuse(`login ${userId} owns ${owned.length} workspaces`);
  }
  if (owned.length === 0) {
    if (profiles.length > 0) {
      refuse(`login ${userId} belongs to a workspace it does not own`);
    }
    return null;
  }

  const [workspace] = owned;
  if (!workspace.id || workspace.name !== expected.name) {
    refuse(`workspace ${workspace.id} does not have the test name`);
  }
  if (!workspace.updated_at) {
    refuse(`workspace ${workspace.id} has no version to check`);
  }
  if (profiles.length !== 1 || profiles[0].account_id !== workspace.id) {
    refuse(`login ${userId} is not a member of only workspace ${workspace.id}`);
  }
  const members = await readRows(
    admin.from('profiles').select('user_id').eq('account_id', workspace.id),
    `members of ${workspace.id}`
  );
  if (members.length !== 1 || members[0].user_id !== userId) {
    refuse(`workspace ${workspace.id} has other members`);
  }
  const connected = await readRows(
    admin
      .from('whatsapp_config')
      .select('id')
      .eq('account_id', workspace.id)
      .limit(1),
    `WhatsApp connection of ${workspace.id}`
  );
  if (connected.length > 0) {
    refuse(`workspace ${workspace.id} has a WhatsApp number connected`);
  }
  const invited = await readRows(
    admin
      .from('account_invitations')
      .select('id')
      .eq('account_id', workspace.id)
      .is('accepted_at', null)
      .limit(1),
    `open invitations of ${workspace.id}`
  );
  if (invited.length > 0) {
    refuse(`workspace ${workspace.id} has an open team invitation`);
  }
  const subscriptions = await readRows(
    admin
      .from('subscriptions')
      .select('razorpay_subscription_id, razorpay_customer_id')
      .eq('account_id', workspace.id),
    `subscription of ${workspace.id}`
  );
  const payments = await readRows(
    admin
      .from('credit_transactions')
      .select('id')
      .eq('account_id', workspace.id)
      .or('gateway_order_id.not.is.null,gateway_payment_id.not.is.null')
      .limit(1),
    `payments of ${workspace.id}`
  );
  if (
    payments.length > 0 ||
    subscriptions.some(
      (row) => row.razorpay_subscription_id || row.razorpay_customer_id
    )
  ) {
    refuse(`workspace ${workspace.id} has real billing`);
  }
  return workspace;
}

async function readTestWorkspace(admin, userId, expected) {
  assertExpected(expected);
  if (!userId) refuse('no login id was given');
  const { data, error } = await admin.auth.admin.getUserById(userId);
  if (error) {
    throw new Error(`Could not read test login ${userId}: ${error.message}`);
  }
  if (data?.user?.id !== userId) refuse(`login ${userId} was not returned`);
  assertTestIdentity(data.user, expected);

  return findOwnTestWorkspace(admin, userId, expected);
}

export async function confirmTestWorkspace(admin, userId, expected) {
  const workspace = await readTestWorkspace(admin, userId, expected);
  if (!workspace) refuse(`login ${userId} has no workspace of its own`);
  return workspace;
}

export async function deleteTestLogin(admin, userId, expected) {
  const workspace = await readTestWorkspace(admin, userId, expected);
  if (workspace) {
    const deleted = await readRows(
      admin
        .from('accounts')
        .delete()
        .eq('id', workspace.id)
        .eq('owner_user_id', userId)
        .eq('name', expected.name)
        .eq('updated_at', workspace.updated_at)
        .select('id'),
      `the deletion of workspace ${workspace.id}`
    );
    if (deleted.length !== 1 || deleted[0].id !== workspace.id) {
      refuse(`workspace ${workspace.id} was not deleted, so its login stays`);
    }
    if (await findOwnTestWorkspace(admin, userId, expected)) {
      refuse(`login ${userId} still owns a workspace`);
    }
  }

  const { error: loginError } = await admin.auth.admin.deleteUser(userId);
  if (loginError) {
    throw new Error(
      `Could not delete test login ${userId}: ${loginError.message}`
    );
  }
}
