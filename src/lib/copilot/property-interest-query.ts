import type { SupabaseClient } from '@supabase/supabase-js';
import { sanitizeEntitySearchQuery } from './entities';
import {
  PROPERTY_INTEREST_AUDIENCE_LIMIT,
  PROPERTY_INTEREST_FULL_LIMIT,
  PROPERTY_INTEREST_LIMIT,
  type InterestContact,
  type InterestProperty,
  type PropertyInterestAudience,
  type PropertyInterestMatch,
  type PropertyInterestQuery,
  type PropertyInterestResult,
} from './property-interest';

interface SearchContext {
  supabase: SupabaseClient;
  accountId: string;
}

interface InterestRow {
  property_id: string;
  property_title: string | null;
  property_code: string | null;
  contact_id: string;
  name: string | null;
  second_name: string | null;
  company: string | null;
  classification: string | null;
  enquired: boolean | null;
  views_count: number | string | null;
  shortlisted: boolean | null;
  visited: boolean | null;
  liked: boolean | null;
  interested: boolean | null;
  journey_stage: string | null;
  journey_status: string | null;
  shared_only: boolean | null;
  last_at: string | null;
  conversation_id: string | null;
  total: number | string | null;
}

interface PropertyRow {
  id: string;
  title: string | null;
  property_code: string | null;
  owner: { name: string | null; second_name: string | null } | null;
}

interface ContactRow {
  id: string;
  name: string | null;
  second_name: string | null;
  company: string | null;
  classification: string | null;
}

const SUBJECT_LIMIT = 5;
const PROBE_LIMIT = 12;

function toNumber(value: number | string | null): number {
  if (value == null) return 0;
  const parsed = typeof value === 'string' ? Number(value) : value;
  return Number.isFinite(parsed) ? parsed : 0;
}

function contactLabel(row: {
  name: string | null;
  second_name: string | null;
  company: string | null;
}): string {
  return (
    [row.name, row.second_name].filter(Boolean).join(' ').trim() ||
    row.company?.trim() ||
    'Unnamed contact'
  );
}

