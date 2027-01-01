/**
 * Flow runner.
 *
 * The single entry point `dispatchInboundToFlows` is called by the
 * WhatsApp webhook on every inbound message *for an account that has
 * opted into the Flows beta*. It decides whether the message belongs
 * to an active conversation flow (advance it) or matches the entry
 * trigger of an active flow (start a new run) — and reports back to
 * the webhook so the webhook knows whether to also fire automations.
 *
 * Architecture in a sentence: the runner walks the customer through
 * a DB-stored node graph, suspending only at nodes that need
 * customer input. Each tap or text reply wakes it back up.
 *
 * What lives here vs elsewhere:
 *   - Pure decision logic (which button matched, where to advance to,
 *     when to fallback) — here.
 *   - DB shape (table reads/writes) — here.
 *   - Meta API calls — `meta-send.ts` (engineSendInteractive*).
 *   - Policy resolution (reprompt vs handoff vs end) — `fallback.ts`.
 *   - Type definitions — `types.ts`.
 *
 * Concurrency model:
 *   - Idempotency on `meta_message_id`: the runner refuses to advance
 *     an active run twice for the same Meta message — protects against
 *     Meta's retries.
 *   - Optimistic UPDATE with `current_node_key` precondition: two
 *     simultaneous taps for the same run collide at the DB layer; the
 *     second is a no-op.
 *   - Partial unique index `idx_one_active_run_per_contact`: two
 *     simultaneous starts for the same contact collide; the second
 *     INSERT raises 23505 and the runner catches & exits.
 */

import { supabaseAdmin } from '@/lib/supabase/admin';
import { storagePublicUrl } from '@/lib/storage/url';
import {
  engineSendInteractiveButtons,
  engineSendInteractiveList,
  engineSendMedia,
  engineSendText,
} from './meta-send';
import { decideFallback, resolveFallbackPolicy } from './fallback';
import { parseBudgetText, type BudgetContext } from '@/lib/bot/catalog-match';
import { formatBudgetINR } from '@/lib/outreach/playbooks';
import { appendRequirement } from '@/lib/ai/buyer-qualification';
import {
  BRIEF_CONFIRMED_VAR,
  BUDGET_CONTEXT_VAR,
  buildKnownBriefNote,
  knownBriefValue,
  type KnownBriefValue,
} from './known-brief';
import type { Contact } from '@/types';
import { syncContactPreferences } from '@/lib/contacts/preference-sync';
import { generateMatchEventForContact } from '@/lib/radar/engine';
import { createNotification } from '@/lib/notifications/create';
import { BRIDGE_REPLY_HINT } from '@/lib/whatsapp/reply-bridge';
import { resolveTeamForAgent } from '@/lib/whatsapp/routing-engine';
import { logListingsSent } from '@/lib/whatsapp/share-property-send';
import { looksLikeQuestion } from '@/lib/ai/lead-question';
import { grantAlertsConsent } from './alerts-subscribe';
import {
  accountPropertyShowcaseUrl,
  accountShowcaseBrowseUrl,
} from '@/lib/showcase/account-showcase-url';
import { checkAccountPropertyLimit } from '@/lib/billing/gates';
import {
  type CollectInputNodeConfig,
  type ConditionNodeConfig,
  type DispatchInboundInput,
  type DispatchInboundResult,
  type FlowNodeRow,
  type FlowRow,
  type FlowRunRow,
  type ParsedInbound,
  type SendButtonsNodeConfig,
  type SendListNodeConfig,
  type SendMediaNodeConfig,
  type SendMessageNodeConfig,
  type SendPropertyListingsNodeConfig,
  type SetTagNodeConfig,
  type ListingInterestRouting,
  type StartNodeConfig,
  type StartPropertyIntakeNodeConfig,
  type KeywordTriggerConfig,
} from './types';
import { formatInrCompact } from '@/lib/format/currency';

// ============================================================
// Pure helpers — extracted so engine.test.ts can exercise them
// without a Supabase / Meta mock.
// ============================================================

/**
 * Given a node + the customer's reply_id, return the next_node_key
 * to advance to, or `null` if no option matches.
 */
export function matchReplyId(
  node: { node_type: string; config: Record<string, unknown> },
  reply_id: string
): string | null {
  if (node.node_type === 'send_buttons') {
    const cfg = node.config as unknown as SendButtonsNodeConfig;
    const hit = cfg.buttons?.find((b) => b.reply_id === reply_id);
    return hit?.next_node_key ?? null;
  }
  if (node.node_type === 'send_list') {
    const cfg = node.config as unknown as SendListNodeConfig;
    for (const section of cfg.sections ?? []) {
      const hit = section.rows?.find((r) => r.reply_id === reply_id);
      if (hit) return hit.next_node_key;
    }
    return null;
  }
  return null;
}

/**
 * Search every node in the flow for a button / list row carrying the
 * given reply_id. Customers routinely scroll up and tap a button on an
 * EARLIER message — e.g. tap "Buy Property", then change their mind
 * and tap "List My Property" on the same welcome bubble. Matching only
 * the current node treats that second tap as an unknown reply and
 * reprompts the wrong branch; this lets the engine jump to the branch
 * the tapped button actually points at.
 *
 * Returns the owning node's key (for logging) plus the branch target,
 * or null when no node in the flow knows this reply_id.
 */
export function findReplyIdAcrossNodes(
  nodes: Iterable<{
    node_key: string;
    node_type: string;
    config: Record<string, unknown>;
  }>,
  reply_id: string,
  exclude_node_key?: string | null
): { node_key: string; next_node_key: string } | null {
  for (const node of nodes) {
    if (exclude_node_key && node.node_key === exclude_node_key) continue;
    const next = matchReplyId(node, reply_id);
    if (next) return { node_key: node.node_key, next_node_key: next };
  }
  return null;
}

/** Cap for the contact.requirements note built from unmatched texts. */
export const UNMATCHED_TEXT_MAX_LENGTH = 600;

/**
 * Merge an unmatched free-text customer reply into the contact's
 * existing `requirements` note. A message the flow can't parse (e.g.
 * "80000 rented house three floor building near devanahalli" typed at
 * a buttons step) still carries budget / type / location intent — it
 * must reach the agent who picks up the handoff instead of being
 * silently dropped.
 *
 * Pure so it's unit-testable. Returns the new requirements string, or
 * null when there is nothing new to store (noise-length text, or the
 * text is already present).
 */
export function appendUnmatchedText(
  existing: string | null | undefined,
  rawText: string,
  max = UNMATCHED_TEXT_MAX_LENGTH
): string | null {
  const text = rawText.replace(/\s+/g, ' ').trim();
  // "ok" / "hi" — conversational noise, not requirements.
  if (text.length < 3) return null;
  const base = (existing ?? '').trim();
  if (base.toLowerCase().includes(text.toLowerCase())) return null;
  const combined = base ? `${base} | ${text}` : text;
  // Cap total length keeping the NEWEST content — the latest message
  // is the one the agent most needs to see.
  return combined.length > max
    ? combined.slice(combined.length - max)
    : combined;
}

/**
 * Body copy used when re-prompting a send_buttons / send_list node
 * after an unmatched reply. Re-sending the node's own intro verbatim
 * ("Great choice! Let's explore our buying options…") reads like the
 * bot ignored what the customer just said.
 */
export const REPROMPT_BODY_TEXT =
  "Sorry, I didn't quite catch that — please tap one of the options below 👇";

/**
 * Sent in place of a subscription confirmation when the consent write
 * did not land. Promising alerts we have not recorded is worse than
 * saying a person will pick it up — and a person will: the node
 * advances to the flow's handoff either way.
 */
export const SUBSCRIBE_UNCONFIRMED_TEXT =
  "Thanks — I've passed your requirement to our team. One of our specialists will set up your alerts and confirm here shortly.";

/**
 * Bare acknowledgements — "ok", "thanks", a thumbs-up. A customer who
 * has just been told we'll come back to them in two days says one of
 * these to close the exchange politely; answering it with "Sorry, I
 * didn't quite catch that" turns their courtesy into a bot error and
 * reopens a conversation they had ended.
 *
 * Deliberately narrow: only a message that is NOTHING but an
 * acknowledgement qualifies. "ok but what about the price" carries a
 * question and must still reach the fallback policy.
 */
const ACKNOWLEDGEMENTS = new Set([
  'k',
  'ok',
  'ok ok',
  'okay',
  'okey',
  'okie',
  'okk',
  'ok ji',
  'alright',
  'all right',
  'sure',
  'fine',
  'great',
  'good',
  'cool',
  'nice',
  'noted',
  'got it',
  'understood',
  'thanks',
  'thank you',
  'thanks a lot',
  'thank u',
  'thx',
  'ty',
  'sari',
  'seri',
  'theek hai',
  'thik hai',
  'acha',
  'achha',
]);

export function isAcknowledgementOnly(text: string): boolean {
  const raw = (text ?? '').trim();
  if (!raw) return false;
  // Only affirmative reactions count. Stripping every emoji instead
  // would swallow "👎" and "❌" — a rejection the agent has to see.
  const withoutAffirmative = raw.replace(
    /[\u{1F44D}\u{1F44C}\u{1F64F}\u{2705}\u{1F642}\u{1F60A}\u{2764}\u{1F44F}\u{1F389}\u{FE0F}]/gu,
    ' '
  );
  const stripped = withoutAffirmative
    .replace(/[.!,\s]+/g, ' ')
    .trim()
    .toLowerCase();
  if (!stripped) return withoutAffirmative !== raw;
  return ACKNOWLEDGEMENTS.has(stripped);
}

/** Run var holding which budget the funnel branch is asking about, so
 *  a later correction reads "3 Cr" the same way the question would. */
export const BUDGET_CORRECTION_CONFIRM = (text: string): string =>
  `✅ Updated — I've noted your budget as *${text}*. I'll use that from here.`;

/**
 * Case-insensitive contains/exact match against a list of keywords.
 * Used by the trigger evaluator. Stable enough that the v3 builder
 * UI can preview matches by passing canned strings.
 *
 * "contains" matches whole WORDS, not raw substrings. A naive
 * `includes` made short keywords match almost any sentence — the
 * default "hi" fired on "which", "this" and "behind", so a lead mid
 * conversation with an agent ("...which one is the one we are talking
 * here") was answered by the welcome funnel. Multi-word keywords still
 * match as a phrase, and a keyword ending in punctuation still matches
 * because only the edges are anchored.
 */
export function matchesKeywordTrigger(
  text: string,
  cfg: KeywordTriggerConfig
): boolean {
  if (!text || !cfg.keywords?.length) return false;
  const matchType = cfg.match_type ?? 'contains';
  const haystack = cfg.case_sensitive ? text : text.toLowerCase();
  for (const raw of cfg.keywords) {
    if (!raw) continue;
    const needle = cfg.case_sensitive ? raw : raw.toLowerCase();
    if (matchType === 'exact') {
      if (haystack === needle) return true;
      continue;
    }
    if (containsWord(haystack, needle)) return true;
  }
  return false;
}

/** Whole-word (or whole-phrase) containment. Falls back to plain
 *  containment for keywords with no word characters to anchor on
 *  (emoji, punctuation), where a boundary has no meaning. */
function containsWord(haystack: string, needle: string): boolean {
  const trimmed = needle.trim();
  if (!trimmed) return false;
  if (!/[\p{L}\p{N}]/u.test(trimmed)) return haystack.includes(trimmed);
  const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(
    `(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`,
    'u'
  ).test(haystack);
}

/** Nodes that advance to a next_node_key without waiting for input. */
export function isAutoAdvancing(node_type: string): boolean {
  return (
    node_type === 'start' ||
    node_type === 'send_message' ||
    node_type === 'send_media' ||
    node_type === 'send_property_listings' ||
    node_type === 'condition' ||
    node_type === 'set_tag'
  );
}

/** Nodes that send a prompt and suspend awaiting a customer reply. */
export function isSuspending(node_type: string): boolean {
  return (
    node_type === 'send_buttons' ||
    node_type === 'send_list' ||
    node_type === 'collect_input'
  );
}

