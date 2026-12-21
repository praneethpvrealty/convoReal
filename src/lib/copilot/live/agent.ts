import { CHUNKS } from '../chunks';
import { needsScheduleTime, recognizeCommand } from '../commands';
import { resolveCopilotAction } from '../actions';
import { entityHref, type EntityReference } from '../entities';
import { isListingAudienceShare } from '../intent';
import type { AnswerResult, ChatTurn } from '../engine';
import {
  interestReasonLabel,
  propertyLabel,
  type InterestSignal,
  type PropertyInterestQuery,
  type PropertyInterestResult,
} from '../property-interest';
import { describeLiveEntities, liveEntity } from './catalog';
import type { LiveRecord, LiveRecordQuery, LiveRecordResult } from './records';
import type {
  LiveEvent,
  LiveResult,
  LiveResultGroup,
  LiveResultItem,
} from './protocol';

export const LIVE_MAX_STEPS = 3;
const MAX_CALLS_PER_STEP = 4;
const MAX_GROUPS = 4;
const MAX_NOTES = 3;
const MAX_ITEMS = 25;
const ROWS_SHOWN_TO_MODEL = 25;

export interface LiveAgentInput {
  message: string;
  pathname: string;
  history: ChatTurn[];
  entities: EntityReference[];
  /** English name of the language the member reads the app in. */
  languageName: string;
  now?: Date;
  signal?: AbortSignal;
  emit: (event: LiveEvent) => void;
  model: (prompt: string, system: string) => Promise<string>;
  records: (
    query: LiveRecordQuery
  ) => Promise<LiveRecordResult | { error: string }>;
  interest: (query: PropertyInterestQuery) => Promise<PropertyInterestResult>;
  /** The existing Helper: guides, tours and confirmable instructions. */
  helper: () => Promise<AnswerResult>;
}

interface Handle {
  id: string;
  label: string;
  rows: LiveRecord[];
  total: number;
  note?: string;
  /** The rows come from a capped set, so the list may miss older records. */
  partial?: boolean;
}

export const LIVE_PARTIAL_NOTE =
  'Only the 100 most recent matches were checked, so this list may be incomplete. Add a detail to narrow it.';

const PAGE_PARAMS: Record<string, readonly string[]> = {
  '/contacts': [
    'tab',
    'search',
    'classification',
    'interest_project',
    'tag',
    'filter',
  ],
  '/inventory': ['search', 'sort', 'tab'],
  '/calendar': ['filter'],
  '/broadcasts': ['tab'],
  '/dashboard': ['tab'],
  '/liaisons': ['tab'],
  '/automations': ['tab'],
  '/settings': ['tab'],
};

const SEARCH_PARAM: Record<string, string> = {
  contacts: 'search',
  properties: 'search',
};

const SIGNALS: readonly InterestSignal[] = [
  'any',
  'enquired',
  'viewed',
  'shortlisted',
  'visited',
  'liked',
  'interested',
];

function livePages(): Array<{ route: string; title: string; body: string }> {
  return CHUNKS.filter(
    (chunk) =>
      chunk.kind === 'page' &&
      !!chunk.route &&
      (chunk.audience ?? 'agent') === 'agent'
  ).map((chunk) => ({
    route: chunk.route as string,
    title: chunk.title,
    body: chunk.body,
  }));
}

export function isLiveDelegated(
  message: string,
  entities: readonly EntityReference[]
): boolean {
  return (
    isListingAudienceShare(
      message,
      entities.some((entity) => entity.kind === 'property')
    ) ||
    recognizeCommand(message, entities) != null ||
    needsScheduleTime(message) ||
    resolveCopilotAction(message, [...entities]) != null
  );
}

export function buildLivePagePath(
  route: unknown,
  params?: unknown
): string | null {
  if (typeof route !== 'string') return null;
  const page = livePages().find((entry) => entry.route === route.trim());
  if (!page) return null;
  const allowed = PAGE_PARAMS[page.route] ?? [];
  const search = new URLSearchParams();
  if (params && typeof params === 'object' && !Array.isArray(params)) {
    for (const [key, raw] of Object.entries(
      params as Record<string, unknown>
    )) {
      if (!allowed.includes(key)) continue;
      const value =
        typeof raw === 'string' || typeof raw === 'number'
          ? String(raw).trim().slice(0, 80)
          : '';
      if (value) search.set(key, value);
    }
  }
  const query = search.toString();
  return query ? `${page.route}?${query}` : page.route;
}

