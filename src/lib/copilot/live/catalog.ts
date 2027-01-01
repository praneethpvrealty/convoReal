import { formatInrCompact } from '@/lib/format/currency';
import { broadcastFollowUpMessage } from '../../broadcasts/personal-follow-up';
import { entityHref } from '../entities';
import { dealInvoiceHref } from './invoice';

export type LiveFilterKind = 'text' | 'number' | 'date' | 'boolean';

export interface LiveFilter {
  column: string;
  kind: LiveFilterKind;
  /** Known values, shown to the model so it does not invent one. */
  values?: readonly string[];
  /** A word that stands for several stored values ("unpaid"). */
  groups?: Readonly<Record<string, readonly string[]>>;
  /** A SQL DATE column: bounds stay calendar days, with no time zone shift. */
  dateOnly?: true;
}

export type LiveRow = Record<string, unknown>;

export interface LiveEntity {
  key: string;
  /** What one record is called in a sentence. */
  singular: string;
  plural: string;
  /** One line for the model: what the records are and when to read them. */
  about: string;
  table: string;
  select: string;
  filters: Record<string, LiveFilter>;
  /** Columns a worded search reads in the app, for a kind of record the
   *  shared text search does not cover and an account holds few of. */
  words?: string;
  /** Rows no list in the product shows. */
  scope?: Array<
    | { column: string; is: null }
    | { column: string; notTrue: true }
    | { column: string; eq: string | boolean }
  >;
  sorts: Record<string, string>;
  defaultSort: { column: string; ascending: boolean };
  /** The page whose list holds these records. */
  page: string;
  title: (row: LiveRow) => string;
  facts: (row: LiveRow) => Array<string | null | undefined>;
  href: (row: LiveRow) => string;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function amount(value: unknown): number | null {
  const parsed = typeof value === 'string' ? Number(value) : value;
  return typeof parsed === 'number' && Number.isFinite(parsed) && parsed > 0
    ? parsed
    : null;
}

function money(value: unknown): string | null {
  const parsed = amount(value);
  return parsed == null ? null : formatInrCompact(parsed);
}

function list(value: unknown, max = 3): string | null {
  if (!Array.isArray(value)) return null;
  const items = value
    .filter((item): item is string => typeof item === 'string' && !!item.trim())
    .slice(0, max);
  return items.length ? items.join(', ') : null;
}

function day(value: unknown, withTime = false): string | null {
  const raw = text(value);
  if (!raw) return null;
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    ...(withTime ? { hour: 'numeric', minute: '2-digit' } : {}),
    timeZone: 'Asia/Kolkata',
  }).format(date);
}

/** The words of a hand-written broadcast, so it can be told from others. */
function broadcastSaid(row: LiveRow): string | null {
  const said = broadcastFollowUpMessage(
    {
      template_name: String(row.template_name ?? ''),
      template_variables:
        (row.template_variables as Record<string, { value?: unknown }>) ?? null,
    },
    null
  );
  return said ? `said “${said.slice(0, 100)}”` : null;
}

function joined(row: LiveRow, key: string): LiveRow | null {
  const value = row[key];
  const one = Array.isArray(value) ? value[0] : value;
  return one && typeof one === 'object' ? (one as LiveRow) : null;
}

function personName(row: LiveRow | null): string | null {
  if (!row) return null;
  return (
    [text(row.name), text(row.second_name)].filter(Boolean).join(' ') ||
    text(row.company)
  );
}

function budget(row: LiveRow): string | null {
  const max = money(row.max_budget);
  const min = money(row.min_budget);
  if (min && max) return `${min} to ${max}`;
  return max ? `up to ${max}` : min ? `from ${min}` : null;
}

const CONTACT_JOIN = 'contact:contacts(name, second_name, company)';
const INVOICE_STATUSES = ['draft', 'issued', 'sent', 'paid', 'cancelled'];

function invoiceStatus(value: unknown): string | null {
  const status = text(value);
  if (status === 'issued') return 'Unpaid · not sent yet';
  if (status === 'sent') return 'Unpaid · sent';
  return status ? status[0].toUpperCase() + status.slice(1) : null;
}
const PROPERTY_JOIN = 'property:properties(title, property_code)';