function likeProbe(value: string): string | null {
  const clean = sanitizeEntitySearchQuery(value)
    .replace(/[%_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  return clean ? clean : null;
}

function probeTokens(value: string): string[] {
  const clean = likeProbe(value);
  if (!clean) return [];
  const tokens = clean
    .split(' ')
    .filter(
      (token) =>
        token.length >= 2 &&
        !/^(?:the|and|for|with|near|from|in|at|on|of)$/.test(token)
    );
  return (tokens.length ? tokens : [clean]).slice(0, 6);
}

function mapProperty(row: PropertyRow): InterestProperty {
  const owner = Array.isArray(row.owner) ? row.owner[0] : row.owner;
  return {
    id: row.id,
    title: row.title,
    code: row.property_code,
    ownerName: owner
      ? [owner.name, owner.second_name].filter(Boolean).join(' ').trim() || null
      : null,
  };
}

const PROPERTY_SELECT =
  'id, title, property_code, owner:contacts!properties_owner_contact_id_fkey(name, second_name)';

async function contactsNamed(
  ctx: SearchContext,
  name: string
): Promise<ContactRow[]> {
  const probe = likeProbe(name);
  if (!probe) return [];
  let request = ctx.supabase
    .from('contacts')
    .select('id, name, second_name, company, classification')
    .eq('account_id', ctx.accountId)
    .is('merged_into_id', null)
    .or('chain_only.is.null,chain_only.eq.false')
    .order('updated_at', { ascending: false })
    .limit(SUBJECT_LIMIT);
  for (const token of probeTokens(probe)) {
    request = request.ilike('copilot_search_text', `%${token}%`);
  }
  const { data, error } = await request;
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as ContactRow[];
  const exact = rows.filter((row) =>
    new RegExp(
      `(^|\\s)${probe.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`,
      'i'
    ).test(contactLabel(row))
  );
  return exact.length ? exact : rows;
}

async function propertiesOwnedBy(
  ctx: SearchContext,
  ownerIds: string[]
): Promise<InterestProperty[]> {
  if (!ownerIds.length) return [];
  const { data, error } = await ctx.supabase
    .from('properties')
    .select(PROPERTY_SELECT)
    .eq('account_id', ctx.accountId)
    .in('owner_contact_id', ownerIds.slice(0, SUBJECT_LIMIT))
    .or('listing_source.is.null,listing_source.neq.agent')
    .order('updated_at', { ascending: false })
    .limit(SUBJECT_LIMIT);
  if (error) throw new Error(error.message);
  return ((data ?? []) as unknown as PropertyRow[]).map(mapProperty);
}

async function propertiesById(
  ctx: SearchContext,
  ids: string[],
  limit = SUBJECT_LIMIT
): Promise<InterestProperty[]> {
  if (!ids.length) return [];
  const { data, error } = await ctx.supabase
    .from('properties')
    .select(PROPERTY_SELECT)
    .eq('account_id', ctx.accountId)
    .in('id', ids.slice(0, limit));
  if (error) throw new Error(error.message);
  return ((data ?? []) as unknown as PropertyRow[]).map(mapProperty);
}

async function propertiesMatching(
  ctx: SearchContext,
  probe: string
): Promise<{ properties: InterestProperty[]; closest: boolean }> {
  const tokens = probeTokens(probe);
  if (!tokens.length) return { properties: [], closest: false };
  let request = ctx.supabase
    .from('properties')
    .select(PROPERTY_SELECT)
    .eq('account_id', ctx.accountId)
    .order('updated_at', { ascending: false })
    .limit(PROBE_LIMIT);
  for (const token of tokens) {
    request = request.ilike('copilot_search_text', `%${token}%`);
  }
  const { data, error } = await request;
  if (error) throw new Error(error.message);
  const exact = ((data ?? []) as unknown as PropertyRow[]).map(mapProperty);
  if (exact.length) return { properties: exact, closest: false };
  const closest = await closestProperties(ctx, tokens);
  return { properties: closest, closest: closest.length > 0 };
}

async function closestProperties(
  ctx: SearchContext,
  tokens: string[]
): Promise<InterestProperty[]> {
  const words = tokens.filter((token) => token.length >= 3);
  if (words.length < 2) return [];
  const groups =
    words.length === 2
      ? [words]
      : [words, ...words.map((_, skip) => words.filter((__, i) => i !== skip))];
  const found = await Promise.all(
    groups.map(async (group) => {
      let request = ctx.supabase
        .from('properties')
        .select(`${PROPERTY_SELECT}, copilot_search_text`)
        .eq('account_id', ctx.accountId)
        .order('updated_at', { ascending: false })
        .limit(PROBE_LIMIT);
      for (const word of group) {
        request = request.ilike('copilot_search_text', `%${word}%`);
      }
      const { data, error } = await request;
      if (error) throw new Error(error.message);
      return (data ?? []) as unknown as (PropertyRow & {
        copilot_search_text: string | null;
      })[];
    })
  );
  const rows = [...new Map(found.flat().map((row) => [row.id, row])).values()];
  const scored = rows.map((row) => {
    const text = (row.copilot_search_text ?? '').toLowerCase();
    return { row, score: words.filter((word) => text.includes(word)).length };
  });
  const best = Math.max(0, ...scored.map((entry) => entry.score));
  if (best < words.length - 1 || best < 2) return [];
  return scored
    .filter((entry) => entry.score === best)
    .slice(0, PROBE_LIMIT)
    .map((entry) => mapProperty(entry.row));
}

async function resolveProperties(
  ctx: SearchContext,
  query: PropertyInterestQuery
): Promise<{ properties: InterestProperty[]; closest: boolean }> {
  const found = (properties: InterestProperty[]) => ({
    properties,
    closest: false,
  });
  if (query.propertyIds.length) {
    return found(await propertiesById(ctx, query.propertyIds));
  }
  if (query.ownerContactIds.length) {
    return found(await propertiesOwnedBy(ctx, query.ownerContactIds));
  }
  if (query.ownerName) {
    const owners = await contactsNamed(ctx, query.ownerName);
    const owned = await propertiesOwnedBy(
      ctx,
      owners.map((owner) => owner.id)
    );
    if (owned.length) return found(owned);
    return propertiesMatching(ctx, query.ownerName);
  }
  if (query.propertyProbe) return propertiesMatching(ctx, query.propertyProbe);
  return found([]);
}

async function resolveContacts(
  ctx: SearchContext,
  query: PropertyInterestQuery
): Promise<InterestContact[]> {
  let rows: ContactRow[] = [];
  if (query.contactIds.length) {
    const { data, error } = await ctx.supabase
      .from('contacts')
      .select('id, name, second_name, company, classification')
      .eq('account_id', ctx.accountId)
      .in('id', query.contactIds.slice(0, SUBJECT_LIMIT));
    if (error) throw new Error(error.message);
    rows = (data ?? []) as ContactRow[];
  } else if (query.contactName) {
    rows = await contactsNamed(ctx, query.contactName);
  }
  return rows.map((row) => ({
    id: row.id,
    label: contactLabel(row),
    classification: row.classification,
  }));
}

async function visibleConversationIds(
  ctx: SearchContext,
  ids: Array<string | null>,
  limit: number
): Promise<Set<string>> {
  const wanted = [...new Set(ids.filter((id): id is string => !!id))];
  if (!wanted.length) return new Set();
  const { data, error } = await ctx.supabase
    .from('conversations')
    .select('id')
    .eq('account_id', ctx.accountId)
    .in('id', wanted.slice(0, limit));
  if (error) throw new Error(error.message);
  return new Set((data ?? []).map((row) => row.id as string));
}

async function interestRows(
  ctx: SearchContext,
  query: PropertyInterestQuery,
  scope: { propertyIds: string[]; contactIds: string[]; limit: number }
): Promise<InterestRow[]> {
  const { data, error } = await ctx.supabase.rpc(
    'copilot_property_interest_v5',
    {
      p_account_id: ctx.accountId,
      p_property_ids: scope.propertyIds,
      p_contact_ids: scope.contactIds,
      p_since: query.since,
      p_signal: query.signal,
      p_limit: scope.limit,
      p_roles: query.roles ?? [],
    }
  );
  if (error) throw new Error(error.message);
  return (data ?? []) as InterestRow[];
}

function toMatch(
  row: InterestRow,
  conversationId: string | null
): PropertyInterestMatch {
  return {
    propertyId: row.property_id,
    propertyTitle: row.property_title,
    propertyCode: row.property_code,
    contactId: row.contact_id,
    label: contactLabel(row),
    classification: row.classification,
    enquired: Boolean(row.enquired),
    viewsCount: toNumber(row.views_count),
    shortlisted: Boolean(row.shortlisted),
    visited: Boolean(row.visited),
    liked: Boolean(row.liked),
    interested: Boolean(row.interested),
    journeyStage: row.journey_stage,
    journeyStatus: row.journey_status,
    ...(row.shared_only ? { sharedOnly: true } : {}),
    lastAt: row.last_at,
    conversationId,
  };
}

export async function findCopilotPropertyInterest(
  ctx: SearchContext,
  query: PropertyInterestQuery
): Promise<PropertyInterestResult> {
  const { properties, closest } =
    query.direction === 'contacts'
      ? await resolveProperties(ctx, query)
      : { properties: [], closest: false };
  const contacts =
    query.direction === 'properties' ? await resolveContacts(ctx, query) : [];
  const flag = closest ? { closest } : {};
  const empty = { properties, contacts, matches: [], total: 0, ...flag };
  if (query.direction === 'contacts' && !properties.length && !query.across) {
    return empty;
  }
  if (query.direction === 'properties' && !contacts.length) return empty;

  const limit = query.full
    ? PROPERTY_INTEREST_FULL_LIMIT
    : PROPERTY_INTEREST_LIMIT;
  const rows = await interestRows(ctx, query, {
    propertyIds: properties.map((property) => property.id),
    contactIds: contacts.map((contact) => contact.id),
    limit,
  });
  const visibleThreads = await visibleConversationIds(
    ctx,
    rows.map((row) => row.conversation_id),
    limit
  );
  const matches = rows.map((row) =>
    toMatch(
      row,
      row.conversation_id && visibleThreads.has(row.conversation_id)
        ? row.conversation_id
        : null
    )
  );
  return {
    properties,
    contacts,
    matches,
    total: toNumber(rows[0]?.total ?? 0),
    ...flag,
  };
}

export async function findCopilotInterestAudience(
  ctx: SearchContext,
  query: PropertyInterestQuery
): Promise<PropertyInterestAudience> {
  const { properties, closest } = query.propertyIds.length
    ? {
        properties: await propertiesById(ctx, query.propertyIds, PROBE_LIMIT),
        closest: false,
      }
    : await resolveProperties(ctx, query);
  const flag = closest ? { closest } : {};
  if (!properties.length && !query.across) {
    return { properties, matches: [], total: 0, ...flag };
  }
  const rows = await interestRows(
    ctx,
    { ...query, roles: [] },
    {
      propertyIds: properties.map((property) => property.id),
      contactIds: [],
      limit: PROPERTY_INTEREST_AUDIENCE_LIMIT,
    }
  );
  return {
    properties,
    matches: rows.map((row) => toMatch(row, null)),
    total: toNumber(rows[0]?.total ?? 0),
    ...flag,
  };
}