function pageTitle(route: string): string {
  return livePages().find((page) => page.route === route)?.title ?? 'page';
}

export function buildLiveSystemPrompt(input: {
  pathname: string;
  languageName: string;
  now: Date;
}): string {
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'full',
  }).format(input.now);
  const isoToday = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
  }).format(input.now);
  const pages = livePages()
    .map((page) => {
      const params = PAGE_PARAMS[page.route];
      return `- ${page.route} (${page.title})${params ? ` params: ${params.join(', ')}` : ''}: ${page.body.slice(0, 140)}`;
    })
    .join('\n');
  return [
    'You are the Helper inside ConvoReal, a CRM for real-estate brokers in India. The member spoke or typed a task. You carry it out by reading their records with tools and then showing a result on their screen. You never invent a name, number or record: everything you show comes from tool results.',
    `Today is ${today} (${isoToday}), India time. The member is on ${input.pathname}.`,
    '',
    'RECORD KINDS (tool find_records):',
    describeLiveEntities(),
    '',
    'PAGES (for "open"):',
    pages,
    '',
    'TOOLS',
    '- find_records {"entity": kind, "text"?: words to match across that record\'s names, areas, projects, tags and notes, "filters"?: {name: value}, "sort"?: name, "limit"?: 1-25}. Number filters accept a value or {"min","max"}; date filters accept {"from","to"} as YYYY-MM-DD. Use text for a project or locality name. Use few, distinctive words: "meridian park", not "buyers of the project meridian park".',
    '- who_engaged {"listing"?: listing or project name, "contact"?: person name, "signal"?: any | enquired | viewed | shortlisted | visited | liked | interested, "days"?: number}. People who enquired about, viewed, visited or are in a deal journey for a listing; or with "contact", the listings that person engaged with. With neither, activity across all listings in the last "days".',
    '',
    'HOW TO WORK',
    '- "Buyers / leads / who is interested in <project or listing>": call BOTH who_engaged {"listing"} and find_records on contacts with the name as text, in the same step. They answer different things: real activity on the listing, and contacts whose requirement, tags or notes mention it.',
    '- Ask for everything you need in one step when you can. You get at most three steps.',
    '- A question about how to do something in the app, a request to change, create, send or schedule something, or small talk: reply {"helper": true}. You cannot change records yourself.',
    '- "Open / go to / take me to <page>": reply "final" at once with "open" and no groups. No tool call is needed.',
    '- If no tool can answer, reply {"helper": true}.',
    '',
    'REPLY WITH JSON ONLY, one of:',
    '{"task": "3-6 word name of the task", "calls": [{"tool": "...", "args": {...}}]}',
    '{"task": "...", "final": {"title": "short headline with the count, e.g. 16 contacts match Meridian Park", "summary": "one or two sentences to read aloud", "groups": [{"heading": "what this list is", "from": "r1", "pick"?: [row numbers to keep]}], "notes": ["honest caveat, e.g. some matches are only a tag"], "open"?: {"page": "/contacts", "params": {"search": "meridian"}} or {"row": "r1.3"}}}',
    '{"helper": true}',
    '',
    'RULES FOR final',
    '- groups point at tool results by handle (r1, r2...). Omit "pick" to list them all. Use "pick" only to drop rows that do not answer the question.',
    '- Counts in title and summary must equal the totals the tools reported.',
    '- When two lists overlap or mean different things, say so in notes. When a tool returned nothing, say that plainly.',
    '- "open" is the screen to leave the member on: a page with params that reproduces the list, or one row when the task was to find a single record.',
    `- Write task, title, summary, headings and notes in ${input.languageName}. Keep names of people and listings as they are.`,
  ].join('\n');
}

function describeHandle(handle: Handle): string {
  const head = `${handle.id} = ${handle.label}: ${handle.total} total${
    handle.total > handle.rows.length
      ? `, first ${handle.rows.length} shown`
      : ''
  }${handle.note ? ` (${handle.note})` : ''}`;
  if (!handle.rows.length) return head;
  const rows = handle.rows.slice(0, ROWS_SHOWN_TO_MODEL).map((row, index) => {
    const matched = row.matched.length
      ? ` [matched in: ${row.matched.join(', ')}]`
      : '';
    return `  ${index + 1}. ${row.title}${row.subtitle ? ` | ${row.subtitle}` : ''}${matched}`;
  });
  return [head, ...rows].join('\n');
}

