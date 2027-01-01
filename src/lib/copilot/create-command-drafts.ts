import type { ParsedContactDraft, ParsedPropertyDraft } from '@/lib/ai/gemini';
import { normalizeClassification } from '@/lib/ai/gemini';
import { validateDraft } from '@/lib/ai/intake-core';
import { contactPhone } from '@/lib/format/phone';
import { formatInrCompact } from '@/lib/format/currency';
import type { CopilotActionProposal } from './actions';
import type { CopilotCommandField, CopilotCreateCommandType } from './commands';

export type CreateEntity = 'property' | 'contact';

export interface CreateCommandPayload {
  entity: CreateEntity;
  body: Record<string, unknown>;
  transcript: string;
}

export type CreateDraft =
  | { kind: 'ready'; payload: CreateCommandPayload }
  | { kind: 'missing'; entity: CreateEntity; missing: string[] };

const LISTING_KEYS = [
  'title',
  'description',
  'location',
  'sublocality',
  'city',
  'state',
  'project',
  'type',
  'bedrooms',
  'bathrooms',
  'area_sqft',
  'land_area',
  'land_area_unit',
  'facing_direction',
  'dimensions',
  'rental_income',
  'maintenance',
  'advance',
  'gst',
  'jv_structure',
  'owner_share_percent',
  'builder_share_percent',
  'goodwill_amount',
] as const;

const LISTING_ARRAY_KEYS = ['features', 'nearby_highlights'] as const;

const CONTACT_KEYS = ['name', 'name_tag', 'email', 'company'] as const;

const MAX_TEXT = 2000;

const LISTING_BODY_KEYS = new Set<string>([
  ...LISTING_KEYS,
  ...LISTING_ARRAY_KEYS,
  'listing_type',
  'rent_per_month',
  'price',
  'status',
  'is_published',
]);

const CONTACT_BODY_KEYS = new Set<string>([
  ...CONTACT_KEYS,
  'phone',
  'classification',
  'note_text',
  'source',
]);

function clean(value: unknown): unknown {
  if (typeof value === 'string') {
    const trimmed = value.trim().slice(0, MAX_TEXT);
    return trimmed || null;
  }
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  return null;
}

function textList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim().slice(0, 120))
    .filter(Boolean)
    .slice(0, 30);
}

export function listingCreateDraft(
  parsed: ParsedPropertyDraft,
  transcript: string
): CreateDraft {
  const missing = validateDraft(parsed).missingFields;
  if (!parsed.type) missing.push('Type');
  if (missing.length) return { kind: 'missing', entity: 'property', missing };

  const body: Record<string, unknown> = {};
  for (const key of LISTING_KEYS) {
    const value = clean((parsed as Record<string, unknown>)[key]);
    if (value !== null) body[key] = value;
  }
  for (const key of LISTING_ARRAY_KEYS) {
    const list = textList((parsed as Record<string, unknown>)[key]);
    if (list.length) body[key] = list;
  }
  const listingType = parsed.listing_type ?? 'Sale';
  body.listing_type = listingType;
  if (listingType === 'Rent') {
    body.rent_per_month = parsed.rent_per_month;
    body.price = parsed.rent_per_month;
  } else if (typeof parsed.price === 'number' && parsed.price > 0) {
    body.price = parsed.price;
  }
  body.status = 'Available';
  body.is_published = false;
  return {
    kind: 'ready',
    payload: { entity: 'property', body, transcript },
  };
}

export function contactCreateDraft(
  parsed: ParsedContactDraft | undefined,
  transcript: string,
  defaultCountryCode: string
): CreateDraft {
  const missing: string[] = [];
  if (!parsed?.name?.trim()) missing.push('Name');
  const phone = parsed?.phone
    ? contactPhone(parsed.phone, defaultCountryCode)
    : null;
  const email = typeof parsed?.email === 'string' ? parsed.email.trim() : '';
  if (!phone && !email) missing.push('Phone number');
  if (!parsed || missing.length) {
    return { kind: 'missing', entity: 'contact', missing };
  }

  const body: Record<string, unknown> = {};
  for (const key of CONTACT_KEYS) {
    const value = clean(parsed[key]);
    if (value !== null) body[key] = value;
  }
  if (phone) body.phone = phone;
  body.classification = normalizeClassification(parsed.classification);
  const note = [clean(parsed.requirements), clean(parsed.notes)]
    .filter((part): part is string => typeof part === 'string')
    .join('\n');
  if (note) body.note_text = note.slice(0, MAX_TEXT);
  body.source = 'Helper';
  return { kind: 'ready', payload: { entity: 'contact', body, transcript } };
}

