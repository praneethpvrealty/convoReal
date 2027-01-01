import type { SupabaseClient } from '@supabase/supabase-js';
import {
  BENGALURU_ZONES,
  bengaluruZonePhrases,
  bengaluruZonesWithin,
  splitBengaluruZones,
} from '../../bengaluru-zones';
import { localityStems, textNamesLocalityStems } from '../../locality-match';
import { splitUnitNumber, unitNumberFilter } from '../../inventory/unit-number';
import {
  liveEntity,
  type LiveEntity,
  type LiveFilter,
  type LiveRow,
} from './catalog';

export const LIVE_RECORD_LIMIT = 25;
const TEXT_MATCH_LIMIT = 100;
/** Rows the area search may return for the matching engine to confirm. */
const AREA_CANDIDATE_LIMIT = 300;
export const LIVE_ID_LIMIT = 100;
const MAX_TERMS = 6;
const NUMBERED_LIMIT = 300;
const WORDED_LIMIT = 500;

export interface LiveRecordQuery {
  entity: string;
  text?: string;
  filters?: Record<string, unknown>;
  sort?: string;
  ascending?: boolean;
  limit?: number;
  /** Only these records, in this order unless a sort is named. */
  ids?: string[];
}

export interface LiveRecord {
  id: string;
  title: string;
  subtitle: string;
  navigateTo: string;
  matched: string[];
}

export interface LiveRecordResult {
  entity: LiveEntity;
  records: LiveRecord[];
  total: number;
  /** Filters the model named that this kind of record does not have. */
  ignored: string[];
  /** More records matched the words than were filtered or sorted. */
  partial: boolean;
  /** No listing carries the site or unit number that was asked for. */
  missingUnit?: string;
  /** The parts of the city the words named, searched by their localities. */
  zones?: string[];
}

interface RecordContext {
  supabase: SupabaseClient;
  accountId: string;
}

const STOP_WORDS =
  /^(?:the|a|an|of|in|at|on|for|to|and|or|with|from|by|all|any|my|our|is|are)$/i;

const ZONED_ENTITIES = new Set(['contacts', 'properties']);

/** One way a row can name a part of the city: the part itself or a road,
 *  as whole words (`phrase`, never inside one of the `longer` names), or any
 *  other locality, as the matching engine's stems. */
interface ZonePlace {
  phrase: string;
  stems: string[];
  /** The locality the stems were taken from. */
  name: string;
  longer: string[];
}

export interface LiveSearchZones {
  /** The parts searched, as told to the model: "South Bengaluru without
   *  South-East Bengaluru" when a part inside one was ruled out. */
  zones: string[];
  /** What names the part: each locality it covers, and the part itself. */
  named: ZonePlace[];
  /** `named` as "phrase|stems|longer names", to narrow the read. */
  places: string[];
  rest: string;
}

