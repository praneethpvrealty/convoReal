import {
  EDITABLE_FIELDS,
  formatTenancy,
  type EditableEntity,
} from '@/lib/ai/record-edit';
import { formatInrCompact, formatInrPlain } from '@/lib/format/currency';
import {
  sanitizeFloorTenancies,
  type FloorTenancy,
} from '@/lib/inventory/floor-tenancies';
import type { CopilotActionProposal } from './actions';
import type { CopilotCommandField, CopilotUpdateCommandType } from './commands';
import type { EntityReference } from './entities';

export interface RecordCommandPayload {
  entity: EditableEntity;
  entity_id: string;
  label: string;
  write: Record<string, unknown>;
  before: Record<string, unknown>;
  before_updated_at: string;
  after_updated_at: string | null;
  transcript: string;
}

export type RecordTarget =
  | { kind: 'target'; entity: EditableEntity; id: string; label: string }
  | { kind: 'guidance'; reply: string };

export const CONTACT_CLASSIFICATIONS = [
  'Owner',
  'Seller',
  'Buyer',
  'Agent',
  'Developer',
  'Owner & Buyer',
  'Others',
] as const;

const FIELD_LABELS: Record<string, string> = {
  title: 'Title',
  description: 'Description',
  price: 'Price',
  location: 'Location',
  sublocality: 'Area',
  city: 'City',
  type: 'Type',
  status: 'Status',
  bedrooms: 'Bedrooms',
  bathrooms: 'Bathrooms',
  area_sqft: 'Size',
  facing_direction: 'Facing',
  rental_income: 'Rental income',
  maintenance: 'Maintenance',
  advance: 'Advance',
  gst: 'GST',
  floor_tenancies: 'Leases',
  roi: 'Rental yield',
  name: 'Name',
  email: 'Email',
  classification: 'Classification',
  notes: 'Notes',
  min_budget: 'Budget from',
  max_budget: 'Budget up to',
  areas_of_interest: 'Areas wanted',
};

const MONEY_FIELDS = new Set([
  'price',
  'rental_income',
  'maintenance',
  'advance',
  'min_budget',
  'max_budget',
]);

const MAX_VALUE_CHARS = 120;

const DERIVED_FIELDS: Record<EditableEntity, readonly string[]> = {
  contact: ['no_budget', 'pref_areas', 'pref_budget_min', 'pref_budget_max'],
  property: ['roi', 'rent_per_month'],
};

export function isWritableRecordField(
  entity: EditableEntity,
  field: string
): boolean {
  return (
    EDITABLE_FIELDS[entity].includes(field) ||
    DERIVED_FIELDS[entity].includes(field)
  );
}

export function pickRecordTarget(entities: EntityReference[]): RecordTarget {
  const records = entities.filter(
    (entity) => entity.kind === 'property' || entity.kind === 'contact'
  );
  if (records.length === 0) {
    return {
      kind: 'guidance',
      reply:
        'Tell me which record to change: say the listing code, like PROP-1018, or type # for a listing or @ for a contact and pick it.',
    };
  }
  if (records.length > 1) {
    return {
      kind: 'guidance',
      reply:
        'I can change one record at a time. Name just one listing with # or one contact with @.',
    };
  }
  const [record] = records;
  return {
    kind: 'target',
    entity: record.kind === 'contact' ? 'contact' : 'property',
    id: record.id,
    label: record.label,
  };
}

export function screenRecordChanges(
  entity: EditableEntity,
  changes: Record<string, unknown>
): Record<string, unknown> {
  if (entity !== 'contact' || !('classification' in changes)) return changes;
  const value = changes.classification;
  const known = CONTACT_CLASSIFICATIONS.find(
    (option) =>
      typeof value === 'string' && option.toLowerCase() === value.toLowerCase()
  );
  const rest = { ...changes };
  delete rest.classification;
  return known ? { ...rest, classification: known } : rest;
}

function clip(text: string): string {
  const single = text.replace(/\s+/g, ' ').trim();
  return single.length > MAX_VALUE_CHARS
    ? `${single.slice(0, MAX_VALUE_CHARS - 1)}…`
    : single;
}