function amount(value: unknown): string | null {
  return typeof value === 'number' && value > 0
    ? formatInrCompact(value)
    : null;
}

function rows(
  pairs: Array<[string, string | null | undefined]>
): CopilotCommandField[] {
  return pairs.flatMap(([label, value]) =>
    value && value.trim() ? [{ label, value: value.trim() }] : []
  );
}

export function createCommandFields(
  payload: CreateCommandPayload
): CopilotCommandField[] {
  const b = payload.body;
  const text = (key: string) =>
    typeof b[key] === 'string' ? (b[key] as string) : null;
  const number = (key: string) =>
    typeof b[key] === 'number' ? String(b[key]) : null;
  if (payload.entity === 'contact') {
    return rows([
      ['Name', text('name')],
      ['Phone', text('phone')],
      ['Email', text('email')],
      ['Classification', text('classification')],
      ['Company', text('company')],
      ['Note', text('note_text')],
    ]);
  }
  const rent = b.listing_type === 'Rent';
  return rows([
    ['Title', text('title')],
    ['Type', text('type')],
    ['Deal', text('listing_type')],
    [rent ? 'Rent' : 'Price', amount(rent ? b.rent_per_month : b.price)],
    ['Location', text('location')],
    ['Area', text('sublocality')],
    ['Project', text('project')],
    ['Bedrooms', number('bedrooms')],
    [
      'Size',
      typeof b.area_sqft === 'number'
        ? `${(b.area_sqft as number).toLocaleString('en-IN')} sq ft`
        : null,
    ],
    ['Facing', text('facing_direction')],
  ]);
}

export function createCommandType(
  entity: CreateEntity
): CopilotCreateCommandType {
  return entity === 'contact' ? 'create_contact' : 'create_property';
}

export function buildCreateCommandProposal(
  id: string,
  payload: CreateCommandPayload
): CopilotActionProposal {
  const contact = payload.entity === 'contact';
  return {
    id,
    type: createCommandType(payload.entity),
    title: contact ? 'Add this contact?' : 'Add this listing?',
    description: contact
      ? 'Nothing is saved until you confirm. The same duplicate-number check as the contact form runs on save.'
      : 'Nothing is saved until you confirm. It is saved unpublished, and the same checks as the listing form run on save.',
    confirmLabel: contact ? 'Add contact' : 'Add listing',
    fields: createCommandFields(payload),
  };
}

export function missingFieldsReply(
  entity: CreateEntity,
  missing: string[]
): string {
  const noun = entity === 'contact' ? 'contact' : 'listing';
  const example =
    entity === 'contact'
      ? '"Add contact Ramesh Kumar, 98450 12345, buyer"'
      : '"Add a 3 BHK flat in HSR Layout for 1.2 crore"';
  return `${missingFieldsLead(noun, missing)} Say it all in one go, for example ${example}. This did not use a command.`;
}

function missingFieldsLead(noun: string, missing: string[]): string {
  return `To add this ${noun} I still need: ${missing.join(', ')}.`;
}

const MISSING_FIELDS = /^To add this (?:contact|listing) I still need: [^.]+\./;

/** The opening of a missing-details reply, for a surface that takes the rest
 *  as a follow-up instead of asking for it all again. */
export function readMissingFieldsLead(reply: string): string | null {
  return MISSING_FIELDS.exec(reply)?.[0] ?? null;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function readCreateCommandPayload(
  raw: unknown
): CreateCommandPayload | null {
  if (!isPlainObject(raw)) return null;
  if (raw.entity !== 'property' && raw.entity !== 'contact') return null;
  if (!isPlainObject(raw.body)) return null;
  const allowed =
    raw.entity === 'contact' ? CONTACT_BODY_KEYS : LISTING_BODY_KEYS;
  const body = Object.fromEntries(
    Object.entries(raw.body).filter(([key]) => allowed.has(key))
  );
  if (Object.keys(body).length === 0) return null;
  return {
    entity: raw.entity,
    body,
    transcript: typeof raw.transcript === 'string' ? raw.transcript : '',
  };
}
