import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const DIR = join(process.cwd(), 'supabase/migrations');
const MIGRATION = '20261227100200_login_delete_keeps_workspace_rows.sql';

const prefix = (name: string) => Number(name.slice(0, name.indexOf('_')));
const migrations = readdirSync(DIR)
  .filter((name) => name.endsWith('.sql'))
  .sort((a, b) => prefix(a) - prefix(b))
  .map((name) => ({
    name,
    sql: readFileSync(join(DIR, name), 'utf8').replace(/--[^\n]*/g, ''),
  }));

const HANDED_TO_THE_OWNER = [
  'appointments.user_id',
  'automation_logs.user_id',
  'automation_pending_executions.user_id',
  'automations.user_id',
  'broadcasts.user_id',
  'contact_call_logs.user_id',
  'contact_notes.user_id',
  'contacts.user_id',
  'conversations.user_id',
  'custom_fields.user_id',
  'deals.user_id',
  'flow_runs.user_id',
  'flows.user_id',
  'occasion_greetings.created_by',
  'pipelines.user_id',
  'tags.user_id',
  'todos.user_id',
  'voice_announcements.created_by',
  'voice_campaigns.created_by',
  'whatsapp_config.user_id',
];

const HANDED_OVER_BY_THEIR_OWN_STATEMENT = [
  'message_templates.user_id',
  'requirement_account_shares.recipient_user_id',
];

const PERSONAL = [
  'admin_plan_otp_challenges.admin_user_id',
  'agent_digest_log.user_id',
  'agent_task_digest_log.user_id',
  'agent_task_digest_settings.user_id',
  'buyer_users.auth_user_id',
  'calendar_feed_tokens.user_id',
  'copilot_live_results.user_id',
  'deferred_notification_deliveries.user_id',
  'den_users.auth_user_id',
  'google_calendar_connections.user_id',
  'google_calendar_event_links.user_id',
  'journey_compartments.user_id',
  'notification_devices.user_id',
  'notifications.user_id',
  'oauth_authorization_codes.user_id',
  'oauth_grants.user_id',
  'profiles.user_id',
  'whatsapp_reply_bridges.agent_user_id',
];

function keysThatCascadeFrom(target: string): string[] {
  const cascade = `REFERENCES\\s+(?:public\\.)?${target}\\s*\\([^)]*\\)\\s*ON\\s+DELETE\\s+CASCADE`;
  const found = new Set<string>();
  for (const { sql } of migrations) {
    for (const statement of sql.split(';')) {
      const table = statement.match(
        /(?:CREATE\s+TABLE(?:\s+IF\s+NOT\s+EXISTS)?|ALTER\s+TABLE(?:\s+IF\s+EXISTS)?(?:\s+ONLY)?)\s+(?:public\.)?"?(\w+)"?/i
      )?.[1];
      if (!table) continue;
      const inline = new RegExp(
        `(?:[(,]|ADD\\s+COLUMN(?:\\s+IF\\s+NOT\\s+EXISTS)?)\\s*"?(\\w+)"?\\s+UUID\\b[^,;]*?${cascade}`,
        'gi'
      );
      const constraint = new RegExp(
        `FOREIGN\\s+KEY\\s*\\(\\s*"?(\\w+)"?\\s*\\)\\s*${cascade}`,
        'gi'
      );
      for (const pattern of [inline, constraint]) {
        for (const match of statement.matchAll(pattern)) {
          found.add(`${table}.${match[1]}`);
        }
      }
    }
  }
  return [...found].sort();
}

function latestBody(functionName: string): string {
  const definition = new RegExp(
    `CREATE OR REPLACE FUNCTION (?:public\\.)?${functionName}\\(`,
    'i'
  );
  for (const { sql } of [...migrations].reverse()) {
    const start = sql.search(definition);
    if (start === -1) continue;
    return sql.slice(start, sql.indexOf('\n$$', start)).replace(/\s+/g, ' ');
  }
  throw new Error(`${functionName} is not defined in any migration`);
}

const tablesOf = (keys: string[]) => keys.map((key) => key.split('.')[0]);