export function formatRecordValue(
  field: string,
  value: unknown,
  precise = false
): string {
  if (value === null || value === undefined || value === '') return 'Not set';
  if (field === 'floor_tenancies') {
    const rows = sanitizeFloorTenancies(value);
    if (rows.length === 0) return 'None';
    if (precise) return rows.map(describeTenancy).join('; ');
    return `${rows.length} lease${rows.length === 1 ? '' : 's'}`;
  }
  if (Array.isArray(value)) {
    const items = value.filter(
      (item): item is string => typeof item === 'string' && !!item.trim()
    );
    if (items.length === 0) return 'None';
    return precise ? items.join(', ') : clip(items.join(', '));
  }
  const number = typeof value === 'number' ? value : Number(value);
  if (MONEY_FIELDS.has(field) && Number.isFinite(number)) {
    return precise ? formatInrPlain(number, 2) : formatInrCompact(number);
  }
  if (field === 'gst' && Number.isFinite(number)) {
    if (number <= 100) return `${number}%`;
    return precise ? formatInrPlain(number, 2) : formatInrCompact(number);
  }
  if (field === 'roi' && Number.isFinite(number)) return `${number}%`;
  if (field === 'area_sqft' && Number.isFinite(number)) {
    return `${number.toLocaleString('en-IN')} sq ft`;
  }
  return precise ? String(value) : clip(String(value));
}

function describeTenancy(row: FloorTenancy): string {
  return [
    formatTenancy(row),
    row.area_sqft !== null
      ? `${row.area_sqft.toLocaleString('en-IN')} sq ft`
      : null,
    row.lease_start ? `from ${row.lease_start}` : null,
    row.lease_end ? `to ${row.lease_end}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

export function buildRecordCommandFields(
  write: Record<string, unknown>,
  before: Record<string, unknown>
): CopilotCommandField[] {
  return Object.keys(write)
    .filter(
      (field) => FIELD_LABELS[field] && !sameValue(write[field], before[field])
    )
    .map((field) => {
      const label = FIELD_LABELS[field];
      const value = formatRecordValue(field, write[field]);
      const previous = formatRecordValue(field, before[field]);
      if (value !== previous) return { label, value, previous };
      const exact = formatRecordValue(field, write[field], true);
      const exactPrevious = formatRecordValue(field, before[field], true);
      return exact !== exactPrevious
        ? { label, value: exact, previous: exactPrevious }
        : { label, value: `${exact} (edited)`, previous: exactPrevious };
    });
}

export function recordCommandType(
  entity: EditableEntity
): CopilotUpdateCommandType {
  return entity === 'contact' ? 'update_contact' : 'update_property';
}

export function buildRecordCommandProposal(
  id: string,
  payload: RecordCommandPayload
): CopilotActionProposal {
  const symbol = payload.entity === 'contact' ? '@' : '#';
  return {
    id,
    type: recordCommandType(payload.entity),
    title: `Update ${symbol}${payload.label}?`,
    description:
      'Nothing changes until you confirm. You can undo it afterwards if nobody has edited the record since.',
    confirmLabel: 'Save changes',
    fields: buildRecordCommandFields(payload.write, payload.before),
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function readRecordCommandPayload(
  raw: unknown
): RecordCommandPayload | null {
  if (!isPlainObject(raw)) return null;
  const p = raw as Partial<RecordCommandPayload>;
  if (p.entity !== 'contact' && p.entity !== 'property') return null;
  if (typeof p.entity_id !== 'string' || !p.entity_id) return null;
  if (typeof p.before_updated_at !== 'string') return null;
  if (!isPlainObject(p.write) || !isPlainObject(p.before)) return null;
  const fields = Object.keys(p.write);
  if (fields.length === 0) return null;
  if (!fields.every((field) => isWritableRecordField(p.entity!, field))) {
    return null;
  }
  if (!Object.keys(p.before).every((field) => fields.includes(field))) {
    return null;
  }
  return {
    entity: p.entity,
    entity_id: p.entity_id,
    label: typeof p.label === 'string' ? p.label : '',
    write: p.write,
    before: p.before,
    before_updated_at: p.before_updated_at,
    after_updated_at:
      typeof p.after_updated_at === 'string' ? p.after_updated_at : null,
    transcript: typeof p.transcript === 'string' ? p.transcript : '',
  };
}