/** Nodes that end the run. */
export function isTerminal(node_type: string): boolean {
  return (
    node_type === 'handoff' ||
    node_type === 'start_property_intake' ||
    node_type === 'end'
  );
}

/**
 * Evaluate a `condition` node's predicate against the current run
 * state. Exported pure for unit testing — the engine wraps it with a
 * DB lookup for `tag` / `contact_field` subjects.
 */
export function evaluateConditionPredicate(args: {
  operator: ConditionNodeConfig['operator'];
  /**
   * Resolved value of the subject. `undefined` means the subject is
   * absent (no var with that key / no such tag / contact field is
   * null). Pure function: caller does the DB lookup.
   */
  subjectValue: string | undefined;
  /** The configured comparison value, when applicable. */
  configValue: string | undefined;
}): boolean {
  switch (args.operator) {
    case 'present':
      return args.subjectValue !== undefined && args.subjectValue !== '';
    case 'absent':
      return args.subjectValue === undefined || args.subjectValue === '';
    case 'equals':
      if (args.subjectValue === undefined) return false;
      return args.subjectValue === (args.configValue ?? '');
    case 'contains':
      if (args.subjectValue === undefined) return false;
      return args.subjectValue.includes(args.configValue ?? '');
  }
}

// ============================================================
// DB I/O — wrapped in tiny helpers so the dispatch flow stays
// readable. Errors surface as thrown — the entry point catches.
// ============================================================

type AdminClient = ReturnType<typeof supabaseAdmin>;

async function loadActiveRunForContact(
  db: AdminClient,
  accountId: string,
  contactId: string
): Promise<FlowRunRow | null> {
  // The partial unique index `idx_one_active_run_per_contact` was
  // rebuilt in migration 017 over `(account_id, contact_id)` — so
  // "two active runs for one contact in one account" is impossible
  // by design. But a future migration glitch or manual SQL could
  // create one, and .maybeSingle() throws on >1 row — which would
  // kill dispatch for that contact's webhook entirely. .limit(1) is
  // forgiving: pick the newest, let the cron sweep clean up the
  // stale one.
  const { data, error } = await db
    .from('flow_runs')
    .select('*')
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .eq('status', 'active')
    .order('started_at', { ascending: false })
    .limit(1);
  if (error) {
    console.error('[flows] loadActiveRunForContact error:', error.message);
    return null;
  }
  const rows = (data as FlowRunRow[] | null) ?? [];
  return rows[0] ?? null;
}

async function loadFlow(
  db: AdminClient,
  flowId: string
): Promise<FlowRow | null> {
  const { data, error } = await db
    .from('flows')
    .select('*')
    .eq('id', flowId)
    .maybeSingle();
  if (error) {
    console.error('[flows] loadFlow error:', error.message);
    return null;
  }
  return (data as FlowRow | null) ?? null;
}

/**
 * Load every node of a flow in one round trip and key them by
 * `node_key`. The advance loop is then in-memory — a 5-node
 * auto-advancing chain costs one SELECT, not five.
 *
 * Returns an empty map on error so the caller can still dispatch
 * cleanly (every subsequent .get() returns undefined → the run
 * fails with node_not_found, same as the old per-node lookup).
 */
async function loadAllNodes(
  db: AdminClient,
  flowId: string
): Promise<Map<string, FlowNodeRow>> {
  const { data, error } = await db
    .from('flow_nodes')
    .select('*')
    .eq('flow_id', flowId);
  if (error) {
    console.error('[flows] loadAllNodes error:', error.message);
    return new Map();
  }
  const map = new Map<string, FlowNodeRow>();
  for (const row of (data ?? []) as FlowNodeRow[]) {
    map.set(row.node_key, row);
  }
  return map;
}

export interface ListingRow {
  id: string;
  title: string;
  location: string | null;
  type: string | null;
  bedrooms: number | null;
  area_sqft: number | null;
  price: number | null;
  property_code: string | null;
  listing_type: string | null;
  rental_income?: number | null;
  roi?: number | null;
  floor_tenancies?: Array<{
    tenant_name?: string | null;
    monthly_rent?: number | null;
    lease_end?: string | null;
    lock_in_months?: number | null;
  }> | null;
}

/**
 * Stable reorder putting listings in the locality the lead named first.
 * Applied to the whole pool before the budget split, so a named area
 * wins the slots rather than being sliced away by recency.
 *
 * The lead types freely ("Koramangala, HSR"), so each comma- or
 * and-separated fragment is matched independently against the listing's
 * sublocality, full location line and project name.
 *
 * Exported for tests.
 */
export function preferLocality<
  T extends { sublocality?: string | null; location?: string | null },
>(properties: T[], localityText: string | null): T[] {
  const wanted = (localityText || '')
    .toLowerCase()
    .split(/[,/]|\band\b|\bor\b/)
    .map((part) => part.trim())
    .filter((part) => part.length >= 3);
  if (wanted.length === 0) return properties;

  const hits: T[] = [];
  const rest: T[] = [];
  for (const p of properties) {
    const haystack = [p.sublocality, p.location]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    (wanted.some((w) => haystack.includes(w)) ? hits : rest).push(p);
  }
  return [...hits, ...rest];
}

/**
 * Orders a category's listings against the budget the funnel already
 * collected. In-budget first, newest first as before; the remaining
 * slots may use only the nearest 10% stretch above the ceiling. A
 * separate next band is held back until the buyer asks to explore it.
 *
 * No budget on the run (or an unparseable one) keeps the previous
 * newest-first behaviour untouched.
 *
 * Exported for tests.
 */
export function splitByBudget(
  properties: ListingRow[],
  budgetText: string | null,
  limit: number,
  /** Decides what an unqualified figure means — "35 to 40" is thousands
   *  a month to a renter and lakh to a buyer. */
  context?: BudgetContext
): {
  withinBudget: ListingRow[];
  aboveBudget: ListingRow[];
  nextBudget: ListingRow[];
} {
  const { min, max } = budgetText
    ? parseBudgetText(budgetText, context)
    : { min: null, max: null };
  if (max == null) {
    return {
      withinBudget: properties.slice(0, limit),
      aboveBudget: [],
      nextBudget: [],
    };
  }

  const within = properties.filter(
    (p) =>
      p.price != null &&
      p.price > 0 &&
      p.price <= max &&
      (min == null || p.price >= min)
  );
  const stretchCeiling = max * 1.1;
  const nextBandCeiling = max * 1.35;
  const above = properties
    .filter(
      (p) => p.price != null && p.price > max && p.price <= stretchCeiling
    )
    .sort((a, b) => (a.price ?? 0) - (b.price ?? 0));
  const nextBudget = properties
    .filter(
      (p) =>
        p.price != null &&
        p.price > stretchCeiling &&
        p.price <= nextBandCeiling
    )
    .sort((a, b) => (a.price ?? 0) - (b.price ?? 0))
    .slice(0, limit);
  // Price-on-request listings can't be judged against a budget, so they
  // sit with the in-budget group rather than being dropped.
  const unpriced = properties.filter((p) => p.price == null || p.price <= 0);

  const withinBudget = [...within, ...unpriced].slice(0, limit);
  return {
    withinBudget,
    aboveBudget: above.slice(0, Math.max(0, limit - withinBudget.length)),
    nextBudget,
  };
}

export function effectiveBudgetText(
  confirmedContactBudget: string | null,
  flowRunBudget: string | null
): string | null {
  return confirmedContactBudget || flowRunBudget;
}

/**
 * The contact's extracted budget ceiling, rendered as text splitByBudget
 * can parse. Null when nothing has been extracted, which keeps the
 * previous unfiltered behaviour rather than inventing a limit.
 */
async function contactBudgetText(
  db: AdminClient,
  run: FlowRunRow
): Promise<string | null> {
  if (!run.contact_id) return null;
  const { data } = await db
    .from('contacts')
    .select('pref_budget_min, pref_budget_max')
    .eq('id', run.contact_id)
    .maybeSingle();
  const max = data?.pref_budget_max as number | null | undefined;
  if (max == null || max <= 0) return null;
  const min = data?.pref_budget_min as number | null | undefined;
  return min && min > 0 ? `${min} to ${max}` : `up to ${max}`;
}

/**
 * Property ids this contact has already been shown — the share ledger
 * (property_shares, written by every send path) plus anything they
 * explicitly rejected in listing feedback. Bounded by the contact, so
 * the set is small; the filter is applied in memory rather than as an
 * `.in()` filter, which would put the whole list in the query URL.
 */
async function alreadyOfferedPropertyIds(
  db: AdminClient,
  run: FlowRunRow
): Promise<Set<string>> {
  if (!run.contact_id) return new Set();
  const [shared, rejected] = await Promise.all([
    db
      .from('property_shares')
      .select('property_id')
      .eq('account_id', run.account_id)
      .eq('contact_id', run.contact_id),
    db
      .from('listing_feedback')
      .select('property_id')
      .eq('account_id', run.account_id)
      .eq('contact_id', run.contact_id)
      .eq('verdict', 'rejected'),
  ]);
  const ids = new Set<string>();
  for (const row of [...(shared.data ?? []), ...(rejected.data ?? [])]) {
    const id = (row as { property_id: string | null }).property_id;
    if (id) ids.add(id);
  }
  return ids;
}

/** The run's contact row, for the checks that need stored preferences.
 *  Null when the run has no contact or the row has gone. */
async function loadRunContact(
  db: AdminClient,
  run: FlowRunRow
): Promise<Contact | null> {
  if (!run.contact_id) return null;
  const { data } = await db
    .from('contacts')
    .select('*')
    .eq('id', run.contact_id)
    .eq('account_id', run.account_id)
    .maybeSingle();
  return (data as Contact | null) ?? null;
}

/** What the run remembers about the listings it last put in the chat,
 *  so a reply of "2" can be resolved back to a property. */
export interface ShownListing {
  n: number;
  id: string;
  title: string;
  code: string | null;
  url?: string;
}

/** Run var holding the last listing set. Underscored: engine
 *  bookkeeping, not a customer-captured answer. */
export const SHOWN_LISTINGS_VAR = '__shown_listings';
export const SELECTED_LISTING_VAR = '__selected_listing';
export const NEXT_BUDGET_LISTINGS_VAR = '__next_budget_listings';
export const EXPLORE_NEXT_BUDGET_REPLY_ID = 'explore_next_budget';

export function buildPostListingsPrompt(nextBudgetCount: number): string {
  const lines = [
    "Interested in any of these? *Reply with its number* (e.g. 2) to open its full details. I'll also notify our consultant to call you and arrange a site visit. 👇",
  ];
  if (nextBudgetCount > 0) {
    lines.push(
      '',
      `If none of these suits you, I also have ${nextBudgetCount} ${nextBudgetCount === 1 ? 'property' : 'properties'} in the next budget range. Would you like to explore them?`
    );
  }
  return lines.join('\n');
}

export function buildListingInterestReply(pick: ShownListing): string {
  const label = pick.code ? `${pick.title} (${pick.code})` : pick.title;
  return [
    `🙏 *Thank you!* You've selected *${label}*.`,
    ...(pick.url
      ? ['', `🔗 View photos and full property details: ${pick.url}`]
      : []),
    '',
    'One of our consultants has been notified and will call you shortly to answer your questions and arrange a site visit.',
  ].join('\n');
}

function selectedListingFromVars(
  vars: Record<string, unknown> | null | undefined
): ShownListing | null {
  const value = vars?.[SELECTED_LISTING_VAR];
  if (!value || typeof value !== 'object') return null;
  const candidate = value as Partial<ShownListing>;
  if (
    typeof candidate.n !== 'number' ||
    typeof candidate.id !== 'string' ||
    typeof candidate.title !== 'string'
  ) {
    return null;
  }
  return {
    n: candidate.n,
    id: candidate.id,
    title: candidate.title,
    code: typeof candidate.code === 'string' ? candidate.code : null,
    url: typeof candidate.url === 'string' ? candidate.url : undefined,
  };
}