function plain(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Locality text as spaced lower-case words, the way it is searched: "Rd"
 *  is "road", "Main Road" is "road", "M G Road" is "mg road" and "North-East"
 *  is "northeast". The area search in the database puts its text the same
 *  way. */
export function liveAreaText(value: string): string {
  return ` ${plain(value)} `
    .replace(/\brd\b/g, 'road')
    .replace(/ main road /g, ' road ')
    .replace(/\b([a-z]) (?=[a-z]\b)/g, '$1')
    .replace(/\b(north|south) (east|west)\b/g, '$1$2');
}

const ROADS = [
  ...new Set(
    Object.values(BENGALURU_ZONES)
      .flat()
      .map(liveAreaText)
      .filter((name) => name.endsWith(' road '))
  ),
];

/** A road is named only with the word "road": "Brigade" alone is a builder
 *  and "Kanakapura" a town. "Old Airport Road" is not Airport Road. */
function zonePlace(locality: string): ZonePlace {
  const name = liveAreaText(locality);
  if (name.endsWith(' road ')) {
    return {
      phrase: name.trim(),
      stems: [],
      name,
      longer: ROADS.filter(
        (other) => other !== name && other.endsWith(name)
      ).map((other) => other.trim()),
    };
  }
  const stems = localityStems(name);
  return stems.length
    ? { phrase: '', stems, name, longer: [] }
    : { phrase: name.trim(), stems: [], name, longer: [] };
}

/** A part of the city named in a search ("North Bangalore", "ORR"), as the
 *  localities it covers, with the rest of the words. Contacts and listings
 *  name a locality, rarely the part, so the words as said match nothing. */
export function liveSearchZones(
  entityKey: string,
  value: unknown
): LiveSearchZones | null {
  if (typeof value !== 'string' || !ZONED_ENTITIES.has(entityKey)) return null;
  const { zones, excluded, rest } = splitBengaluruZones(value);
  const barred = new Set(excluded.flatMap(bengaluruZonesWithin));
  const searched = [...new Set(zones.flatMap(bengaluruZonesWithin))].filter(
    (zone) => !barred.has(zone)
  );
  if (!searched.length) return null;
  const places = new Map<string, ZonePlace>();
  for (const place of [
    ...searched.flatMap((zone) => BENGALURU_ZONES[zone]).map(zonePlace),
    ...searched
      .flatMap(bengaluruZonePhrases)
      .map((phrase) => ({ phrase, stems: [], name: phrase, longer: [] })),
  ]) {
    places.set(
      `${place.phrase}|${place.stems.join(' ')}|${place.longer.join(';')}`,
      place
    );
  }
  return {
    zones: zones
      .filter((zone) => !barred.has(zone))
      .map((zone) => {
        const without = bengaluruZonesWithin(zone).filter((each) =>
          barred.has(each)
        );
        return without.length
          ? `${zone} without ${without.join(' and ')}`
          : zone;
      }),
    named: [...places.values()],
    places: [...places.keys()],
    rest,
  };
}

/** The words of a search that names no part of the city to look in, with a
 *  part that was only ruled out ("not in South Bangalore") taken out. */
function withoutRuledOutZones(entityKey: string, value: unknown): unknown {
  return typeof value === 'string' && ZONED_ENTITIES.has(entityKey)
    ? splitBengaluruZones(value).rest
    : value;
}

/** Whether a text names the place. A phrase has to stand as whole words,
 *  outside any longer name. Stems are the matching engine's ("Indira Nagar"
 *  is Indiranagar, "Electronics City Phase 1" is Electronic City), and each
 *  has to be a whole stem of the text: the engine also takes the bare name
 *  written from the start of a word ("Sarjapur" in "Sarjapura"), which is
 *  left out here. As in the engine, a text that carries a stem on into a
 *  longer locality's name is that locality, and a landmark is not the nagar
 *  that shares its name: neither Vijaya Bank Layout nor Vijaya College is
 *  Vijayanagar. */
function textNamesPlace(text: string, place: ZonePlace): boolean {
  if (place.phrase) {
    const spoken = place.longer.reduce(
      (left, longer) => left.split(` ${longer} `).join(' | '),
      text
    );
    return spoken.includes(` ${place.phrase} `);
  }
  return textNamesLocalityStems(text, place.name);
}

/** Whether a row the area search returned is inside the part of the city.
 *  `texts` is the row's locality text: a listing's locality fields, or every
 *  area a contact wants. One of them has to name a locality of the part, or
 *  the part itself. */
export function liveZoneRowMatches(
  zoned: Pick<LiveSearchZones, 'named'>,
  texts: string[]
): boolean {
  const spoken = texts.filter(Boolean).map(liveAreaText);
  return zoned.named.some((place) =>
    spoken.some((text) => textNamesPlace(text, place))
  );
}

export function liveSearchTerms(value: unknown): string[] {
  if (typeof value !== 'string') return [];
  const words = value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s.-]+/gu, ' ')
    .split(/\s+/)
    .map((word) => word.replace(/^[.-]+|[.-]+$/g, ''))
    .filter((word) => word.length >= 2 && !STOP_WORDS.test(word));
  return [...new Set(words)].slice(0, MAX_TERMS);
}

