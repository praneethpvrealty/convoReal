// ============================================================
// Service-role view of the account under test.
//
// Two jobs: reset state between cases, and compute what the UI OUGHT
// to show independently of the code that shows it. The analytics
// assertions re-derive their expected numbers here rather than
// hardcoding them, so the suite keeps working as the account's data
// moves and still fails if the aggregate itself drifts.
// ============================================================

import { createClient } from '@supabase/supabase-js';
import {
  loadAccountUnderTest,
  readRows,
  trackCreatedTemplates,
} from './account-under-test.mjs';

const URL =
  process.env.E2E_SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;

export const db = createClient(URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

let cached = null;

/** The profile + account behind E2E_EMAIL. */
export async function context() {
  if (cached) return cached;
  cached = await loadAccountUnderTest(db, process.env);
  return cached;
}

export async function readLocale() {
  const { profileId } = await context();
  const [row] = await readRows(
    db
      .from('profiles')
      .select('ui_languages, active_ui_language')
      .eq('id', profileId),
    'the display language'
  );
  if (!row) throw new Error('the test profile was not found');
  return row;
}

export async function resetLocale() {
  const { profileId, userId } = await context();
  const updated = await readRows(
    db
      .from('profiles')
      .update({ ui_languages: ['en'], active_ui_language: 'en' })
      .eq('id', profileId)
      .eq('user_id', userId)
      .select('id'),
    'the display language reset'
  );
  if (updated.length !== 1) {
    throw new Error('the display language was not reset');
  }
}

const META_CODES = {
  en: ['en_US', 'en_GB', 'en'],
  hi: ['hi'],
  kn: ['kn'],
  ta: ['ta'],
  te: ['te'],
  ml: ['ml'],
  mr: ['mr'],
};

/**
 * The per-language numbers, derived from base tables.
 *
 * Deliberately NOT by calling language_usage_stats(): comparing that
 * function against itself proves nothing. This recomputes the same
 * question from contacts / profiles / message_templates so a
 * disagreement points at the aggregate.
 */
export async function expectedLanguageUsage() {
  const { accountId, account } = await context();
  const fallback = account.default_language ?? 'en';

  const contacts = await readRows(
    db
      .from('contacts')
      .select('preferred_language, is_merged, chain_only')
      .eq('account_id', accountId),
    'contacts'
  );
  const profiles = await readRows(
    db
      .from('profiles')
      .select('active_ui_language')
      .eq('account_id', accountId),
    'profiles'
  );
  const templates = await readRows(
    db
      .from('message_templates')
      .select('language, status, translation_reviewed_at')
      .eq('account_id', accountId),
    'templates'
  );

  const rows = {};
  for (const code of Object.keys(META_CODES)) {
    const inLang = templates.filter((t) =>
      META_CODES[code].includes(t.language)
    );
    rows[code] = {
      agents: profiles.filter((p) => (p.active_ui_language ?? 'en') === code)
        .length,
      contacts: contacts.filter(
        (c) =>
          c.is_merged === false &&
          (c.chain_only ?? false) === false &&
          (c.preferred_language ?? fallback) === code
      ).length,
      contactsExplicit: contacts.filter(
        (c) =>
          c.is_merged === false &&
          (c.chain_only ?? false) === false &&
          c.preferred_language === code
      ).length,
      approvedTemplates: inLang.filter(
        (t) => (t.status ?? '').toUpperCase() === 'APPROVED'
      ).length,
      // Counted over rows that exist. A language with no templates has
      // nothing awaiting review.
      awaitingReview: inLang.filter(
        (t) =>
          (t.status ?? '').toUpperCase() !== 'APPROVED' &&
          t.translation_reviewed_at === null
      ).length,
    };
  }
  return rows;
}

export async function templatesInLanguage(metaCode) {
  const { accountId } = await context();
  return readRows(
    db
      .from('message_templates')
      .select(
        'id, name, language, status, translation_reviewed_at, body_text, meta_template_id'
      )
      .eq('account_id', accountId)
      .eq('language', metaCode),
    `${metaCode} templates`
  );
}

export async function trackTemplates(metaCode) {
  return trackCreatedTemplates(db, await context(), metaCode);
}

export async function rewordTemplate(id, bodyText) {
  const { accountId, userId } = await context();
  const updated = await readRows(
    db
      .from('message_templates')
      .update({ body_text: bodyText })
      .eq('id', id)
      .eq('account_id', accountId)
      .eq('user_id', userId)
      .select('id'),
    `the rewording of template ${id}`
  );
  if (updated.length !== 1) throw new Error(`template ${id} was not reworded`);
}