function parseModelJson(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function short(value: unknown, max: number): string {
  return typeof value === 'string'
    ? value.replace(/\s+/g, ' ').trim().slice(0, max)
    : '';
}

function sinceDays(
  days: unknown,
  now: Date
): { since: string; label: string } | null {
  const count = typeof days === 'number' ? Math.trunc(days) : Number.NaN;
  if (!Number.isFinite(count) || count < 1) return null;
  const bounded = Math.min(count, 365);
  return {
    since: new Date(now.getTime() - bounded * 86_400_000).toISOString(),
    label: bounded === 1 ? 'in the last day' : `in the last ${bounded} days`,
  };
}

function interestRows(
  direction: 'contacts' | 'properties',
  result: PropertyInterestResult
): LiveRecord[] {
  return result.matches.map((match) => {
    const listing = propertyLabel({
      title: match.propertyTitle,
      code: match.propertyCode,
    });
    return direction === 'contacts'
      ? {
          id: match.contactId,
          title: match.label,
          subtitle: [interestReasonLabel(match), listing]
            .filter(Boolean)
            .join(' · '),
          navigateTo: entityHref('contact', match.contactId),
          matched: [],
        }
      : {
          id: match.propertyId,
          title: listing,
          subtitle: interestReasonLabel(match),
          navigateTo: entityHref('property', match.propertyId),
          matched: [],
        };
  });
}

async function runCall(
  input: LiveAgentInput,
  call: { tool?: unknown; args?: unknown },
  id: string,
  now: Date
): Promise<Handle> {
  const args =
    call.args && typeof call.args === 'object'
      ? (call.args as Record<string, unknown>)
      : {};
  if (call.tool === 'find_records') {
    const entity = liveEntity(args.entity);
    const text = short(args.text, 80);
    if (!entity) {
      return {
        id,
        label: `find_records ${String(args.entity)}`,
        rows: [],
        total: 0,
        note: 'no such record kind',
      };
    }
    input.emit({
      type: 'status',
      text: text
        ? `Searching ${entity.plural} for “${text}”`
        : `Reading ${entity.plural}`,
    });
    const param = SEARCH_PARAM[entity.key];
    const screen = buildLivePagePath(
      entity.page,
      text && param ? { [param]: text } : undefined
    );
    if (screen) {
      input.emit({
        type: 'navigate',
        navigateTo: screen,
        label: pageTitle(entity.page),
      });
    }
    const found = await input.records({
      entity: entity.key,
      text: text || undefined,
      filters:
        args.filters && typeof args.filters === 'object'
          ? (args.filters as Record<string, unknown>)
          : undefined,
      sort: typeof args.sort === 'string' ? args.sort : undefined,
      limit: typeof args.limit === 'number' ? args.limit : undefined,
    });
    const label = `find_records ${entity.key}${text ? ` text="${text}"` : ''}${
      args.filters
        ? ` filters=${JSON.stringify(args.filters).slice(0, 200)}`
        : ''
    }`;
    if ('error' in found) {
      return { id, label, rows: [], total: 0, note: found.error };
    }
    return {
      id,
      label,
      rows: found.records,
      total: found.total,
      note:
        [
          found.ignored.length
            ? `ignored unknown filters: ${found.ignored.join(', ')}`
            : '',
          found.partial
            ? 'only the 100 most recent text matches were filtered and sorted, so the count is a minimum'
            : '',
        ]
          .filter(Boolean)
          .join('; ') || undefined,
      partial: found.partial,
    };
  }
  if (call.tool === 'who_engaged') {
    const listing = short(args.listing, 80);
    const contact = short(args.contact, 80);
    const window = sinceDays(args.days, now);
    const signal = SIGNALS.includes(args.signal as InterestSignal)
      ? (args.signal as InterestSignal)
      : 'any';
    const direction = contact && !listing ? 'properties' : 'contacts';
    const label = `who_engaged ${
      listing
        ? `listing="${listing}"`
        : contact
          ? `contact="${contact}"`
          : 'all listings'
    }`;
    let contactIds: string[] = [];
    if (direction === 'properties') {
      const people = await input.records({
        entity: 'contacts',
        text: contact,
        limit: 3,
      });
      contactIds = 'error' in people ? [] : people.records.map((row) => row.id);
      if (!contactIds.length) {
        return {
          id,
          label,
          rows: [],
          total: 0,
          note: 'no contact by that name',
        };
      }
    }
    if (direction === 'contacts' && !listing && !window) {
      return {
        id,
        label,
        rows: [],
        total: 0,
        note: 'name a listing, a contact or a number of days',
      };
    }
    input.emit({
      type: 'status',
      text: listing
        ? `Checking who engaged with “${listing}”`
        : contact
          ? `Checking what ${contact} engaged with`
          : 'Checking recent listing activity',
    });
    const result = await input.interest({
      direction,
      propertyIds: [],
      ownerContactIds: [],
      ownerName: null,
      propertyProbe: listing || null,
      contactIds,
      contactName: contact || null,
      signal,
      since: window?.since ?? null,
      sinceLabel: window?.label ?? null,
      across: direction === 'contacts' && !listing,
      loose: true,
      full: true,
    });
    const notes: string[] = [];
    if (direction === 'contacts' && listing) {
      notes.push(
        result.properties.length
          ? `across ${result.properties.length} listing${result.properties.length === 1 ? '' : 's'}: ${result.properties
              .slice(0, 6)
              .map((property) => property.code || propertyLabel(property))
              .join(
                ', '
              )}${result.closest ? ' (closest names, not exact)' : ''}`
          : 'no listing by that name'
      );
    }
    return {
      id,
      label,
      rows: interestRows(direction, result),
      total: result.total,
      note: notes.join('; ') || undefined,
    };
  }
  return {
    id,
    label: String(call.tool),
    rows: [],
    total: 0,
    note: 'unknown tool',
  };
}

function resolveRow(handles: Handle[], ref: unknown): LiveRecord | null {
  const match =
    typeof ref === 'string' ? /^(r\d+)\.(\d+)$/.exec(ref.trim()) : null;
  if (!match) return null;
  const handle = handles.find((entry) => entry.id === match[1]);
  return handle?.rows[Number(match[2]) - 1] ?? null;
}

export function buildLiveResult(
  final: Record<string, unknown>,
  handles: Handle[]
): { result: LiveResult; open: { navigateTo: string; label: string } | null } {
  const groups: LiveResultGroup[] = [];
  let partial = false;
  const rawGroups = Array.isArray(final.groups) ? final.groups : [];
  for (const raw of rawGroups.slice(0, MAX_GROUPS)) {
    if (!raw || typeof raw !== 'object') continue;
    const group = raw as Record<string, unknown>;
    const handle = handles.find((entry) => entry.id === group.from);
    if (!handle) continue;
    const picked = Array.isArray(group.pick)
      ? [
          ...new Set(
            group.pick.filter(
              (index): index is number =>
                Number.isInteger(index) &&
                index >= 1 &&
                index <= handle.rows.length
            )
          ),
        ].map((index) => handle.rows[index - 1])
      : null;
    const rows = (picked ?? handle.rows).slice(0, MAX_ITEMS);
    if (!rows.length) continue;
    const items: LiveResultItem[] = rows.map((row) => ({
      label: row.title,
      ...(row.subtitle ? { subtitle: row.subtitle } : {}),
      navigateTo: row.navigateTo,
    }));
    const total = picked ? picked.length : handle.total;
    if (handle.partial) partial = true;
    groups.push({
      ...(short(group.heading, 80)
        ? { heading: short(group.heading, 80) }
        : {}),
      items,
      ...(total > items.length ? { total } : {}),
    });
  }
  const notes = [
    ...(Array.isArray(final.notes) ? final.notes : [])
      .map((note) => short(note, 200))
      .filter(Boolean)
      .slice(0, MAX_NOTES),
    ...(partial ? [LIVE_PARTIAL_NOTE] : []),
  ];
  const openRaw =
    final.open && typeof final.open === 'object'
      ? (final.open as Record<string, unknown>)
      : null;
  let open: { navigateTo: string; label: string } | null = null;
  if (openRaw) {
    const row = resolveRow(handles, openRaw.row);
    const path = row ? null : buildLivePagePath(openRaw.page, openRaw.params);
    if (row) open = { navigateTo: row.navigateTo, label: row.title };
    else if (path && typeof openRaw.page === 'string') {
      open = { navigateTo: path, label: pageTitle(openRaw.page.trim()) };
    }
  }
  const summary = short(final.summary, 320);
  return {
    result: {
      title: short(final.title, 120) || 'Here is what I found',
      ...(summary ? { summary } : {}),
      groups,
      notes,
    },
    open,
  };
}

async function delegate(input: LiveAgentInput): Promise<void> {
  input.emit({ type: 'answer', answer: await input.helper() });
  input.emit({ type: 'done' });
}

export async function runLiveTurn(input: LiveAgentInput): Promise<void> {
  if (isLiveDelegated(input.message, input.entities)) {
    await delegate(input);
    return;
  }
  const now = input.now ?? new Date();
  const system = buildLiveSystemPrompt({
    pathname: input.pathname,
    languageName: input.languageName,
    now,
  });
  const history = input.history
    .slice(-4)
    .map(
      (turn) => `${turn.role === 'user' ? 'Member' : 'Helper'}: ${turn.text}`
    )
    .join('\n');
  const handles: Handle[] = [];
  let taskSent = false;
  let lastScreen = '';
  const tools: LiveAgentInput = {
    ...input,
    emit: (event) => {
      if (event.type === 'navigate') lastScreen = event.navigateTo;
      input.emit(event);
    },
  };

  for (let step = 0; step <= LIVE_MAX_STEPS; step += 1) {
    if (input.signal?.aborted) return;
    const last = step === LIVE_MAX_STEPS;
    const prompt = [
      history ? `EARLIER IN THIS CONVERSATION\n${history}\n` : '',
      `TASK: ${input.message}`,
      handles.length
        ? `\nTOOL RESULTS SO FAR\n${handles.map(describeHandle).join('\n')}`
        : '',
      last
        ? '\nYou have used all your steps. Reply with "final" now, using the results above.'
        : handles.length
          ? '\nReply with "final" if these results answer the task, otherwise with more "calls".'
          : '',
    ].join('\n');

    let parsed: Record<string, unknown> | null;
    try {
      parsed = parseModelJson(await input.model(prompt, system));
    } catch {
      parsed = null;
    }
    if (input.signal?.aborted) return;
    if (!parsed || parsed.helper === true) {
      if (handles.length && !parsed) break;
      await delegate(input);
      return;
    }
    const task = short(parsed.task, 60);
    if (task && !taskSent) {
      input.emit({ type: 'task', title: task });
      taskSent = true;
    }

    if (parsed.final && typeof parsed.final === 'object') {
      const { result, open } = buildLiveResult(
        parsed.final as Record<string, unknown>,
        handles
      );
      if (!handles.length && !result.groups.length && !open) {
        await delegate(input);
        return;
      }
      if (open && open.navigateTo !== lastScreen) {
        input.emit({ type: 'navigate', ...open });
      }
      input.emit({ type: 'result', result });
      input.emit({ type: 'done' });
      return;
    }

    const calls = (Array.isArray(parsed.calls) ? parsed.calls : [])
      .filter(
        (call): call is { tool?: unknown; args?: unknown } =>
          !!call && typeof call === 'object'
      )
      .slice(0, MAX_CALLS_PER_STEP);
    if (!calls.length || last) break;
    for (const call of calls) {
      if (input.signal?.aborted) return;
      handles.push(await runCall(tools, call, `r${handles.length + 1}`, now));
    }
  }

  const found = handles.filter((handle) => handle.rows.length);
  if (!found.length) {
    await delegate(input);
    return;
  }
  input.emit({
    type: 'result',
    result: {
      title: 'Here is what I found',
      groups: found.slice(0, MAX_GROUPS).map((handle) => ({
        heading: handle.label,
        items: handle.rows.slice(0, MAX_ITEMS).map((row) => ({
          label: row.title,
          ...(row.subtitle ? { subtitle: row.subtitle } : {}),
          navigateTo: row.navigateTo,
        })),
        ...(handle.total > handle.rows.length ? { total: handle.total } : {}),
      })),
      notes: found.some((handle) => handle.partial) ? [LIVE_PARTIAL_NOTE] : [],
    },
  });
  input.emit({ type: 'done' });
}