describe('[ACC-027] deleting a login keeps the rows of the workspace', () => {
  it('decides, for every key that cascades from a login, whether the row is personal', () => {
    expect(keysThatCascadeFrom('auth\\.users')).toEqual(
      [
        ...HANDED_TO_THE_OWNER,
        ...HANDED_OVER_BY_THEIR_OWN_STATEMENT,
        ...PERSONAL,
      ].sort()
    );
  });

  it('keeps the rows that cascade from the profile the login takes with it', () => {
    expect(keysThatCascadeFrom('profiles')).toEqual([
      'routing_rules.target_agent_id',
    ]);
    expect(latestBody('hand_over_workspace_rows')).toContain(
      'UPDATE routing_rules SET target_agent_id = NULL WHERE target_agent_id = OLD.id;'
    );
  });

  it('leaves out of the handover only the personal tables and the two with their own statement', () => {
    const body = latestBody('hand_over_workspace_rows');
    const excluded = body.match(/r\.relname NOT IN \(([^)]*)\)/)?.[1] ?? '';
    const names = [...excluded.matchAll(/'(\w+)'/g)].map((match) => match[1]);
    expect(names.sort()).toEqual(
      tablesOf([...PERSONAL, ...HANDED_OVER_BY_THEIR_OWN_STATEMENT]).sort()
    );
    for (const table of tablesOf(HANDED_OVER_BY_THEIR_OWN_STATEMENT)) {
      expect(body).toContain(`UPDATE ${table} `);
    }
  });

  it('finds the new owner from the account the row is in, not from the profile', () => {
    expect(latestBody('hand_over_workspace_rows')).toContain(
      "'UPDATE %1$s t SET %2$I = a.owner_user_id FROM accounts a WHERE t.%2$I = $1 AND a.id = t.account_id AND a.owner_user_id <> $1'"
    );
  });

  it('runs before the login is deleted, whoever deletes it', () => {
    const { sql } = migrations.find(({ name }) => name === MIGRATION)!;
    expect(sql.replace(/\s+/g, ' ')).toContain(
      'CREATE OR REPLACE TRIGGER hand_over_workspace_rows BEFORE DELETE ON auth.users FOR EACH ROW EXECUTE FUNCTION public.hand_over_workspace_rows();'
    );
    expect(latestBody('hand_over_workspace_rows')).toContain(
      'SECURITY DEFINER SET search_path = public'
    );
  });

  it('refuses a login that still owns a workspace, before it moves anything', () => {
    expect(latestBody('hand_over_workspace_rows')).toContain(
      "BEGIN IF EXISTS (SELECT 1 FROM accounts WHERE owner_user_id = OLD.id) THEN RAISE EXCEPTION 'This login still owns a workspace' USING ERRCODE = 'foreign_key_violation'; END IF; PERFORM set_config("
    );
  });

  it.each([
    ['deal_events_immutable', 'actor_id', 'auth.users u WHERE u.id'],
    ['deal_updates_immutable', 'published_by', 'auth.users u WHERE u.id'],
    ['enforce_invoice_immutability', 'created_by', 'profiles p WHERE p.id'],
    ['enforce_deal_document_lifecycle', 'uploaded_by', 'profiles p WHERE p.id'],
    ['listing_feedback_stamp_source', 'created_by', 'auth.users u WHERE u.id'],
  ])(
    'lets %s lose a deleted author and nothing else',
    (functionName, column, author) => {
      const body = latestBody(functionName);
      expect(body).toContain('SECURITY DEFINER');
      expect(body).toContain(
        `OLD.${column} IS NOT NULL AND NEW.${column} IS NULL AND to_jsonb(NEW) - '${column}' = to_jsonb(OLD) - '${column}' AND NOT EXISTS (SELECT 1 FROM ${author} = OLD.${column}) THEN RETURN NEW;`
      );
    }
  );

  it('does not date the handed-over rows to the day the login was deleted', () => {
    expect(latestBody('hand_over_workspace_rows')).toContain(
      "set_config('app.deleting_login', 'on', true)"
    );
    expect(latestBody('update_updated_at_column')).toContain(
      "IF TG_OP = 'UPDATE' AND current_setting('app.deleting_login', true) = 'on' THEN NEW.updated_at = OLD.updated_at; ELSE NEW.updated_at = NOW(); END IF;"
    );
  });

  it('lets the login of someone who created a journey item be deleted', () => {
    const body = latestBody('journey_items_set_updated_at');
    expect(body).toContain('SET search_path = public');
    expect(body).toContain(
      "IF current_setting('app.deleting_login', true) = 'on' THEN NEW.updated_at := OLD.updated_at; RETURN NEW; END IF;"
    );
  });

  it('can be applied by the Supabase connector, which holds some statements', () => {
    const file = readFileSync(join(DIR, MIGRATION), 'utf8');
    expect(file).not.toMatch(/\bdrop\b/i);
  });
});