function likeValue(value: string): string {
  return value
    .replace(/[%_\\,()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function toDateBound(
  value: unknown,
  endOfDay: boolean,
  calendarDay = false
): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const raw = value.trim();
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(raw);
  if (calendarDay) {
    if (dateOnly) return raw;
    const parsed = new Date(raw);
    return Number.isNaN(parsed.getTime())
      ? null
      : new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(
          parsed
        );
  }
  const date = new Date(
    dateOnly ? `${raw}T${endOfDay ? '23:59:59' : '00:00:00'}+05:30` : raw
  );
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function toNumber(value: unknown): number | null {
  const parsed = typeof value === 'string' ? Number(value) : value;
  return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : null;
}

type Query = {
  eq: (column: string, value: unknown) => Query;
  is: (column: string, value: null) => Query;
  or: (filter: string) => Query;
  ilike: (column: string, pattern: string) => Query;
  gte: (column: string, value: unknown) => Query;
  lte: (column: string, value: unknown) => Query;
  in: (column: string, values: string[]) => Query;
};

function applyFilter<Q extends Query>(
  query: Q,
  filter: LiveFilter,
  value: unknown
): { query: Q; applied: boolean } {
  const range =
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as {
          min?: unknown;
          max?: unknown;
          from?: unknown;
          to?: unknown;
        })
      : null;
  if (filter.kind === 'boolean') {
    const flag =
      value === true || value === 'true'
        ? true
        : value === false || value === 'false'
          ? false
          : null;
    if (flag == null) return { query, applied: false };
    return { query: query.eq(filter.column, flag) as Q, applied: true };
  }
  if (filter.kind === 'text') {
    if (typeof value !== 'string' || !likeValue(value)) {
      return { query, applied: false };
    }
    const group = filter.groups?.[value.trim().toLowerCase()];
    if (group) {
      return { query: query.in(filter.column, [...group]) as Q, applied: true };
    }
    return {
      query: query.ilike(filter.column, `%${likeValue(value)}%`) as Q,
      applied: true,
    };
  }
  if (filter.kind === 'number') {
    const exact = toNumber(value);
    if (exact != null) {
      return { query: query.eq(filter.column, exact) as Q, applied: true };
    }
    const min = toNumber(range?.min);
    const max = toNumber(range?.max);
    let next = query;
    if (min != null) next = next.gte(filter.column, min) as Q;
    if (max != null) next = next.lte(filter.column, max) as Q;
    return { query: next, applied: min != null || max != null };
  }
  const from = toDateBound(
    range?.from ?? range?.min ?? value,
    false,
    filter.dateOnly
  );
  const to = toDateBound(
    range?.to ?? range?.max ?? value,
    true,
    filter.dateOnly
  );
  let next = query;
  if (from) next = next.gte(filter.column, from) as Q;
  if (to) next = next.lte(filter.column, to) as Q;
  return { query: next, applied: !!from || !!to };
}

function toRecord(
  entity: LiveEntity,
  row: LiveRow,
  matched: string[]
): LiveRecord {
  return {
    id: String(row.id),
    title: entity.title(row),
    subtitle: entity
      .facts(row)
      .filter((fact): fact is string => !!fact)
      .join(' · '),
    navigateTo: entity.href(row),
    matched,
  };
}

/** A worded search over a kind of record the shared text search does not
 *  cover, read in the app: the newest rows, kept when every word is in one. */
function rowWords(value: unknown): string {
  if (value == null) return '';
  if (typeof value !== 'object') return String(value);
  return Object.values(value).map(rowWords).join(' ');
}

/** The rows of a kind searched by words in the app, that hold every word in
 *  one of their values. `cut` when there were more rows than it reads or more
 *  matches than it keeps, so the answer may not be the whole one. */
async function wordedIds(
  ctx: RecordContext,
  entity: LiveEntity,
  terms: string[]
): Promise<{ ids: string[]; cut: boolean }> {
  const { data, error } = await ctx.supabase
    .from(entity.table)
    .select(entity.words!)
    .eq('account_id', ctx.accountId)
    .order('created_at', { ascending: false })
    .limit(WORDED_LIMIT);
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as unknown as LiveRow[];
  const matched = rows
    .filter((row) => {
      const said = rowWords({ ...row, id: null }).toLowerCase();
      return terms.every((term) => said.includes(term));
    })
    .map((row) => String(row.id));
  return {
    ids: matched.slice(0, TEXT_MATCH_LIMIT),
    cut: rows.length >= WORDED_LIMIT || matched.length > TEXT_MATCH_LIMIT,
  };
}

const NUMBERED_COLUMNS =
  'id, title, property_code, project, location, sublocality, city, type, listing_type, status, tags_text';

/** Listings that carry a site or unit number and every other word asked for. */
async function numberedListingIds(
  ctx: RecordContext,
  unit: string,
  rest: string
): Promise<string[]> {
  const { data, error } = await ctx.supabase
    .from('properties')
    .select(NUMBERED_COLUMNS)
    .eq('account_id', ctx.accountId)
    .or(unitNumberFilter(unit))
    .order('updated_at', { ascending: false })
    .limit(NUMBERED_LIMIT);
  if (error) throw new Error(error.message);
  const plain = (value: string) => value.toLowerCase().replace(/\./g, '');
  const words = liveSearchTerms(rest).map(plain);
  return ((data ?? []) as unknown as LiveRow[])
    .filter((row) => {
      const said = plain(
        Object.entries(row)
          .filter(([key]) => key !== 'id')
          .map(([, value]) => String(value ?? ''))
          .join(' ')
      );
      return words.every((word) => said.includes(word));
    })
    .map((row) => String(row.id))
    .slice(0, LIVE_ID_LIMIT);
}

export async function findLiveRecords(
  ctx: RecordContext,
  input: LiveRecordQuery
): Promise<LiveRecordResult | { error: string }> {
  const numbered =
    liveEntity(input.entity)?.key === 'properties' && !input.ids
      ? splitUnitNumber(input.text)
      : null;
  if (!numbered) return readRecords(ctx, input);
  const ids = await numberedListingIds(ctx, numbered.unit, numbered.rest);
  const found = ids.length
    ? await readRecords(ctx, { ...input, text: undefined, ids })
    : null;
  if (found && ('error' in found || found.records.length)) return found;
  const worded = await readRecords(ctx, input);
  return 'error' in worded ? worded : { ...worded, missingUnit: numbered.unit };
}

async function readRecords(
  ctx: RecordContext,
  input: LiveRecordQuery
): Promise<LiveRecordResult | { error: string }> {
  const entity = liveEntity(input.entity);
  if (!entity) return { error: `There is no record kind "${input.entity}".` };

  const ids = input.ids?.slice(0, LIVE_ID_LIMIT);
  if (ids && !ids.length) {
    return { entity, records: [], total: 0, ignored: [], partial: false };
  }
  const ceiling = ids ? LIVE_ID_LIMIT : LIVE_RECORD_LIMIT;
  const limit = Math.min(
    Math.max(Math.trunc(toNumber(input.limit) ?? ceiling), 1),
    ceiling
  );
  const zoned = liveSearchZones(entity.key, input.text);
  const terms = liveSearchTerms(
    zoned ? zoned.rest : withoutRuledOutZones(entity.key, input.text)
  );
  const filterEntries = Object.entries(input.filters ?? {}).filter(
    ([, value]) => value != null && value !== ''
  );

  const matchedById = new Map<string, string[]>();
  let textTotal: number | null = null;
  let areaCut = false;
  let wordsCut = false;
  const worded = entity.words
    ? terms.filter((term) => term.replace(/s$/, '') !== entity.singular)
    : [];
  if (entity.words && worded.length) {
    const found = await wordedIds(ctx, entity, worded);
    wordsCut = found.cut;
    if (!found.ids.length) {
      return { entity, records: [], total: 0, ignored: [], partial: wordsCut };
    }
    for (const id of found.ids) matchedById.set(id, []);
  } else if (!entity.words && (terms.length || zoned)) {
    const { data, error } = zoned
      ? await ctx.supabase.rpc('copilot_live_area_search', {
          p_account_id: ctx.accountId,
          p_entity: entity.key,
          p_places: zoned.places,
          p_terms: terms,
          p_limit: AREA_CANDIDATE_LIMIT,
        })
      : await ctx.supabase.rpc('copilot_live_text_search', {
          p_account_id: ctx.accountId,
          p_entity: entity.key,
          p_terms: terms,
          p_limit: TEXT_MATCH_LIMIT,
        });
    if (error) throw new Error(error.message);
    const found = (data ?? []) as Array<{
      id: string;
      matched: string[] | null;
      total: number | string | null;
    }>;
    const rows = zoned
      ? found.filter((row) => liveZoneRowMatches(zoned, row.matched ?? []))
      : found;
    for (const row of rows.slice(0, TEXT_MATCH_LIMIT)) {
      matchedById.set(row.id, zoned ? ['area'] : (row.matched ?? []));
    }
    textTotal = zoned ? rows.length : Number(rows[0]?.total ?? 0);
    areaCut = !!zoned && Number(found[0]?.total ?? 0) > found.length;
    if (!rows.length) {
      return {
        entity,
        records: [],
        total: 0,
        ignored: [],
        partial: areaCut,
        ...(zoned ? { zones: zoned.zones } : {}),
      };
    }
  }

  let query = ctx.supabase
    .from(entity.table)
    .select(entity.select, { count: 'exact' })
    .eq('account_id', ctx.accountId);
  for (const rule of entity.scope ?? []) {
    if ('is' in rule) query = query.is(rule.column, null);
    else if ('notTrue' in rule) {
      query = query.or(`${rule.column}.is.null,${rule.column}.eq.false`);
    } else query = query.eq(rule.column, rule.eq);
  }
  if (matchedById.size) query = query.in('id', [...matchedById.keys()]);
  if (ids) query = query.in('id', ids);

  const ignored: string[] = [];
  let filtered = false;
  for (const [name, value] of filterEntries) {
    const filter = entity.filters[name];
    if (!filter) {
      ignored.push(name);
      continue;
    }
    const next = applyFilter(query as unknown as Query, filter, value);
    query = next.query as unknown as typeof query;
    if (next.applied) filtered = true;
    else ignored.push(name);
  }

  const sortColumn =
    typeof input.sort === 'string' ? entity.sorts[input.sort] : undefined;
  const ascending =
    typeof input.ascending === 'boolean'
      ? input.ascending
      : sortColumn
        ? input.sort === 'soonest' ||
          input.sort === 'due' ||
          input.sort === 'name'
        : entity.defaultSort.ascending;
  const { data, error, count } = await query
    .order(sortColumn ?? entity.defaultSort.column, {
      ascending,
      nullsFirst: false,
    })
    .limit(limit);
  if (error) throw new Error(error.message);

  const rows = (data ?? []) as unknown as LiveRow[];
  const records = rows.map((row) =>
    toRecord(entity, row, matchedById.get(String(row.id)) ?? [])
  );
  if (ids && !sortColumn) {
    records.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
  }
  const capped = textTotal != null && textTotal > TEXT_MATCH_LIMIT;
  const scopedOut =
    capped && !filtered ? Math.max(matchedById.size - (count ?? 0), 0) : 0;
  const total =
    capped && !filtered && !ids
      ? Math.max((textTotal ?? 0) - scopedOut, records.length)
      : (count ?? records.length);
  const partial =
    areaCut ||
    wordsCut ||
    (capped && (filtered || !!sortColumn || !!ids || scopedOut > 0));
  return {
    entity,
    records,
    total,
    ignored,
    partial,
    ...(zoned ? { zones: zoned.zones } : {}),
  };
}

export async function findLiveChats(
  ctx: RecordContext,
  contactIds: string[]
): Promise<Map<string, string>> {
  const chats = new Map<string, string>();
  if (!contactIds.length) return chats;
  const { data, error } = await ctx.supabase
    .from('conversations')
    .select('id, contact_id')
    .eq('account_id', ctx.accountId)
    .in('contact_id', contactIds)
    .order('created_at', { ascending: true });
  if (error) throw new Error(error.message);
  for (const row of (data ?? []) as Array<{ id: string; contact_id: string }>) {
    if (!chats.has(row.contact_id)) chats.set(row.contact_id, row.id);
  }
  return chats;
}