function nextBudgetListingsFromVars(
  vars: Record<string, unknown> | null | undefined
): ListingRow[] {
  const value = vars?.[NEXT_BUDGET_LISTINGS_VAR];
  if (!Array.isArray(value)) return [];
  return value.filter((candidate): candidate is ListingRow => {
    if (!candidate || typeof candidate !== 'object') return false;
    const row = candidate as Partial<ListingRow>;
    return typeof row.id === 'string' && typeof row.title === 'string';
  });
}

/**
 * Resolves a reply like "2", "no 2" or "#2" against the listings last
 * shown. Anything that isn't a single in-range number returns null, so
 * ordinary chat falls through to the existing fallback policy rather
 * than being mistaken for a selection.
 *
 * Exported for tests.
 */
export function matchListingSelection(
  text: string,
  shown: ShownListing[]
): ShownListing | null {
  if (!shown || shown.length === 0) return null;
  const cleaned = (text || '')
    .trim()
    .toLowerCase()
    .replace(/^(no\.?|number|#|option)\s*/, '');
  // One number and nothing else — "2 and 4" is a conversation for an
  // agent, and "call me on 9880012345" is certainly not a selection.
  if (!/^\d{1,2}[.)]?$/.test(cleaned)) return null;
  const n = parseInt(cleaned, 10);
  return shown.find((s) => s.n === n) ?? null;
}

/**
 * Files a numbered pick as a real inquiry against that property, so it
 * shows on the listing and in Pulse rather than living only in the chat
 * transcript. Then routes the run to whichever branch on the current
 * node leads to an agent, since a named property is the strongest buying
 * signal this funnel can collect.
 *
 * Returns the next node key, or null to let the fallback policy run
 * (the node has no agent branch — nothing sensible to advance to).
 */
async function recordListingInterest(
  db: AdminClient,
  run: FlowRunRow,
  node: FlowNodeRow,
  pick: ShownListing
): Promise<string | null> {
  if (run.contact_id) {
    const { error } = await db.from('contact_property_inquiries').upsert(
      {
        contact_id: run.contact_id,
        property_id: pick.id,
        account_id: run.account_id,
        inquiry_source: 'WhatsApp Flow',
        notes: `Replied "${pick.n}" to the listings sent in chat.`,
      },
      { onConflict: 'contact_id,property_id', ignoreDuplicates: true }
    );
    if (error) {
      // A failed write must not swallow the customer's reply — they
      // still get routed to an agent below.
      console.error('[flows] listing interest upsert failed:', error.message);
    } else {
      const { error: markerError } = await db
        .from('contact_property_inquiries')
        .update({ via_portal_link: false })
        .eq('account_id', run.account_id)
        .eq('contact_id', run.contact_id)
        .eq('property_id', pick.id)
        .eq('via_portal_link', true);
      if (markerError) {
        console.error(
          '[flows] listing interest marker failed:',
          markerError.message
        );
      }
    }
  }

  await logEvent(db, run.id, 'reply_received', node.node_key, {
    reason: 'listing_interest',
    property_id: pick.id,
    property_code: pick.code,
    selection: pick.n,
  });

  let selectedUrl = pick.url;
  if (!selectedUrl) {
    try {
      selectedUrl = await accountPropertyShowcaseUrl(
        db,
        run.account_id,
        { id: pick.id, property_code: pick.code },
        run.contact_id
      );
    } catch {
      selectedUrl = undefined;
    }
  }
  const selected = { ...pick, url: selectedUrl };
  const vars = {
    ...run.vars,
    interested_property: pick.code
      ? `${pick.title} (${pick.code})`
      : pick.title,
    interested_property_link: selectedUrl,
    [SELECTED_LISTING_VAR]: selected,
  };
  await db.from('flow_runs').update({ vars }).eq('id', run.id);
  run.vars = vars;

  return resolveInterestTarget(
    node.config as unknown as SendButtonsNodeConfig & ListingInterestRouting
  );
}

/**
 * Where a listing-number reply advances to. An explicit
 * `interest_node_key` on the node wins; otherwise fall back to whichever
 * button reads like an agent handoff, which is what the shipped template
 * and every flow seeded from it look like. Renaming those buttons in the
 * builder degrades to the last button rather than to nothing.
 *
 * Exported for tests.
 */
export function resolveInterestTarget(
  cfg: SendButtonsNodeConfig & ListingInterestRouting
): string | null {
  if (cfg.interest_node_key) return cfg.interest_node_key;
  const agentButton = cfg.buttons?.find((b) =>
    /agent|talk|contact/i.test(b.title)
  );
  return (
    agentButton?.next_node_key ??
    cfg.buttons?.[cfg.buttons.length - 1]?.next_node_key ??
    null
  );
}

/**
 * Query the account's published properties and format them into a
 * WhatsApp-friendly text message.  Respects the node's optional
 * type / listing_type filters and limit, and the run's collected budget.
 */
/**
 * The standing invitation that belongs under every listing set we
 * send. A lead is shown at most a handful of properties chosen by
 * whatever brief we hold; the showcase is the whole live catalog, open
 * whenever they feel like looking, without waiting on an agent or on
 * the next matching listing to arrive.
 */
export function browseAllHint(url: string): string {
  return `🔎 Browse every live listing anytime: ${url}`;
}

/** Appends the invitation when the account has a reachable showcase. */
function withBrowseLine(text: string, line: string | null): string {
  return line ? `${text}\n\n${line}` : text;
}

/** The account's showcase, attributed to this contact so the visit
 *  shows up in Showcase Pulse. Null when it cannot be built — the
 *  listings still go out. */
async function showcaseBrowseLine(
  db: AdminClient,
  run: FlowRunRow
): Promise<string | null> {
  try {
    const url = await accountShowcaseBrowseUrl(
      db,
      run.account_id,
      run.contact_id
    );
    return url ? browseAllHint(url) : null;
  } catch {
    return null;
  }
}

async function fetchAndFormatPropertyListings(
  db: AdminClient,
  run: FlowRunRow,
  cfg: SendPropertyListingsNodeConfig
): Promise<{
  text: string;
  shown: ShownListing[];
  nextBudget: ListingRow[];
}> {
  const limit = Math.max(1, Math.min(cfg.limit ?? 5, 10));
  // Over-fetch so the budget the lead already gave can pick which of
  // these fill the slots, rather than whichever happen to be newest.
  // Never re-offer a listing this contact has already been sent, by the
  // bot or by an agent: re-sending it reads as nobody having kept track
  // of what went out. Same ledger the alert and follow-up paths use.
  // Read first so the pool can be widened to cover them — filtering
  // after a fixed cap would report an empty inventory to a repeat
  // contact while older unoffered listings sat just past the cut.
  const excluded = await alreadyOfferedPropertyIds(db, run);
  const pool = Math.min(limit * 6 + excluded.size, 200);
  let query = db
    .from('properties')
    .select(
      'id, title, location, type, bedrooms, area_sqft, price, property_code, listing_type, rental_income, roi, floor_tenancies'
    )
    .eq('account_id', run.account_id)
    .eq('is_published', true)
    .eq('status', 'Available')
    .order('created_at', { ascending: false })
    .limit(pool);

  if (cfg.filter_types && cfg.filter_types.length > 0) {
    query = query.in('type', cfg.filter_types);
  } else if (cfg.filter_type) {
    query = query.eq('type', cfg.filter_type);
  }
  if (cfg.filter_listing_type) {
    query = query.eq('listing_type', cfg.filter_listing_type);
  }

  const { data: properties, error } = await query;
  if (error) {
    console.error('[flows] property listings query failed:', error.message);
    throw new Error(`Property query failed: ${error.message}`);
  }

  const fresh = ((properties ?? []) as ListingRow[]).filter(
    (p) => !excluded.has(p.id)
  );

  const intro = cfg.intro_text
    ? interpolateVars(cfg.intro_text, run.vars)
    : '🏡 *Available Properties*\n';

  const browseLine = await showcaseBrowseLine(db, run);

  if (fresh.length === 0) {
    return {
      text: withBrowseLine(
        cfg.empty_text ??
          `${intro}\n\nSorry, no matching properties are currently available. Our team will reach out when something suitable is listed.`,
        browseLine
      ),
      shown: [],
      nextBudget: [],
    };
  }

  // A lead who typed their budget at a buttons step instead of the
  // question never sets vars.budget — that text lands on the contact as
  // an unmatched reply. Falling back to the extracted pref_budget_max
  // means the answer still counts, wherever they happened to give it.
  const confirmedContactBudget = await contactBudgetText(db, run);
  const budgetText = effectiveBudgetText(
    confirmedContactBudget,
    typeof run.vars?.budget === 'string' ? run.vars.budget : null
  );

  const { withinBudget, aboveBudget, nextBudget } = splitByBudget(
    preferLocality(
      fresh,
      typeof run.vars?.locality === 'string' ? run.vars.locality : null
    ),
    budgetText,
    limit,
    cfg.filter_listing_type === 'Rent' ? 'rent' : 'sale'
  );
  const shown = [...withinBudget, ...aboveBudget];

  if (shown.length === 0) {
    return {
      text: withBrowseLine(
        cfg.empty_text ??
          '🔍 *Nothing close to your confirmed budget is available right now.*\n\nOur team will reach out when a suitable property is listed.',
        browseLine
      ),
      shown: [],
      nextBudget,
    };
  }

  const currency = '₹';
  const lines: (string | null)[] = [intro, ''];
  const shownListings: ShownListing[] = [];
  const yieldingCategory = /rent\s*yield/i.test(
    `${cfg.intro_text ?? ''} ${String(run.vars?.category ?? '')}`
  );

  for (let i = 0; i < shown.length; i++) {
    const p = shown[i];
    const idx = i + 1;
    // The stretch options are separated rather than silently mixed in —
    // a lead who said 1-2cr should not have to read four prices to work
    // out that nothing here is theirs.
    if (withinBudget.length > 0 && i === withinBudget.length) {
      lines.push('_Above your budget, but worth a look:_', '');
    }
    const priceLabel =
      (p.listing_type === 'Rent' || p.listing_type === 'Built to Suit') &&
      p.price
        ? `${currency}${(p.price / 1000).toFixed(0)}K/month`
        : p.listing_type === 'JV/JD'
          ? 'JV / Joint Development — enquire'
          : p.price
            ? formatInrCompact(p.price)
            : 'Price on request';

    const specs = [
      p.type,
      p.bedrooms ? `${p.bedrooms} BHK` : null,
      p.area_sqft ? `${p.area_sqft} sqft` : null,
    ]
      .filter(Boolean)
      .join(' | ');

    const showcaseLink = await accountPropertyShowcaseUrl(
      db,
      run.account_id,
      p,
      run.contact_id
    );

    lines.push(`${idx}. *${p.title}* — ${p.location}`);
    if (specs) lines.push(`   ${specs}`);
    lines.push(`   Price: ${priceLabel}`);
    if (yieldingCategory) {
      if (p.rental_income) {
        lines.push(
          `   Rent: ${currency}${p.rental_income.toLocaleString('en-IN')}/month`
        );
      }
      if (p.roi) lines.push(`   Yield: ${p.roi}%`);
      const tenants = (p.floor_tenancies ?? [])
        .map((row) => row.tenant_name?.trim())
        .filter((name): name is string => Boolean(name));
      if (tenants.length > 0) {
        lines.push(
          `   Tenant${tenants.length === 1 ? '' : 's'}: ${tenants.slice(0, 3).join(', ')}${tenants.length > 3 ? ` +${tenants.length - 3}` : ''}`
        );
      }
    }
    if (p.property_code) lines.push(`   Code: ${p.property_code}`);
    lines.push(`   🔗 ${showcaseLink}`);
    lines.push('');
    shownListings.push({
      n: idx,
      id: p.id,
      title: p.title,
      code: p.property_code ?? null,
      url: showcaseLink,
    });
  }

  // The cap covers the invitation too: appending after the slice could
  // push the payload past what Meta accepts and cost the whole message.
  const bodyBudget = 4000 - (browseLine ? browseLine.length + 2 : 0);
  return {
    text: withBrowseLine(
      lines
        .filter((l): l is string => l !== null)
        .join('\n')
        .slice(0, bodyBudget),
      browseLine
    ),
    shown: shownListings,
    nextBudget,
  };
}

async function sendNextBudgetListings(
  db: AdminClient,
  run: FlowRunRow,
  found: ListingRow[]
): Promise<void> {
  const { data: hidden, error: hiddenError } = await db
    .from('properties')
    .select('id')
    .eq('account_id', run.account_id)
    .in(
      'id',
      found.map((listing) => listing.id)
    )
    .not('moderation_hold_at', 'is', null);
  if (hiddenError) throw new Error(hiddenError.message);
  const hiddenIds = new Set((hidden ?? []).map((row) => row.id));
  const properties = found.filter((listing) => !hiddenIds.has(listing.id));
  if (properties.length === 0) {
    await engineSendText({
      accountId: run.account_id,
      userId: run.user_id,
      conversationId: run.conversation_id!,
      contactId: run.contact_id!,
      text: 'We have no options to show you in the next budget range right now.',
    });
    return;
  }
  const shown: ShownListing[] = [];
  const lines = [
    `Here ${properties.length === 1 ? 'is' : 'are'} ${properties.length} ${properties.length === 1 ? 'option' : 'options'} in the next budget range:`,
    '',
  ];

  for (let i = 0; i < properties.length; i += 1) {
    const property = properties[i];
    const url = await accountPropertyShowcaseUrl(
      db,
      run.account_id,
      property,
      run.contact_id
    );
    const price = property.price
      ? formatInrCompact(property.price)
      : 'Price on request';
    const specs = [
      property.type,
      property.area_sqft ? `${property.area_sqft} sqft` : null,
    ]
      .filter(Boolean)
      .join(' | ');
    lines.push(`*${i + 1}. ${property.title}*`);
    if (specs) lines.push(specs);
    lines.push(
      `📍 ${property.location ?? 'Location available on request'}`,
      `Price: ${price}`,
      url,
      ''
    );
    shown.push({
      n: i + 1,
      id: property.id,
      title: property.title,
      code: property.property_code,
      url,
    });
  }
  lines.push(
    'Interested in one? Reply with its number to open the full details, and our consultant will call you shortly.'
  );

  const { whatsapp_message_id } = await engineSendText({
    accountId: run.account_id,
    userId: run.user_id,
    conversationId: run.conversation_id!,
    contactId: run.contact_id!,
    text: lines.filter(Boolean).join('\n').slice(0, 4000),
  });
  await logListingsSent(
    db,
    run.account_id,
    run.user_id,
    run.contact_id!,
    shown.map((listing) => listing.id)
  );
  const vars = {
    ...run.vars,
    [SHOWN_LISTINGS_VAR]: shown,
    [NEXT_BUDGET_LISTINGS_VAR]: [],
  };
  await db.from('flow_runs').update({ vars }).eq('id', run.id);
  run.vars = vars;
  await logEvent(db, run.id, 'message_sent', run.current_node_key, {
    reason: 'next_budget_listings_sent',
    whatsapp_message_id,
    listing_count: shown.length,
  });
}

async function logEvent(
  db: AdminClient,
  flowRunId: string,
  event_type:
    | 'started'
    | 'node_entered'
    | 'message_sent'
    | 'reply_received'
    | 'fallback_fired'
    | 'handoff'
    | 'timeout'
    | 'error'
    | 'completed',
  node_key: string | null,
  payload: Record<string, unknown> = {}
): Promise<void> {
  const { error } = await db.from('flow_run_events').insert({
    flow_run_id: flowRunId,
    event_type,
    node_key,
    payload,
  });
  if (error) {
    // Logging failure is non-fatal — surface but don't throw.
    console.error('[flows] logEvent error:', error.message);
  }
}

/**
 * Idempotency check — has a `reply_received` event with this Meta
 * message_id already been recorded for any of the contact's flow
 * runs? If yes, the inbound is a duplicate (Meta retry) and we
 * exit without re-advancing.
 *
 * Implementation note: scoped to runs belonging to this user/contact
 * so the lookup is cheap (the index on flow_run_events(flow_run_id,
 * event_type) plus the small set of runs per contact).
 */
async function isDuplicateInbound(
  db: AdminClient,
  accountId: string,
  contactId: string,
  metaMessageId: string
): Promise<boolean> {
  // Fetch ALL run ids for this contact in this account (active +
  // historical). Bounded by how many flows the customer has been
  // through — small.
  const { data: runs } = await db
    .from('flow_runs')
    .select('id')
    .eq('account_id', accountId)
    .eq('contact_id', contactId);
  if (!runs?.length) return false;
  const runIds = runs.map((r) => (r as { id: string }).id);

  const { count } = await db
    .from('flow_run_events')
    .select('id', { count: 'exact', head: true })
    .in('flow_run_id', runIds)
    .eq('event_type', 'reply_received')
    .filter('payload->>meta_message_id', 'eq', metaMessageId);
  return (count ?? 0) > 0;
}

/** Has this contact already been through this flow? */
async function hasRunBefore(
  db: AdminClient,
  accountId: string,
  flowId: string,
  contactId: string
): Promise<boolean> {
  const { data, error } = await db
    .from('flow_runs')
    .select('id')
    .eq('account_id', accountId)
    .eq('flow_id', flowId)
    .eq('contact_id', contactId)
    .limit(1);
  if (error) {
    console.error('[flows] hasRunBefore error:', error.message);
    return false;
  }
  return ((data as unknown[] | null) ?? []).length > 0;
}

async function findEntryFlow(
  db: AdminClient,
  accountId: string,
  contactId: string,
  message: ParsedInbound,
  isFirstInbound: boolean,
  repliesRatherThanOpens: boolean
): Promise<FlowRow | null> {
  // Text messages and interactive button replies can match entry triggers.
  // Interactive list replies are excluded — they advance existing flows.
  // Template QUICK_REPLY buttons send `interactive_reply` with the button
  // title as text; this lets a button press start a new flow.
  const msgKind = message.kind;
  if (msgKind !== 'text' && msgKind !== 'interactive_reply') {
    console.log(
      `[flows][findEntryFlow] Skipped: message kind=${msgKind} is not text or interactive_reply`
    );
    return null;
  }

  // Pull all active flows for this account. Active set is bounded
  // (the builder discourages double-trigger overlap; partial index
  // makes the lookup index-supported).
  const { data: flows, error } = await db
    .from('flows')
    .select('*')
    .eq('account_id', accountId)
    .eq('status', 'active')
    .order('created_at', { ascending: true });
  if (error || !flows) {
    console.log(
      `[flows][findEntryFlow] DB error or no flows: ${error?.message || 'empty result'}`
    );
    return null;
  }

  const typed = flows as FlowRow[];
  console.log(
    `[flows][findEntryFlow] Found ${typed.length} active flow(s) for account ${accountId}`
  );

  // Extract the text to match against keywords:
  // - text messages: use the message body
  // - interactive replies (button presses): use the button title
  const matchText =
    message.kind === 'text'
      ? message.text
      : message.kind === 'interactive_reply'
        ? message.reply_title
        : '';
  console.log(`[flows][findEntryFlow] Matching text: "${matchText}"`);

  for (const flow of typed) {
    console.log(
      `[flows][findEntryFlow] Checking flow: id=${flow.id}, name=${flow.name}, trigger_type=${flow.trigger_type}`
    );
    if (flow.trigger_type === 'keyword') {
      const cfg = flow.trigger_config as KeywordTriggerConfig;
      console.log(
        `[flows][findEntryFlow]   Keywords: [${cfg.keywords?.join(', ') || 'none'}], match_type=${cfg.match_type || 'contains'}`
      );
      const matched = matchesKeywordTrigger(matchText, cfg);
      console.log(`[flows][findEntryFlow]   Match result: ${matched}`);
      if (matched) {
        if (
          repliesRatherThanOpens &&
          (await hasRunBefore(db, accountId, flow.id, contactId))
        ) {
          console.log(
            `[flows][findEntryFlow]   Skipped: this contact has already been through this flow and the message replies rather than opens`
          );
          continue;
        }
        return flow;
      }
    } else if (
      flow.trigger_type === 'first_inbound_message' &&
      isFirstInbound
    ) {
      console.log(
        `[flows][findEntryFlow]   Matched first_inbound_message trigger`
      );
      return flow;
    }
    // 'manual' triggers do not auto-start from inbound messages.
  }
  console.log(
    `[flows][findEntryFlow] No flow matched for text: "${matchText}"`
  );
  return null;
}

// ============================================================
// Node executors — each handles ONE node type. send_buttons and
// send_list also persist `last_prompt_message_id` so the inbox
// thread can quote the prompt the customer is replying to.
// ============================================================

async function sendButtonsAndSuspend(
  db: AdminClient,
  run: FlowRunRow,
  node: FlowNodeRow,
  // Reprompts pass REPROMPT_BODY_TEXT — same buttons, apologetic copy,
  // and no header (headers carry branch-intro phrasing).
  bodyOverride?: string
): Promise<{ outcome: 'advanced'; node_key: string }> {
  const cfg = node.config as unknown as SendButtonsNodeConfig;
  const nextBudget = nextBudgetListingsFromVars(run.vars);
  const buttons =
    !bodyOverride && nextBudget.length > 0
      ? [
          {
            id: EXPLORE_NEXT_BUDGET_REPLY_ID,
            title: 'Next Budget Range',
          },
          ...cfg.buttons
            .filter((button) => /agent|talk|contact/i.test(button.title))
            .slice(0, 2)
            .map((button) => ({
              id: button.reply_id,
              title: button.title,
            })),
        ]
      : cfg.buttons.map((button) => ({
          id: button.reply_id,
          title: button.title,
        }));
  const { whatsapp_message_id } = await engineSendInteractiveButtons({
    accountId: run.account_id,
    userId: run.user_id,
    conversationId: run.conversation_id!,
    contactId: run.contact_id!,
    bodyText:
      bodyOverride ??
      (nextBudget.length > 0
        ? buildPostListingsPrompt(nextBudget.length)
        : cfg.text),
    headerText: bodyOverride ? undefined : cfg.header_text,
    footerText: cfg.footer_text,
    buttons,
  });
  await logEvent(db, run.id, 'message_sent', node.node_key, {
    node_type: 'send_buttons',
    whatsapp_message_id,
  });
  // Look up our internal message id so we can stash it on the run.
  // Cheap — indexed on `messages.message_id`.
  const { data: msg } = await db
    .from('messages')
    .select('id')
    .eq('message_id', whatsapp_message_id)
    .maybeSingle();
  await db
    .from('flow_runs')
    .update({
      last_prompt_message_id: (msg as { id: string } | null)?.id ?? null,
    })
    .eq('id', run.id);
  return { outcome: 'advanced', node_key: node.node_key };
}

async function sendListAndSuspend(
  db: AdminClient,
  run: FlowRunRow,
  node: FlowNodeRow,
  // Reprompts pass REPROMPT_BODY_TEXT — see sendButtonsAndSuspend.
  bodyOverride?: string
): Promise<{ outcome: 'advanced'; node_key: string }> {
  const cfg = node.config as unknown as SendListNodeConfig;
  const { whatsapp_message_id } = await engineSendInteractiveList({
    accountId: run.account_id,
    userId: run.user_id,
    conversationId: run.conversation_id!,
    contactId: run.contact_id!,
    bodyText: bodyOverride ?? cfg.text,
    buttonLabel: cfg.button_label,
    headerText: bodyOverride ? undefined : cfg.header_text,
    footerText: cfg.footer_text,
    sections: cfg.sections.map((s) => ({
      title: s.title,
      rows: s.rows.map((r) => ({
        id: r.reply_id,
        title: r.title,
        description: r.description,
      })),
    })),
  });
  await logEvent(db, run.id, 'message_sent', node.node_key, {
    node_type: 'send_list',
    whatsapp_message_id,
  });
  const { data: msg } = await db
    .from('messages')
    .select('id')
    .eq('message_id', whatsapp_message_id)
    .maybeSingle();
  await db
    .from('flow_runs')
    .update({
      last_prompt_message_id: (msg as { id: string } | null)?.id ?? null,
    })
    .eq('id', run.id);
  return { outcome: 'advanced', node_key: node.node_key };
}

/** Vars worth telling an agent about, in the order they read naturally.
 *  Underscored engine bookkeeping (the shown-listings array) is skipped. */
const BRIEF_VAR_LABELS: [key: string, label: string][] = [
  ['intent', 'Looking to'],
  ['category', 'Type'],
  ['budget', 'Budget'],
  ['locality', 'Area'],
  ['interested_property', 'Interested in'],
  ['interested_property_link', 'Property link'],
  ['email', 'Email'],
];

/**
 * The one-line brief an agent needs to open this conversation cold:
 * everything the funnel collected, in reading order, skipping what it
 * never got. Empty string when the run captured nothing.
 *
 * Exported for tests.
 */
export function buildHandoffBrief(
  vars: Record<string, unknown> | null | undefined
): string {
  if (!vars) return '';
  const parts: string[] = [];
  for (const [key, label] of BRIEF_VAR_LABELS) {
    const value = vars[key];
    if (typeof value === 'string' && value.trim()) {
      parts.push(`${label}: ${value.trim()}`);
    }
  }
  return parts.join(' · ');
}

async function executeHandoff(
  db: AdminClient,
  run: FlowRunRow,
  node: FlowNodeRow
): Promise<void> {
  const cfg = node.config as { assign_to?: string; note?: string };

  // Who picks this up: the node's explicit assignee while they are still
  // in the account, else whoever the conversation is already routed to,
  // else the account owner. Resolved before the update so the
  // notification and the assignment agree.
  const assignTo =
    cfg.assign_to &&
    (await resolveTeamForAgent(db, run.account_id, cfg.assign_to)).valid
      ? cfg.assign_to
      : null;
  const { data: conv } = run.conversation_id
    ? await db
        .from('conversations')
        .select('assigned_agent_id')
        .eq('id', run.conversation_id)
        .maybeSingle()
    : { data: null };
  const assignee =
    assignTo ?? (conv?.assigned_agent_id as string | null) ?? run.user_id;

  const convUpdate: Record<string, unknown> = {
    status: 'pending',
    updated_at: new Date().toISOString(),
  };
  if (assignTo) convUpdate.assigned_agent_id = assignTo;
  if (run.conversation_id) {
    await db
      .from('conversations')
      .update(convUpdate)
      .eq('id', run.conversation_id);
  }

  const brief = buildHandoffBrief(run.vars);

  // The brief belongs on the contact, not only in this run's event log:
  // requirements is what matching, Radar and the buyer digest read, and
  // it outlives the flow run.
  if (run.contact_id && brief) {
    const { data: contact } = await db
      .from('contacts')
      .select('name, requirements')
      .eq('id', run.contact_id)
      .maybeSingle();
    const merged = appendRequirement(
      contact?.requirements as string | null,
      brief
    );
    if (merged && merged !== contact?.requirements) {
      await db
        .from('contacts')
        .update({ requirements: merged })
        .eq('id', run.contact_id);
    }
  }

  // A lead who asked for a human is told to a human. Without this the
  // handoff only flipped the conversation to 'pending' and hoped somebody
  // was looking at the inbox.
  if (assignee) {
    const { data: contact } = run.contact_id
      ? await db
          .from('contacts')
          .select('name, phone')
          .eq('id', run.contact_id)
          .maybeSingle()
      : { data: null };
    const who =
      (contact?.name as string | null) ||
      (contact?.phone as string | null) ||
      'A lead';
    try {
      await createNotification({
        accountId: run.account_id,
        userId: assignee,
        type: 'new_message',
        eventKey: 'flow_handoff',
        title: `${who} asked to speak to an agent`,
        body: brief || cfg.note || null,
        entityType: 'conversation',
        entityId: run.conversation_id,
        link: run.conversation_id
          ? `/inbox?conversation=${run.conversation_id}`
          : null,
        whatsappText: [
          '🙋 *A lead asked to speak to an agent*',
          `👤 ${who}`,
          brief ? `\n${brief}` : null,
          '',
          BRIDGE_REPLY_HINT,
        ]
          .filter((l): l is string => l !== null)
          .join('\n'),
      });
    } catch (err) {
      // A notification failure must not strand the run mid-handoff.
      console.error('[flows] handoff notification failed:', err);
    }
  }

  await logEvent(db, run.id, 'handoff', node.node_key, {
    note: cfg.note ?? null,
    brief: brief || null,
    assigned_to: assignee ?? null,
  });
  await endRun(db, run.id, 'handed_off', 'handoff_node');
}

const DEFAULT_LISTING_INTAKE_PROMPT =
  '📋 *List Your Property*\n\n' +
  'Ready to get your property in front of serious buyers? Just share a few details and photos, ' +
  "and we'll put together a polished listing for you.\n\n" +
  '• 📸 *Photos* — any angle, as many as you have\n' +
  '• 📝 *Details* — location, price, type, BHK, area, amenities, anything else worth mentioning\n\n' +
  "Send it all at once or a bit at a time — we'll piece it together and show you a preview before it goes live.\n\n" +
  '_Type *cancel* anytime to stop._';

/** Reply id for the "Talk to an Agent" button shown when an account's
 *  property limit blocks a new WhatsApp submission. Handled explicitly
 *  by `processExternalListingMessage` when an active session exists. */
const TALK_TO_AGENT_LIMIT_REPLY_ID = 'talk_to_agent_limit';

async function sendPropertyLimitReachedMessage(
  db: AdminClient,
  run: FlowRunRow,
  node: FlowNodeRow
): Promise<void> {
  const accountMeta = await loadAccountMeta(db, run.account_id);
  const phone = accountMeta.contact_phone;
  const businessName = accountMeta.business_name;
  const text =
    `⚠️ *We're unable to accept new listings right now.*\n\n` +
    `${businessName ? `*${businessName}*'s` : "The property owner's"} account has reached its listing capacity. ` +
    `Please reach out to them directly to arrange your submission.` +
    (phone ? `\n\n📞 Call or WhatsApp: ${phone}` : '');

  try {
    const { whatsapp_message_id } = await engineSendInteractiveButtons({
      accountId: run.account_id,
      userId: run.user_id,
      conversationId: run.conversation_id!,
      contactId: run.contact_id!,
      bodyText: text,
      buttons: [
        { id: TALK_TO_AGENT_LIMIT_REPLY_ID, title: 'Talk to an Agent' },
      ],
    });
    await logEvent(db, run.id, 'message_sent', node.node_key, {
      node_type: 'start_property_intake',
      reason: 'property_limit_reached',
      whatsapp_message_id,
    });
  } catch (err) {
    await logEvent(db, run.id, 'error', node.node_key, {
      reason: 'property_limit_message_failed',
      detail: err instanceof Error ? err.message : String(err),
    });
  }

  // Flag the conversation for staff — the lister can't self-serve past
  // this point, so someone needs to reach out (or approve/reject a
  // pending listing to free up a slot, or upgrade the plan).
  if (run.conversation_id) {
    await db
      .from('conversations')
      .update({ status: 'pending', updated_at: new Date().toISOString() })
      .eq('id', run.conversation_id);
  }
}

/**
 * Kicks off the WhatsApp AI listing intake for an external (non-staff)
 * customer who tapped "List My Property". Sends the intro prompt, opens
 * a `property_draft_sessions` row tagged `session_mode: 'external'`, and
 * ends the run — `chatbot-engine.ts`'s `processExternalListingMessage`
 * picks up every inbound message for this contact from here on, exactly
 * mirroring the account owner's own AI listing flow. The resulting
 * property lands as `status: 'Pending Review'` pending owner approval.
 *
 * Deliberately never touches `contact_draft_sessions` or any contact
 * classification/creation logic — this path must never create a contact.
 *
 * Checks the account's plan property limit up front — no point walking
 * someone through photos/details only to reject the submission at
 * Confirm. `processExternalListingMessage` re-checks the same limit at
 * Confirm time as a defensive fallback (the count can change while
 * they're mid-draft).
 */
async function executeStartPropertyIntake(
  db: AdminClient,
  run: FlowRunRow,
  node: FlowNodeRow
): Promise<void> {
  const cfg = node.config as unknown as StartPropertyIntakeNodeConfig;

  const { limitReached } = await checkAccountPropertyLimit(db, run.account_id);
  if (limitReached) {
    await sendPropertyLimitReachedMessage(db, run, node);
    await endRun(db, run.id, 'handed_off', 'property_limit_reached');
    return;
  }

  try {
    const { whatsapp_message_id } = await engineSendText({
      accountId: run.account_id,
      userId: run.user_id,
      conversationId: run.conversation_id!,
      contactId: run.contact_id!,
      text: cfg.intro_text || DEFAULT_LISTING_INTAKE_PROMPT,
    });
    await logEvent(db, run.id, 'message_sent', node.node_key, {
      node_type: 'start_property_intake',
      whatsapp_message_id,
    });
  } catch (err) {
    await logEvent(db, run.id, 'error', node.node_key, {
      reason: 'listing_intake_prompt_failed',
      detail: err instanceof Error ? err.message : String(err),
    });
  }

  // Idempotent — a retried webhook delivery for the same button tap
  // would otherwise violate the UNIQUE(contact_id) constraint.
  const { error: insertErr } = await db.from('property_draft_sessions').insert({
    account_id: run.account_id,
    contact_id: run.contact_id!,
    draft_data: { images: [] },
    status: 'collecting',
    session_mode: 'external',
  });
  if (
    insertErr &&
    !insertErr.message?.includes('23505') &&
    !insertErr.message?.includes('duplicate key')
  ) {
    console.error(
      '[flows] executeStartPropertyIntake insert error:',
      insertErr.message
    );
  }

  await logEvent(db, run.id, 'handoff', node.node_key, {
    note: 'External WhatsApp lister started property intake.',
  });
  await endRun(db, run.id, 'handed_off', 'property_intake_started');
}

/**
 * Resolve a condition node's subject value from DB / run state, then
 * call the pure `evaluateConditionPredicate`. Splits out so the
 * predicate itself stays unit-testable without a Supabase mock.
 *
 * Subject sources:
 *   - `var` → `flow_runs.vars[subject_key]` (captured by collect_input
 *     or http_fetch in v2).
 *   - `tag` → present iff `contact_tags(contact_id, tag_id)` exists.
 *     `subject_key` IS the tag UUID; the SELECT returns 1 row or 0.
 *   - `contact_field` → one of name/email/phone/company on `contacts`.
 */
async function evaluateConditionNode(
  db: AdminClient,
  run: FlowRunRow,
  cfg: ConditionNodeConfig
): Promise<boolean> {
  let subjectValue: string | undefined;
  if (cfg.subject === 'var') {
    const v = run.vars[cfg.subject_key];
    subjectValue =
      typeof v === 'string' ? v : v === undefined ? undefined : String(v);
  } else if (cfg.subject === 'tag') {
    const { count } = await db
      .from('contact_tags')
      .select('contact_id', { count: 'exact', head: true })
      .eq('contact_id', run.contact_id!)
      .eq('tag_id', cfg.subject_key);
    // For tags, "present" really is the only meaningful test — the
    // `present`/`absent` operators are the natural fit. equals/contains
    // against a tag UUID would still work mechanically (compare its
    // existence to the value).
    subjectValue = (count ?? 0) > 0 ? cfg.subject_key : undefined;
  } else {
    const ALLOWED = ['name', 'email', 'phone', 'company'] as const;
    type AllowedField = (typeof ALLOWED)[number];
    if (!ALLOWED.includes(cfg.subject_key as AllowedField)) {
      throw new Error(`unsupported contact_field: ${cfg.subject_key}`);
    }
    const { data } = await db
      .from('contacts')
      .select(cfg.subject_key)
      .eq('id', run.contact_id!)
      .maybeSingle();
    const raw = (data as Record<string, unknown> | null)?.[cfg.subject_key];
    subjectValue = typeof raw === 'string' && raw.length > 0 ? raw : undefined;
  }
  return evaluateConditionPredicate({
    operator: cfg.operator,
    subjectValue,
    configValue: cfg.value,
  });
}

/**
 * Tiny `{{vars.foo}}` interpolation. Used by send_message + collect_input
 * prompt text so a captured `name` can show up in the next prompt
 * ("Thanks {{vars.name}}, what's your email?"). Missing vars render as
 * empty string — the same behavior as the automations engine.
 */
function interpolateVars(
  template: string,
  vars: Record<string, unknown>,
  account?: Record<string, string>
): string {
  if (!template) return '';
  let result = template.replace(/\{\{vars\.([a-zA-Z0-9_]+)\}\}/g, (_, key) => {
    const v = vars[key];
    return v === undefined || v === null ? '' : String(v);
  });
  if (account) {
    result = result.replace(/\{\{account\.([a-zA-Z0-9_]+)\}\}/g, (_, key) => {
      return account[key] ?? '';
    });
  }
  return result;
}

async function loadAccountMeta(
  db: AdminClient,
  accountId: string
): Promise<Record<string, string>> {
  const [settings, account] = await Promise.all([
    db
      .from('showcase_settings')
      .select('contact_phone')
      .eq('account_id', accountId)
      .maybeSingle(),
    db.from('accounts').select('name').eq('id', accountId).maybeSingle(),
  ]);
  if (settings.error || account.error) {
    console.error(
      '[flows] loadAccountMeta error:',
      (settings.error || account.error)?.message
    );
  }
  return {
    contact_phone: settings.data?.contact_phone ?? '',
    business_name: account.data?.name ?? '',
  };
}

async function endRun(
  db: AdminClient,
  runId: string,
  status: 'completed' | 'handed_off' | 'timed_out' | 'failed',
  reason: string
): Promise<void> {
  await db
    .from('flow_runs')
    .update({
      status,
      ended_at: new Date().toISOString(),
      end_reason: reason,
    })
    .eq('id', runId);
}

// ============================================================
// The synchronous advance loop. Walks through auto-advance nodes
// until it hits one that suspends (send_buttons/send_list) or
// terminates (handoff/end). Each suspending node persists the
// new current_node_key before returning.
// ============================================================

async function advanceFromNodeKey(
  db: AdminClient,
  run: FlowRunRow,
  startNodeKey: string,
  nodes: Map<string, FlowNodeRow>
): Promise<{ outcome: 'advanced' | 'completed' | 'handed_off' }> {
  let currentKey: string | null = startNodeKey;
  // Defensive cap — if a flow has a cycle (which the validator
  // SHOULD catch but doesn't yet in v1), we bail rather than loop.
  for (let safety = 0; safety < 64; safety += 1) {
    if (!currentKey) {
      await logEvent(db, run.id, 'error', null, {
        reason: 'next_node_key was null mid-advance',
      });
      await endRun(db, run.id, 'failed', 'missing_next_node');
      return { outcome: 'completed' };
    }
    const node: FlowNodeRow | null = nodes.get(currentKey) ?? null;
    if (!node) {
      await logEvent(db, run.id, 'error', currentKey, {
        reason: 'node_not_found',
      });
      await endRun(db, run.id, 'failed', 'node_not_found');
      return { outcome: 'completed' };
    }
    await logEvent(db, run.id, 'node_entered', node.node_key, {
      node_type: node.node_type,
    });

    if (node.node_type === 'start') {
      currentKey = (node.config as unknown as StartNodeConfig).next_node_key;
      continue;
    }
    if (node.node_type === 'send_message') {
      const cfg = node.config as unknown as SendMessageNodeConfig;
      const selectedListing = selectedListingFromVars(run.vars);
      // Written before the confirmation goes out, so the message and
      // the record can never disagree about what the lead agreed to.
      // When the write does not land, the confirmation is not sent
      // either: "you're on the list" to somebody the digest will skip
      // is the exact failure this node exists to end. The run advances
      // to its handoff regardless, so an agent picks the lead up.
      let subscribeFailed = false;
      if (cfg.grants_alerts_consent && run.contact_id) {
        subscribeFailed = !(await grantAlertsConsent(
          db,
          run.account_id,
          run.contact_id
        ));
        if (subscribeFailed) {
          await logEvent(db, run.id, 'error', node.node_key, {
            reason: 'alerts_consent_write_failed',
          });
        }
      }
      try {
        const accountMeta = await loadAccountMeta(db, run.account_id);
        const { whatsapp_message_id } = await engineSendText({
          accountId: run.account_id,
          userId: run.user_id,
          conversationId: run.conversation_id!,
          contactId: run.contact_id!,
          text: subscribeFailed
            ? SUBSCRIBE_UNCONFIRMED_TEXT
            : selectedListing
              ? buildListingInterestReply(selectedListing)
              : interpolateVars(cfg.text, run.vars, accountMeta),
        });
        if (selectedListing) {
          const nextVars = { ...run.vars };
          delete nextVars[SELECTED_LISTING_VAR];
          await db
            .from('flow_runs')
            .update({ vars: nextVars })
            .eq('id', run.id);
          run.vars = nextVars;
        }
        await logEvent(db, run.id, 'message_sent', node.node_key, {
          node_type: 'send_message',
          whatsapp_message_id,
        });
      } catch (err) {
        await logEvent(db, run.id, 'error', node.node_key, {
          reason: 'send_text_failed',
          detail: err instanceof Error ? err.message : String(err),
        });
        await endRun(db, run.id, 'failed', 'send_text_failed');
        return { outcome: 'completed' };
      }
      currentKey = cfg.next_node_key;
      continue;
    }
    if (node.node_type === 'send_media') {
      const cfg = node.config as unknown as SendMediaNodeConfig;
      try {
        const { whatsapp_message_id } = await engineSendMedia({
          accountId: run.account_id,
          userId: run.user_id,
          conversationId: run.conversation_id!,
          contactId: run.contact_id!,
          kind: cfg.media_type,
          link: storagePublicUrl(cfg.media_url),
          caption: cfg.caption
            ? interpolateVars(cfg.caption, run.vars)
            : undefined,
          filename: cfg.filename,
        });
        await logEvent(db, run.id, 'message_sent', node.node_key, {
          node_type: 'send_media',
          media_type: cfg.media_type,
          whatsapp_message_id,
        });
      } catch (err) {
        await logEvent(db, run.id, 'error', node.node_key, {
          reason: 'send_media_failed',
          detail: err instanceof Error ? err.message : String(err),
        });
        await endRun(db, run.id, 'failed', 'send_media_failed');
        return { outcome: 'completed' };
      }
      currentKey = cfg.next_node_key;
      continue;
    }
    if (node.node_type === 'send_property_listings') {
      const cfg =
        node.config as unknown as import('./types').SendPropertyListingsNodeConfig;
      let shownCount = 0;
      try {
        const {
          text: listingsText,
          shown,
          nextBudget,
        } = await fetchAndFormatPropertyListings(db, run, cfg);
        const { whatsapp_message_id } = await engineSendText({
          accountId: run.account_id,
          userId: run.user_id,
          conversationId: run.conversation_id!,
          contactId: run.contact_id!,
          text: listingsText,
        });
        // Remember what was numbered, so the next reply of "2" resolves
        // to a property instead of being reprompted as unrecognised.
        shownCount = shown.length;
        // The ledger is what stops the next run re-offering these.
        if (run.contact_id && shown.length > 0) {
          await logListingsSent(
            db,
            run.account_id,
            run.user_id,
            run.contact_id,
            shown.map((l) => l.id)
          );
        }
        const withListings = {
          ...run.vars,
          [SHOWN_LISTINGS_VAR]: shown,
          [NEXT_BUDGET_LISTINGS_VAR]: nextBudget,
        };
        await db
          .from('flow_runs')
          .update({ vars: withListings })
          .eq('id', run.id);
        run.vars = withListings;
        await logEvent(db, run.id, 'message_sent', node.node_key, {
          node_type: 'send_property_listings',
          whatsapp_message_id,
        });
      } catch (err) {
        await logEvent(db, run.id, 'error', node.node_key, {
          reason: 'send_property_listings_failed',
          detail: err instanceof Error ? err.message : String(err),
        });
        await endRun(db, run.id, 'failed', 'send_property_listings_failed');
        return { outcome: 'completed' };
      }
      // Nothing was shown, so the usual follow-up ("Interested in any of
      // these? Reply with its number") would be asking about an empty
      // list. Branch instead when the node names somewhere to go.
      currentKey =
        shownCount === 0 && cfg.empty_next_node_key
          ? cfg.empty_next_node_key
          : cfg.next_node_key;
      continue;
    }
    if (node.node_type === 'collect_input') {
      // We may already hold these answers — from an earlier funnel run,
      // a call, or the preference flow. Asking again is the moment a
      // lead decides nobody is keeping a record. Every consecutive
      // question we can answer is collected first, so the note that
      // replaces them names all of them rather than only the first.
      const contactForBrief = await loadRunContact(db, run);
      const skipped: Array<{
        node_key: string;
        var_key: string;
        known: KnownBriefValue;
      }> = [];
      let scan: FlowNodeRow | null = node;
      while (scan && scan.node_type === 'collect_input') {
        const scanCfg = scan.config as unknown as CollectInputNodeConfig;
        const known = knownBriefValue(
          contactForBrief,
          scanCfg.var_key,
          scanCfg.budget_context ?? null
        );
        if (!known) break;
        skipped.push({
          node_key: scan.node_key,
          var_key: scanCfg.var_key,
          known,
        });
        scan = nodes.get(scanCfg.next_node_key) ?? null;
      }
      if (skipped.length > 0) {
        const last = skipped[skipped.length - 1];
        const lastCfg = nodes.get(last.node_key)!
          .config as unknown as CollectInputNodeConfig;
        const alreadyConfirmed = run.vars?.[BRIEF_CONFIRMED_VAR] === true;
        const newVars: Record<string, unknown> = {
          ...run.vars,
          [BRIEF_CONFIRMED_VAR]: true,
        };
        for (const s of skipped) newVars[s.var_key] = s.known.value;
        // The context the correction path needs to read a bare "3 Cr"
        // as a sale figure or a monthly rent.
        const budgetNode = skipped.find((s) => s.var_key === 'budget');
        if (budgetNode) {
          newVars[BUDGET_CONTEXT_VAR] =
            (
              nodes.get(budgetNode.node_key)!
                .config as unknown as CollectInputNodeConfig
            ).budget_context ?? null;
        }
        await db.from('flow_runs').update({ vars: newVars }).eq('id', run.id);
        run.vars = newVars;
        if (!alreadyConfirmed) {
          try {
            await engineSendText({
              accountId: run.account_id,
              userId: run.user_id,
              conversationId: run.conversation_id!,
              contactId: run.contact_id!,
              text: buildKnownBriefNote(skipped.map((s) => s.known.label)),
            });
          } catch (err) {
            await logEvent(db, run.id, 'error', node.node_key, {
              reason: 'known_brief_send_failed',
              detail: err instanceof Error ? err.message : String(err),
            });
          }
        }
        await logEvent(db, run.id, 'node_entered', node.node_key, {
          reason: 'collect_input_skipped_known',
          var_keys: skipped.map((s) => s.var_key),
        });
        currentKey = lastCfg.next_node_key;
        continue;
      }
      // Send the prompt and suspend. Customer's next TEXT reply will
      // wake us up via handleReplyForActiveRun's collect_input branch.
      const cfg = node.config as unknown as CollectInputNodeConfig;
      try {
        const { whatsapp_message_id } = await engineSendText({
          accountId: run.account_id,
          userId: run.user_id,
          conversationId: run.conversation_id!,
          contactId: run.contact_id!,
          text: interpolateVars(cfg.prompt_text, run.vars),
        });
        await logEvent(db, run.id, 'message_sent', node.node_key, {
          node_type: 'collect_input',
          whatsapp_message_id,
        });
        const { data: msg } = await db
          .from('messages')
          .select('id')
          .eq('message_id', whatsapp_message_id)
          .maybeSingle();
        await db
          .from('flow_runs')
          .update({
            last_prompt_message_id: (msg as { id: string } | null)?.id ?? null,
          })
          .eq('id', run.id);
      } catch (err) {
        await logEvent(db, run.id, 'error', node.node_key, {
          reason: 'collect_input_prompt_failed',
          detail: err instanceof Error ? err.message : String(err),
        });
        await endRun(db, run.id, 'failed', 'collect_input_prompt_failed');
        return { outcome: 'completed' };
      }
      const advanced = await advanceCurrentNodeKey(
        db,
        run.id,
        run.current_node_key,
        node.node_key
      );
      if (!advanced) {
        await logEvent(db, run.id, 'error', node.node_key, {
          reason: 'lost_race_during_advance',
        });
      }
      return { outcome: 'advanced' };
    }
    if (node.node_type === 'condition') {
      const cfg = node.config as unknown as ConditionNodeConfig;
      let branch: 'true' | 'false';
      try {
        branch = (await evaluateConditionNode(db, run, cfg)) ? 'true' : 'false';
      } catch (err) {
        await logEvent(db, run.id, 'error', node.node_key, {
          reason: 'condition_evaluation_failed',
          detail: err instanceof Error ? err.message : String(err),
        });
        await endRun(db, run.id, 'failed', 'condition_evaluation_failed');
        return { outcome: 'completed' };
      }
      currentKey = branch === 'true' ? cfg.true_next : cfg.false_next;
      await logEvent(db, run.id, 'node_entered', node.node_key, {
        condition_result: branch,
        advancing_to: currentKey,
      });
      continue;
    }
    if (node.node_type === 'set_tag') {
      const cfg = node.config as unknown as SetTagNodeConfig;
      try {
        if (cfg.mode === 'add') {
          await db
            .from('contact_tags')
            .upsert(
              { contact_id: run.contact_id!, tag_id: cfg.tag_id },
              { onConflict: 'contact_id,tag_id' }
            );
        } else {
          await db
            .from('contact_tags')
            .delete()
            .eq('contact_id', run.contact_id!)
            .eq('tag_id', cfg.tag_id);
        }
      } catch (err) {
        // Non-fatal — log + advance. A tag-write failure shouldn't
        // strand the customer mid-flow.
        await logEvent(db, run.id, 'error', node.node_key, {
          reason: 'set_tag_failed',
          detail: err instanceof Error ? err.message : String(err),
        });
      }
      currentKey = cfg.next_node_key;
      continue;
    }
    if (node.node_type === 'send_buttons') {
      await sendButtonsAndSuspend(db, run, node);
      // Persist the new current_node_key via optimistic UPDATE.
      const advanced = await advanceCurrentNodeKey(
        db,
        run.id,
        run.current_node_key,
        node.node_key
      );
      if (!advanced) {
        await logEvent(db, run.id, 'error', node.node_key, {
          reason: 'lost_race_during_advance',
        });
      }
      return { outcome: 'advanced' };
    }
    if (node.node_type === 'send_list') {
      await sendListAndSuspend(db, run, node);
      const advanced = await advanceCurrentNodeKey(
        db,
        run.id,
        run.current_node_key,
        node.node_key
      );
      if (!advanced) {
        await logEvent(db, run.id, 'error', node.node_key, {
          reason: 'lost_race_during_advance',
        });
      }
      return { outcome: 'advanced' };
    }
    if (node.node_type === 'handoff') {
      await executeHandoff(db, run, node);
      return { outcome: 'handed_off' };
    }
    if (node.node_type === 'start_property_intake') {
      await executeStartPropertyIntake(db, run, node);
      return { outcome: 'handed_off' };
    }
    if (node.node_type === 'end') {
      await logEvent(db, run.id, 'completed', node.node_key);
      await endRun(db, run.id, 'completed', 'end_node');
      return { outcome: 'completed' };
    }
    // Unknown node type — shouldn't happen given the CHECK constraint.
    await logEvent(db, run.id, 'error', node.node_key, {
      reason: `unknown_node_type:${node.node_type}`,
    });
    await endRun(db, run.id, 'failed', 'unknown_node_type');
    return { outcome: 'completed' };
  }
  // Safety break — log + fail.
  await logEvent(db, run.id, 'error', currentKey, {
    reason: 'advance_loop_safety_break',
  });
  await endRun(db, run.id, 'failed', 'advance_loop_overflow');
  return { outcome: 'completed' };
}

/**
 * Optimistic UPDATE — only advance current_node_key when it matches
 * the value we read at the top of dispatch. If another webhook beat
 * us, the row's pointer has already moved and our UPDATE returns
 * zero rows; we treat that as a no-op and let the other run continue.
 */
async function advanceCurrentNodeKey(
  db: AdminClient,
  runId: string,
  expectedOldKey: string | null,
  newKey: string
): Promise<boolean> {
  // PostgREST: when expectedOldKey is null we can't `.eq` (would match
  // any row); use `.is('current_node_key', null)` instead.
  let q = db
    .from('flow_runs')
    .update({
      current_node_key: newKey,
      last_advanced_at: new Date().toISOString(),
    })
    .eq('id', runId)
    .eq('status', 'active');
  if (expectedOldKey === null) {
    q = q.is('current_node_key', null);
  } else {
    q = q.eq('current_node_key', expectedOldKey);
  }
  const { data, error } = await q.select('id');
  if (error) {
    console.error('[flows] advanceCurrentNodeKey error:', error.message);
    return false;
  }
  return Array.isArray(data) && data.length > 0;
}

// ============================================================
// Public entry point — the webhook calls this on every inbound.
// ============================================================

export async function dispatchInboundToFlows(
  input: DispatchInboundInput & { isFirstInboundMessage: boolean }
): Promise<DispatchInboundResult> {
  const db = supabaseAdmin();
  const logPrefix = `[flows][dispatch][account=${input.accountId}][contact=${input.contactId}]`;
  try {
    const activeRun = await loadActiveRunForContact(
      db,
      input.accountId,
      input.contactId
    );

    // Idempotency — only matters if there's already a run for this
    // contact. For new runs, the partial unique index catches duplicate
    // starts at INSERT time.
    if (activeRun) {
      console.log(
        `${logPrefix} Active run found: flow_id=${activeRun.flow_id}, current_node=${activeRun.current_node_key}`
      );
      const dupe = await isDuplicateInbound(
        db,
        input.accountId,
        input.contactId,
        input.message.meta_message_id
      );
      if (dupe) {
        console.log(
          `${logPrefix} Duplicate inbound ignored (meta_message_id=${input.message.meta_message_id})`
        );
        return {
          consumed: true,
          flow_run_id: activeRun.id,
          outcome: 'duplicate_inbound_ignored',
        };
      }
      // One SELECT for the whole flow's nodes — advance loop is now
      // in-memory. See loadAllNodes.
      const nodes = await loadAllNodes(db, activeRun.flow_id);
      return handleReplyForActiveRun(db, activeRun, input.message, nodes);
    }

    // No active run → look for a flow whose entry trigger matches,
    // unless the caller suppressed entry (owner contacts must never be
    // greeted by a buyer-intake flow).
    if (input.allowEntry === false) {
      console.log(
        `${logPrefix} Entry suppressed by caller (allowEntry=false).`
      );
      return { consumed: false, outcome: 'entry_suppressed' };
    }
    console.log(
      `${logPrefix} No active run. Searching for matching flow... message_kind=${input.message.kind}`
    );
    const flow = await findEntryFlow(
      db,
      input.accountId,
      input.contactId,
      input.message,
      input.isFirstInboundMessage,
      input.repliesRatherThanOpens === true
    );
    if (!flow || !flow.entry_node_id) {
      console.log(`${logPrefix} No matching flow found.`);
      return { consumed: false, outcome: 'no_match' };
    }
    console.log(
      `${logPrefix} Flow matched: id=${flow.id}, name=${flow.name}, trigger_type=${flow.trigger_type}`
    );
    const nodes = await loadAllNodes(db, flow.id);
    return startNewRun(db, flow, input, nodes);
  } catch (err) {
    console.error(
      `${logPrefix} threw:`,
      err instanceof Error ? err.message : err
    );
    return { consumed: false, outcome: 'no_match' };
  }
}

async function handleReplyForActiveRun(
  db: AdminClient,
  run: FlowRunRow,
  message: ParsedInbound,
  nodes: Map<string, FlowNodeRow>
): Promise<DispatchInboundResult> {
  // Note: we intentionally do NOT persist the raw customer text. A
  // `collect_input` prompt that asks "what's your card number?" would
  // otherwise leave the PAN sitting in flow_run_events.payload forever,
  // visible to anyone with access to the runs viewer or the events
  // table. Length is enough for "did they actually reply?" debugging;
  // for the captured value itself, the `node_entered` event already
  // records `captured_key` + `captured_length` after the var is stored.
  await logEvent(db, run.id, 'reply_received', run.current_node_key, {
    meta_message_id: message.meta_message_id,
    reply_kind: message.kind,
    reply_id: message.kind === 'interactive_reply' ? message.reply_id : null,
    text_length: message.kind === 'text' ? message.text.length : null,
  });

  if (!run.current_node_key) {
    // Defensive — a run with status='active' but no current node is
    // malformed. Fail the run rather than spin.
    await endRun(db, run.id, 'failed', 'active_run_missing_current_node');
    return {
      consumed: true,
      flow_run_id: run.id,
      outcome: 'no_match',
    };
  }

  const currentNode = nodes.get(run.current_node_key) ?? null;
  if (!currentNode) {
    await endRun(db, run.id, 'failed', 'current_node_not_found');
    return { consumed: true, flow_run_id: run.id, outcome: 'no_match' };
  }

  // Two ways a reply can advance:
  //   1. Interactive button/list tap on a send_buttons/send_list node.
  //   2. Text reply on a collect_input node — capture into vars.
  //
  // Everything else falls through to the fallback policy below.
  let matched: string | null = null;
  const nextBudget = nextBudgetListingsFromVars(run.vars);
  const requestsNextBudget =
    currentNode.node_type === 'send_buttons' &&
    nextBudget.length > 0 &&
    ((message.kind === 'interactive_reply' &&
      message.reply_id === EXPLORE_NEXT_BUDGET_REPLY_ID) ||
      (message.kind === 'text' &&
        /^(?:yes|sure|next|show|explore)(?:\s+(?:them|more|next))?[.!]?$/i.test(
          message.text.trim()
        )));
  if (requestsNextBudget) {
    try {
      await sendNextBudgetListings(db, run, nextBudget);
    } catch (err) {
      await logEvent(db, run.id, 'error', currentNode.node_key, {
        reason: 'next_budget_listings_send_failed',
        detail: err instanceof Error ? err.message : String(err),
      });
    }
    return { consumed: true, flow_run_id: run.id, outcome: 'advanced' };
  }

  // A bare "ok" / "thanks" closes an exchange; it is not an answer and
  // not a mistake. Consume it silently rather than capturing it as the
  // customer's budget or apologising for not understanding it. Check the
  // next-budget invitation first because "yes" and "sure" are valid answers.
  if (message.kind === 'text' && isAcknowledgementOnly(message.text)) {
    await logEvent(db, run.id, 'node_entered', currentNode.node_key, {
      reason: 'acknowledgement_ignored',
    });
    return { consumed: true, flow_run_id: run.id, outcome: 'no_match' };
  }
  if (
    message.kind === 'interactive_reply' &&
    (currentNode.node_type === 'send_buttons' ||
      currentNode.node_type === 'send_list')
  ) {
    matched = matchReplyId(currentNode, message.reply_id);
  } else if (
    message.kind === 'text' &&
    currentNode.node_type === 'send_buttons' &&
    matchListingSelection(
      message.text,
      (run.vars?.[SHOWN_LISTINGS_VAR] as ShownListing[] | undefined) ?? []
    )
  ) {
    // The listings we just sent were numbered and the customer answered
    // with one of those numbers. That is a stated interest in a specific
    // property — record it against the listing and hand to an agent,
    // rather than reprompting them to tap a button instead.
    const pick = matchListingSelection(
      message.text,
      (run.vars?.[SHOWN_LISTINGS_VAR] as ShownListing[] | undefined) ?? []
    )!;
    matched = await recordListingInterest(db, run, currentNode, pick);
  } else if (
    message.kind === 'text' &&
    currentNode.node_type === 'collect_input'
  ) {
    const cfg = currentNode.config as unknown as CollectInputNodeConfig;
    const captured = message.text.trim();
    if (captured.length > 0 && cfg.var_key) {
      // Persist captured value + reset reprompt count atomically.
      const newVars = { ...run.vars, [cfg.var_key]: captured };
      const { error: capErr } = await db
        .from('flow_runs')
        .update({
          vars: newVars,
          reprompt_count: 0,
        })
        .eq('id', run.id);
      if (!capErr) {
        // Mirror the UPDATE in-memory so downstream interpolation in
        // the advance loop sees the captured var without us having to
        // re-SELECT the whole row.
        run.vars = newVars;
        run.reprompt_count = 0;
        await logEvent(db, run.id, 'node_entered', currentNode.node_key, {
          captured_key: cfg.var_key,
          captured_length: captured.length,
        });
        matched = cfg.next_node_key;
      }
    }
  }

  // Stale-button branch switch: the tap didn't match the current
  // node, but some earlier node in this flow owns the reply_id — the
  // customer scrolled up and picked a different branch. Honour it.
  if (!matched && message.kind === 'interactive_reply') {
    const hit = findReplyIdAcrossNodes(
      nodes.values(),
      message.reply_id,
      currentNode.node_key
    );
    if (hit) {
      matched = hit.next_node_key;
      await logEvent(db, run.id, 'node_entered', hit.node_key, {
        reason: 'stale_button_branch_switch',
        reply_id: message.reply_id,
        from_node: currentNode.node_key,
      });
    }
  }

  // We told this lead their budget was on file and invited a
  // correction; honour it where they gave one. Only inside a run that
  // made that promise, and only for a message that parses as a budget
  // — everything else stays with the fallback policy below.
  if (
    !matched &&
    message.kind === 'text' &&
    run.contact_id &&
    currentNode.node_type !== 'collect_input'
  ) {
    const context = run.vars?.[BUDGET_CONTEXT_VAR] === 'rent' ? 'rent' : 'sale';
    // A bare number is a listing pick far more often than a budget —
    // "2" must not silently become ₹2 Cr. Require a unit or a currency
    // marker, which every real budget correction carries.
    const looksLikeBudget =
      /(?:₹|rs\.?|\b(?:cr|crore|crores|lakh|lakhs|lac|lacs|l|k)\b)/i.test(
        message.text
      );
    const parsed = looksLikeBudget
      ? parseBudgetText(message.text, context)
      : { min: null, max: null };
    if (parsed.max && parsed.max > 0) {
      const text =
        formatBudgetINR(parsed.min, parsed.max) ?? message.text.trim();
      const newVars = { ...run.vars, budget: text };
      await db.from('flow_runs').update({ vars: newVars }).eq('id', run.id);
      run.vars = newVars;
      await db
        .from('contacts')
        .update({
          pref_budget_min: parsed.min,
          pref_budget_max: parsed.max,
        })
        .eq('id', run.contact_id)
        .eq('account_id', run.account_id);
      await logEvent(db, run.id, 'node_entered', run.current_node_key, {
        reason: 'budget_correction_applied',
      });
      try {
        await engineSendText({
          accountId: run.account_id,
          userId: run.user_id,
          conversationId: run.conversation_id!,
          contactId: run.contact_id,
          text: BUDGET_CORRECTION_CONFIRM(text),
        });
      } catch (err) {
        await logEvent(db, run.id, 'error', run.current_node_key, {
          reason: 'budget_correction_confirm_failed',
          detail: err instanceof Error ? err.message : String(err),
        });
      }
      return { consumed: true, flow_run_id: run.id, outcome: 'no_match' };
    }
  }

  if (!matched && message.kind === 'text' && looksLikeQuestion(message.text)) {
    return { consumed: false, flow_run_id: run.id, outcome: 'no_match' };
  }

  // A free-text reply the flow can't parse still carries intent —
  // stash it on the contact's requirements so the agent who picks up
  // the eventual handoff sees it. (Raw text deliberately does NOT go
  // into flow_run_events — see the privacy note at the top of this
  // function; contact.requirements is agent-facing by design.)
  if (!matched && message.kind === 'text' && run.contact_id) {
    await captureUnmatchedTextOnContact(
      db,
      run.account_id,
      run.contact_id,
      message.text
    );
  }

  if (matched) {
    // Reset reprompt count on a successful match. Skip the write when
    // already 0 — the collect_input capture branch above already
    // zeroed it, and interactive-reply matches against a fresh run
    // (post-prior-reset) are also already 0. The previous re-read of
    // the whole row was needed only because we weren't mirroring the
    // capture UPDATE into the in-memory `run`; now that we do, the
    // local copy is the source of truth.
    if (run.reprompt_count !== 0) {
      const { error } = await db
        .from('flow_runs')
        .update({ reprompt_count: 0 })
        .eq('id', run.id);
      if (!error) run.reprompt_count = 0;
    }
    const outcome = await advanceFromNodeKey(db, run, matched, nodes);
    return {
      consumed: true,
      flow_run_id: run.id,
      outcome: outcome.outcome,
    };
  }

  // No match → fallback. Apply the policy.
  const policy = resolveFallbackPolicy(
    (await loadFlow(db, run.flow_id))?.fallback_policy
  );
  const newReprompts = run.reprompt_count + 1;
  await db
    .from('flow_runs')
    .update({ reprompt_count: newReprompts })
    .eq('id', run.id);

  const action = decideFallback({ policy, reprompt_count: newReprompts });
  await logEvent(db, run.id, 'fallback_fired', run.current_node_key, {
    action: action.type,
    reprompt_count: newReprompts,
  });
  if (action.type === 'ignore') {
    // Don't consume — let automations have a shot at it.
    return { consumed: false, flow_run_id: run.id, outcome: 'no_match' };
  }
  if (action.type === 'reprompt') {
    // Re-send the same options with apologetic copy (same node, no
    // current_node_key change) — repeating the branch intro verbatim
    // reads like the bot ignored what the customer just said.
    if (currentNode.node_type === 'send_buttons') {
      await sendButtonsAndSuspend(db, run, currentNode, REPROMPT_BODY_TEXT);
    } else if (currentNode.node_type === 'send_list') {
      await sendListAndSuspend(db, run, currentNode, REPROMPT_BODY_TEXT);
    } else if (currentNode.node_type === 'collect_input') {
      // Customer typed something we couldn't accept (empty after trim,
      // or var_key missing — rare). Re-send the prompt so they try again.
      const cfg = currentNode.config as unknown as CollectInputNodeConfig;
      try {
        await engineSendText({
          accountId: run.account_id,
          userId: run.user_id,
          conversationId: run.conversation_id!,
          contactId: run.contact_id!,
          text: interpolateVars(cfg.prompt_text, run.vars),
        });
      } catch (err) {
        await logEvent(db, run.id, 'error', currentNode.node_key, {
          reason: 'reprompt_send_failed',
          detail: err instanceof Error ? err.message : String(err),
        });
      }
    }
    return { consumed: true, flow_run_id: run.id, outcome: 'fallback_fired' };
  }
  if (action.type === 'handoff') {
    if (run.conversation_id) {
      await db
        .from('conversations')
        .update({ status: 'pending', updated_at: new Date().toISOString() })
        .eq('id', run.conversation_id);
    }
    await logEvent(db, run.id, 'handoff', run.current_node_key, {
      reason: 'fallback_exhausted',
    });
    await endRun(db, run.id, 'handed_off', 'fallback_exhausted');
    return { consumed: true, flow_run_id: run.id, outcome: 'handed_off' };
  }
  // action.type === 'end'
  await endRun(db, run.id, 'completed', 'fallback_exhausted_end');
  return { consumed: true, flow_run_id: run.id, outcome: 'completed' };
}

/**
 * Persist an unmatched free-text reply onto the contact's
 * `requirements` note (merge rules in `appendUnmatchedText`).
 * Best-effort: a write failure must never break dispatch — the text
 * still lives in the conversation transcript.
 */
async function captureUnmatchedTextOnContact(
  db: AdminClient,
  accountId: string,
  contactId: string,
  rawText: string
): Promise<void> {
  try {
    const { data: contact } = await db
      .from('contacts')
      .select('requirements')
      .eq('id', contactId)
      .maybeSingle();
    const merged = appendUnmatchedText(
      (contact as { requirements?: string | null } | null)?.requirements,
      rawText
    );
    if (merged === null) return;
    await db
      .from('contacts')
      .update({ requirements: merged, updated_at: new Date().toISOString() })
      .eq('id', contactId);

    // Storing the text is not the same as understanding it. Matching,
    // Radar and the buyer digest all read pref_*, never requirements —
    // so without this the lead who typed a budget and six localities
    // stays unmatchable, and the listing that suits them arrives to
    // silence. Fire-and-forget: the message is already handled.
    void syncContactPreferences(db, accountId, contactId)
      .then((r) => {
        if (r.status === 'updated') {
          void generateMatchEventForContact(db, accountId, contactId).catch(
            () => {}
          );
        }
      })
      .catch(() => {});
  } catch (err) {
    console.error(
      '[flows] captureUnmatchedTextOnContact failed:',
      err instanceof Error ? err.message : err
    );
  }
}

async function startNewRun(
  db: AdminClient,
  flow: FlowRow,
  input: DispatchInboundInput,
  nodes: Map<string, FlowNodeRow>
): Promise<DispatchInboundResult> {
  // INSERT — partial unique index `idx_one_active_run_per_contact`
  // catches concurrent inserts with 23505. We catch and return as
  // consumed:true (the parallel webhook handles it).
  const { data: inserted, error: insErr } = await db
    .from('flow_runs')
    .insert({
      flow_id: flow.id,
      // Tenancy: NOT NULL post-017. The partial unique index
      // `idx_one_active_run_per_contact` is over (account_id,
      // contact_id) WHERE status='active', so two accounts sharing
      // a contact phone number each run their own flows independently.
      account_id: flow.account_id,
      // Audit: preserves the flow's author on the run row for log
      // attribution.
      user_id: flow.user_id,
      contact_id: input.contactId,
      conversation_id: input.conversationId,
      status: 'active',
      current_node_key: flow.entry_node_id,
    })
    .select('*')
    .maybeSingle();
  if (insErr) {
    // 23505 = unique_violation → another webhook is starting the run.
    const msg = insErr.message ?? '';
    if (msg.includes('23505') || msg.includes('duplicate key')) {
      return { consumed: true, outcome: 'duplicate_inbound_ignored' };
    }
    console.error('[flows] startNewRun insert error:', insErr.message);
    return { consumed: false, outcome: 'no_match' };
  }
  const run = inserted as FlowRunRow;
  await logEvent(db, run.id, 'started', flow.entry_node_id, {
    flow_id: flow.id,
    trigger_type: flow.trigger_type,
    meta_message_id: input.message.meta_message_id,
  });
  // Bump the flow's execution counter — used by the builder UI to
  // surface "X runs since activation" on the flow card.
  //
  // Atomic RPC (migration 012) rather than read-modify-write: two
  // concurrent webhooks starting runs for different contacts on the
  // same flow would otherwise both read N and both write N+1, losing
  // a count. Mirrors the automations engine's use of
  // `increment_automation_execution_count` (migration 007).
  const { error: incErr } = await db.rpc('increment_flow_execution_count', {
    p_flow_id: flow.id,
  });
  if (incErr) {
    // Non-fatal — the run itself succeeded; only the counter is off.
    console.error('[flows] execution_count rpc error:', incErr.message);
  }

  // Run the advance loop starting from the entry node.
  const outcome = await advanceFromNodeKey(db, run, flow.entry_node_id!, nodes);
  return {
    consumed: true,
    flow_run_id: run.id,
    outcome: outcome.outcome === 'advanced' ? 'started' : outcome.outcome,
  };
}