export const LIVE_ENTITIES: readonly LiveEntity[] = [
  {
    key: 'contacts',
    singular: 'contact',
    plural: 'contacts',
    about:
      'People in the CRM: buyers, sellers, owners, tenants, agents and leads, with what they are looking for (areas, projects, budget, requirement text, tags, notes).',
    table: 'contacts',
    select:
      'id, name, second_name, company, classification, lead_temp, source, min_budget, max_budget, areas_of_interest, projects_of_interest, pref_projects, last_contacted_at, created_at, updated_at',
    filters: {
      classification: { column: 'classification', kind: 'text' },
      temperature: {
        column: 'lead_temp',
        kind: 'text',
        values: ['hot', 'warm', 'cold'],
      },
      source: { column: 'source', kind: 'text' },
      max_budget: { column: 'max_budget', kind: 'number' },
      created: { column: 'created_at', kind: 'date' },
      last_contacted: { column: 'last_contacted_at', kind: 'date' },
    },
    scope: [
      { column: 'merged_into_id', is: null },
      { column: 'is_archived', notTrue: true },
      { column: 'is_dead', notTrue: true },
      { column: 'chain_only', notTrue: true },
    ],
    sorts: {
      newest: 'created_at',
      recently_updated: 'updated_at',
      last_contacted: 'last_contacted_at',
      budget: 'max_budget',
    },
    defaultSort: { column: 'updated_at', ascending: false },
    page: '/contacts',
    title: (row) => personName(row) ?? 'Unnamed contact',
    facts: (row) => [
      text(row.classification),
      text(row.lead_temp),
      budget(row),
      list(row.projects_of_interest) ?? list(row.pref_projects),
      list(row.areas_of_interest),
    ],
    href: (row) => entityHref('contact', String(row.id)),
  },
  {
    key: 'properties',
    singular: 'listing',
    plural: 'listings',
    about:
      'Property inventory: every listing with its site, plot or unit number, project, locality, type, price or rent, size and status.',
    table: 'properties',
    select:
      'id, title, property_code, unit_no, project, location, sublocality, city, type, listing_type, status, price, rent_per_month, bedrooms, area_sqft, is_published, created_at, updated_at',
    filters: {
      status: { column: 'status', kind: 'text' },
      type: { column: 'type', kind: 'text' },
      listing_type: { column: 'listing_type', kind: 'text' },
      project: { column: 'project', kind: 'text' },
      city: { column: 'city', kind: 'text' },
      bedrooms: { column: 'bedrooms', kind: 'number' },
      price: { column: 'price', kind: 'number' },
      rent: { column: 'rent_per_month', kind: 'number' },
      published: { column: 'is_published', kind: 'boolean' },
      created: { column: 'created_at', kind: 'date' },
    },
    sorts: {
      newest: 'created_at',
      recently_updated: 'updated_at',
      price: 'price',
    },
    defaultSort: { column: 'updated_at', ascending: false },
    page: '/inventory',
    title: (row) =>
      text(row.title) ?? text(row.property_code) ?? 'Untitled listing',
    facts: (row) => [
      text(row.property_code),
      text(row.status),
      text(row.unit_no) ? `No. ${text(row.unit_no)}` : null,
      money(row.price) ??
        (money(row.rent_per_month)
          ? `${money(row.rent_per_month)}/month`
          : null),
      text(row.project) ?? text(row.sublocality) ?? text(row.location),
    ],
    href: (row) => entityHref('property', String(row.id)),
  },
  {
    key: 'deals',
    singular: 'deal',
    plural: 'deals',
    about:
      'The sales pipeline: one deal per contact and listing, with its stage, value, status (open, won, lost) and closing dates.',
    table: 'deals',
    select: `id, title, value, status, expected_close_date, actual_close_date, lost_reason, created_at, updated_at, stage:pipeline_stages(name), ${CONTACT_JOIN}, ${PROPERTY_JOIN}`,
    filters: {
      status: {
        column: 'status',
        kind: 'text',
        values: ['open', 'won', 'lost'],
      },
      value: { column: 'value', kind: 'number' },
      expected_close: {
        column: 'expected_close_date',
        kind: 'date',
        dateOnly: true,
      },
      closed: { column: 'actual_close_date', kind: 'date', dateOnly: true },
      created: { column: 'created_at', kind: 'date' },
      updated: { column: 'updated_at', kind: 'date' },
    },
    sorts: {
      newest: 'created_at',
      recently_updated: 'updated_at',
      value: 'value',
      expected_close: 'expected_close_date',
    },
    defaultSort: { column: 'updated_at', ascending: false },
    page: '/pipelines',
    title: (row) => text(row.title) ?? 'Untitled deal',
    facts: (row) => [
      text(joined(row, 'stage')?.name),
      text(row.status),
      money(row.value),
      personName(joined(row, 'contact')),
      text(joined(row, 'property')?.property_code),
    ],
    href: (row) => `/pipelines?dealId=${encodeURIComponent(String(row.id))}`,
  },
  {
    key: 'events',
    singular: 'calendar event',
    plural: 'calendar events',
    about:
      'Appointments on the calendar: site visits, meetings and calls, with their time, status and outcome.',
    table: 'appointments',
    select: `id, title, event_type, start_time, end_time, status, location, outcome, ${CONTACT_JOIN}, ${PROPERTY_JOIN}`,
    filters: {
      status: { column: 'status', kind: 'text' },
      type: { column: 'event_type', kind: 'text' },
      starts: { column: 'start_time', kind: 'date' },
    },
    scope: [{ column: 'archived_at', is: null }],
    sorts: { soonest: 'start_time', latest: 'start_time' },
    defaultSort: { column: 'start_time', ascending: false },
    page: '/calendar',
    title: (row) => text(row.title) ?? 'Untitled event',
    facts: (row) => [
      day(row.start_time, true),
      text(row.event_type),
      text(row.status),
      personName(joined(row, 'contact')),
      text(joined(row, 'property')?.property_code),
    ],
    href: (row) => entityHref('event', String(row.id)),
  },
  {
    key: 'tasks',
    singular: 'to-do',
    plural: 'to-dos',
    about:
      'To-dos and reminders: a title, a due date, a priority and whether it is done.',
    table: 'todos',
    select: `id, title, due_date, priority, completed, created_at, ${CONTACT_JOIN}, ${PROPERTY_JOIN}`,
    filters: {
      completed: { column: 'completed', kind: 'boolean' },
      priority: { column: 'priority', kind: 'text' },
      due: { column: 'due_date', kind: 'date' },
    },
    sorts: { due: 'due_date', newest: 'created_at' },
    defaultSort: { column: 'due_date', ascending: true },
    page: '/calendar',
    title: (row) => text(row.title) ?? 'Untitled to-do',
    facts: (row) => [
      row.completed === true ? 'Done' : 'Open',
      day(row.due_date) ? `due ${day(row.due_date)}` : null,
      text(row.priority),
      personName(joined(row, 'contact')),
    ],
    href: () => '/calendar',
  },
  {
    key: 'conversations',
    singular: 'WhatsApp chat',
    plural: 'WhatsApp chats',
    about:
      'Inbox threads, one per contact: when the last message came, unread count, and whether the customer is waiting for a reply.',
    table: 'conversations',
    select: `id, status, last_message_at, last_customer_message_at, unread_count, awaiting_reply, is_archived, ${CONTACT_JOIN}`,
    filters: {
      status: { column: 'status', kind: 'text' },
      awaiting_reply: { column: 'awaiting_reply', kind: 'boolean' },
      unread: { column: 'unread_count', kind: 'number' },
      last_message: { column: 'last_message_at', kind: 'date' },
    },
    scope: [{ column: 'is_archived', notTrue: true }],
    sorts: { latest: 'last_message_at', unread: 'unread_count' },
    defaultSort: { column: 'last_message_at', ascending: false },
    page: '/inbox',
    title: (row) => personName(joined(row, 'contact')) ?? 'Unnamed chat',
    facts: (row) => [
      row.awaiting_reply === true ? 'Waiting for a reply' : null,
      amount(row.unread_count) ? `${amount(row.unread_count)} unread` : null,
      day(row.last_message_at, true),
      text(row.status),
    ],
    href: (row) => `/inbox?c=${encodeURIComponent(String(row.id))}`,
  },
  {
    key: 'broadcasts',
    singular: 'broadcast',
    plural: 'broadcasts',
    about:
      'WhatsApp broadcast campaigns with their status, sent, delivered, read, replied and failed counts, and what a hand-written one said.',
    table: 'broadcasts',
    select:
      'id, name, template_name, template_variables, status, scheduled_at, total_recipients, sent_count, delivered_count, read_count, replied_count, failed_count, created_at',
    filters: {
      status: { column: 'status', kind: 'text' },
      created: { column: 'created_at', kind: 'date' },
      scheduled: { column: 'scheduled_at', kind: 'date' },
    },
    sorts: {
      newest: 'created_at',
      replies: 'replied_count',
      failed: 'failed_count',
    },
    defaultSort: { column: 'created_at', ascending: false },
    page: '/broadcasts',
    title: (row) => text(row.name) ?? 'Untitled broadcast',
    facts: (row) => [
      text(row.status),
      day(row.scheduled_at ?? row.created_at),
      `${amount(row.sent_count) ?? 0} sent`,
      `${amount(row.read_count) ?? 0} read`,
      `${amount(row.replied_count) ?? 0} replied`,
      amount(row.failed_count) ? `${amount(row.failed_count)} failed` : null,
      broadcastSaid(row),
    ],
    href: (row) => `/broadcasts/${encodeURIComponent(String(row.id))}`,
  },
  {
    key: 'liaisons',
    singular: 'liaison',
    plural: 'liaisons',
    about:
      'Service providers the brokerage works with (legal, khata, loans, registration), by office area and service.',
    table: 'liaisons',
    select: 'id, name, office_area, services, is_active, updated_at',
    filters: {
      active: { column: 'is_active', kind: 'boolean' },
      area: { column: 'office_area', kind: 'text' },
    },
    sorts: { recently_updated: 'updated_at', name: 'name' },
    defaultSort: { column: 'updated_at', ascending: false },
    page: '/liaisons',
    title: (row) => text(row.name) ?? 'Unnamed liaison',
    facts: (row) => [
      text(row.office_area),
      row.is_active === false ? 'Inactive' : null,
    ],
    href: () => '/liaisons',
  },
  {
    key: 'automations',
    singular: 'automation',
    plural: 'automations',
    about:
      'No-code automations: what triggers each one, whether it is switched on, and how often it has run.',
    table: 'automations',
    select:
      'id, name, trigger_type, is_active, execution_count, last_executed_at, updated_at',
    filters: {
      active: { column: 'is_active', kind: 'boolean' },
      trigger: { column: 'trigger_type', kind: 'text' },
    },
    sorts: { recently_updated: 'updated_at', runs: 'execution_count' },
    defaultSort: { column: 'updated_at', ascending: false },
    page: '/automations',
    title: (row) => text(row.name) ?? 'Untitled automation',
    facts: (row) => [
      row.is_active === true ? 'On' : 'Off',
      text(row.trigger_type),
      `${amount(row.execution_count) ?? 0} runs`,
    ],
    href: () => '/automations',
  },
  {
    key: 'invoices',
    singular: 'invoice',
    plural: 'invoices',
    about:
      'Brokerage invoices raised on deals: number, customer, amount, date and status. "unpaid" / "outstanding" / "pending payment" is status unpaid (issued or sent, not yet paid); a draft has no number yet. Read them to answer what is unpaid, what was billed in a period or what was billed to a person. Sending, issuing and marking paid are done on the invoice itself, which the row opens.',
    table: 'invoices',
    select: `id, deal_id, invoice_number, invoice_date, status, grand_total, paid_at, customer:bill_to->>name, ${CONTACT_JOIN}`,
    words: `id, invoice_number, customer:bill_to->>name, deal:deals(title), ${CONTACT_JOIN}, property:properties(title, property_code, project)`,
    filters: {
      status: {
        column: 'status',
        kind: 'text',
        values: ['unpaid', ...INVOICE_STATUSES],
        groups: { unpaid: ['issued', 'sent'] },
      },
      amount: { column: 'grand_total', kind: 'number' },
      dated: { column: 'invoice_date', kind: 'date', dateOnly: true },
      paid: { column: 'paid_at', kind: 'date' },
      created: { column: 'created_at', kind: 'date' },
    },
    sorts: {
      newest: 'invoice_date',
      amount: 'grand_total',
      recently_paid: 'paid_at',
    },
    defaultSort: { column: 'invoice_date', ascending: false },
    page: '/pipelines',
    title: (row) =>
      [
        text(row.invoice_number) ?? 'Draft invoice',
        text(row.customer) ?? personName(joined(row, 'contact')),
      ]
        .filter(Boolean)
        .join(' · '),
    facts: (row) => [
      invoiceStatus(row.status),
      money(row.grand_total),
      day(row.invoice_date),
    ],
    href: (row) =>
      text(row.deal_id)
        ? dealInvoiceHref(
            String(row.deal_id),
            String(row.id),
            row.status === 'draft'
          )
        : '/pipelines',
  },
];

export function liveEntity(key: unknown): LiveEntity | null {
  if (typeof key !== 'string') return null;
  const wanted = key.trim().toLowerCase();
  return (
    LIVE_ENTITIES.find(
      (entity) =>
        entity.key === wanted ||
        entity.plural === wanted ||
        entity.singular === wanted
    ) ?? null
  );
}

export function describeLiveEntities(): string {
  return LIVE_ENTITIES.map((entity) => {
    const filters = Object.entries(entity.filters)
      .map(
        ([name, filter]) =>
          `${name} (${filter.kind}${filter.values ? `: ${filter.values.join(' | ')}` : ''})`
      )
      .join(', ');
    return `- ${entity.key}: ${entity.about}\n  filters: ${filters}\n  sort: ${Object.keys(entity.sorts).join(', ')}`;
  }).join('\n');
}
