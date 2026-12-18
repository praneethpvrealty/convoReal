// ============================================================
// Quote-reply corrections to a committed contact or property.
//
// The draft-session flow already applies conversational edits while a
// draft is open (updateListingDraft / updateContactDraft). Once the
// record is committed the session is gone, so a correction typed
// against the "✅ created" card had nowhere to land and was read as a
// fresh ingestion. bot_message_targets (migration 185) names the row;
// this applies the instruction to it.
//
// Fields are whitelisted per entity rather than taking whatever the
// model returns — an edit must not be able to reassign account_id,
// flip is_published, or rewrite ids.
// ============================================================

import { generateJsonFromParts } from '@/lib/ai/gemini';
import {
  sanitizeFloorTenancies,
  totalMonthlyRent,
  type FloorTenancy,
} from '@/lib/inventory/floor-tenancies';
import {
  isMonthlyPricedListing,
  rentalYieldPercent,
} from '@/lib/inventory/rental-yield';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { formatInrPlain } from '@/lib/format/currency';
import { sanitizeAreaList } from '@/lib/contacts/area-fragments';
import { budgetRangeError } from '@/lib/contacts/budget-amount';

export type EditableEntity = 'contact' | 'property';

export const EDITABLE_FIELDS: Record<EditableEntity, string[]> = {
  contact: [
    'name',
    'email',
    'classification',
    'notes',
    'min_budget',
    'max_budget',
    'areas_of_interest',
  ],
  property: [
    'title',
    'description',
    'price',
    'location',
    'sublocality',
    'city',
    'type',
    'status',
    'bedrooms',
    'bathrooms',
    'area_sqft',
    'facing_direction',
    'rental_income',
    'maintenance',
    'advance',
    'gst',
    'floor_tenancies',
  ],
};

const NUMERIC_FIELDS = new Set([
  'price',
  'bedrooms',
  'bathrooms',
  'area_sqft',
  'rental_income',
  'maintenance',
  'advance',
  'gst',
  'min_budget',
  'max_budget',
]);

/** Only the whitelisted keys, only when the model actually changed
 *  them, coerced to the column's type. */
export function buildRecordPatch(
  entityType: EditableEntity,
  current: Record<string, unknown>,
  proposed: unknown
): Record<string, unknown> {
  const obj = (
    proposed && typeof proposed === 'object' ? proposed : {}
  ) as Record<string, unknown>;
  const patch: Record<string, unknown> = {};

  for (const field of EDITABLE_FIELDS[entityType]) {
    if (!(field in obj)) continue;
    const raw = obj[field];
    if (raw === undefined) continue;

    let value: unknown = raw;
    if (field === 'floor_tenancies') {
      if (!Array.isArray(raw)) continue;
      const tenancies = sanitizeFloorTenancies(raw);
      if (raw.length > 0 && tenancies.length === 0) continue;
      value = tenancies;
    } else if (field === 'areas_of_interest') {
      if (!Array.isArray(raw)) continue;
      const areas = sanitizeAreaList(raw);
      if (raw.length > 0 && areas.length === 0) continue;
      value = areas;
    } else if (NUMERIC_FIELDS.has(field)) {
      if (raw === null || raw === '') {
        value = null;
      } else if (typeof raw === 'number') {
        if (!Number.isFinite(raw)) continue;
        value = raw;
      } else {
        // "call for price" strips to "", and Number('') is 0 — which
        // would silently mark a listing free rather than skip the edit.
        const digits = String(raw).replace(/[^0-9.]/g, '');
        if (!digits) continue;
        const n = Number(digits);
        if (!Number.isFinite(n)) continue;
        value = n;
      }
    } else if (typeof raw === 'string') {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      value = trimmed;
    } else if (raw !== null) {
      continue;
    }

    const unchanged =
      field === 'floor_tenancies'
        ? JSON.stringify(value) ===
          JSON.stringify(sanitizeFloorTenancies(current[field]))
        : field === 'areas_of_interest'
          ? JSON.stringify(value) ===
            JSON.stringify(
              Array.isArray(current[field])
                ? sanitizeAreaList(current[field] as unknown[])
                : []
            )
          : value === current[field];
    if (!unchanged) patch[field] = value;
  }
  return patch;
}

export function formatTenancy(row: FloorTenancy): string {
  return [
    row.floor || 'Unspecified floor',
    row.tenant_name,
    row.monthly_rent !== null
      ? `${formatInrPlain(row.monthly_rent)}/month`
      : null,
    row.advance !== null ? `advance ${formatInrPlain(row.advance)}` : null,
    row.maintenance ? `maintenance ${row.maintenance}` : null,
    row.lock_in_months !== null ? `${row.lock_in_months}-month lock-in` : null,
    row.notes,
  ]
    .filter(Boolean)
    .join(' · ');
}

export function formatRecordUpdateResult(
  input: Record<string, unknown>
): Record<string, unknown> {
  const result = Array.isArray(input.areas_of_interest)
    ? {
        ...input,
        areas_of_interest:
          (input.areas_of_interest as unknown[]).join(', ') || 'none',
      }
    : input;
  if (!Array.isArray(result.floor_tenancies)) return result;
  const rows = sanitizeFloorTenancies(result.floor_tenancies);
  const summary = [
    `${rows.length} lease${rows.length === 1 ? '' : 's'}`,
    ...rows.map((row) => `– ${formatTenancy(row)}`),
  ].join('\n');
  return { ...result, floor_tenancies: summary };
}

export function formatRecordUnchangedReply(entityType: EditableEntity): string {
  const label = entityType === 'contact' ? 'contact' : 'listing';
  return [
    `✅ No changes needed — this ${label} is already up to date.`,
    '',
    '_If you intended a different change, tell me what to set._',
  ].join('\n');
}

export function formatRecordUpdateFailureReply(
  entityType: EditableEntity
): string {
  const label = entityType === 'contact' ? 'contact' : 'listing';
  return `⚠️ I couldn't update this ${label} right now. Please try again in a moment.`;
}

export interface RecordEditMedia {
  buffer: Buffer;
  mimeType: string;
}

export const MEDIA_EDIT_INSTRUCTION =
  'Apply the details in the attached file to this record.';

export async function parseRecordUpdate(params: {
  entityType: EditableEntity;
  current: Record<string, unknown>;
  instruction: string;
  media?: RecordEditMedia;
}): Promise<Record<string, unknown>> {
  const fields = EDITABLE_FIELDS[params.entityType];
  const current = Object.fromEntries(
    fields.map((f) => [f, params.current[f] ?? null])
  );

  const system =
    `You are a record data editor. The user is correcting an existing ${params.entityType} record.\n` +
    `Apply their instruction and return the record as it should now read, as JSON with exactly these keys: ${fields.join(', ')}.\n` +
    'Carry every field the instruction does not mention through UNCHANGED. Never blank a field just because it went unmentioned. ' +
    'Prices are plain rupee numbers (1.2 crore -> 12000000). ' +
    (params.entityType === 'property'
      ? (isMonthlyPricedListing(String(params.current.listing_type ?? ''))
          ? `This is a ${params.current.listing_type} listing: price is its monthly rent, so a new rent goes in price and rental_income stays as given. `
          : 'rental_income is the monthly rent the property earns. ') +
        'maintenance is a monthly rupee amount, advance is the refundable deposit in rupees, and gst is a percentage when 100 or less. ' +
        'Floor-wise tenant, rent and lease details belong in floor_tenancies, NEVER in description. ' +
        'floor_tenancies is an array with one row per lease using exactly these keys: floor, area_sqft, tenant_name, monthly_rent, advance, lease_start, lease_end, lock_in_months, maintenance, notes. ' +
        'A tenant occupying several floors is one row whose floor label names all of them. Convert lock-in years to months. If the user gives elapsed or remaining lock-in time without exact dates, preserve that wording in notes and do not invent lease dates. ' +
        'When all floor rents are supplied, rental_income is their total monthly rent; when every floor states an advance or a maintenance amount, advance and maintenance are their totals. '
      : 'min_budget and max_budget are the rupee amounts the contact will spend; one figure with no range ("budget is 2 crore", "up to 2 crore") sets max_budget only. ' +
        'areas_of_interest is the list of localities they want: adding an area keeps the ones already listed, removing one drops only that one, and only an instruction to replace the list replaces it. ') +
    'Change ONLY what the instruction or its attachment states. Never invent, infer or estimate a value, never build rows from figures already on the record, and never rewrite a text field that was not asked about. An instruction that names what to update but gives no new value changes nothing. ' +
    (params.media
      ? 'The attachment (a photo, screenshot or document) carries the new details; read every row of a table in it. ' +
        (params.entityType === 'property' && params.current.property_code
          ? `This record is property ${String(params.current.property_code)}. If the attachment names a different property code, return the record exactly as given. `
          : '') +
        'If it clearly describes a different property, return the record exactly as given. '
      : '') +
    'If the instruction is not an edit to this record at all, return the record exactly as given.\n\n' +
    `Current record:\n${JSON.stringify(current, null, 2)}\n\n` +
    'Respond with ONLY the JSON object.';

  const raw = await generateJsonFromParts(
    params.media
      ? [
          {
            inlineData: {
              mimeType: params.media.mimeType,
              data: params.media.buffer.toString('base64'),
            },
          },
          { text: params.instruction },
        ]
      : [{ text: params.instruction }],
    system,
    params.media
      ? { feature: 'listing_update' }
      : { tier: 'lite', feature: 'chatbot_classify' }
  );

  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    const match = raw.match(/\{[\s\S]*\}/);
    return match ? (JSON.parse(match[0]) as Record<string, unknown>) : {};
  }
}

export function completeRecordPatch(
  entityType: EditableEntity,
  row: Record<string, unknown>,
  changes: Record<string, unknown>
): { patch: Record<string, unknown>; write: Record<string, unknown> } {
  const patch = { ...changes };
  if (entityType === 'contact') return completeContactPatch(row, patch);
  if (Array.isArray(patch.floor_tenancies)) {
    const tenancies = patch.floor_tenancies as FloorTenancy[];
    if (
      tenancies.length > 0 &&
      tenancies.every((tenancy) => tenancy.monthly_rent !== null)
    ) {
      const total = totalMonthlyRent(tenancies);
      if (total !== null && total !== row.rental_income)
        patch.rental_income = total;
    }
  }
  if ('price' in patch || 'rental_income' in patch) {
    patch.roi = rentalYieldPercent(
      String(row.listing_type ?? ''),
      'price' in patch
        ? (patch.price as number | null)
        : (row.price as number | null),
      'rental_income' in patch
        ? (patch.rental_income as number | null)
        : (row.rental_income as number | null)
    );
  }
  const write = { ...patch };
  if (
    'price' in patch &&
    isMonthlyPricedListing(String(row.listing_type ?? ''))
  ) {
    write.rent_per_month = patch.price;
  }
  return { patch, write };
}

const areaKey = (area: unknown) =>
  typeof area === 'string' ? area.trim().toLowerCase() : '';

function textArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

function completeContactPatch(
  row: Record<string, unknown>,
  changes: Record<string, unknown>
): { patch: Record<string, unknown>; write: Record<string, unknown> } {
  const patch = { ...changes };
  const min = ('min_budget' in patch ? patch.min_budget : row.min_budget) as
    number | null;
  const max = ('max_budget' in patch ? patch.max_budget : row.max_budget) as
    number | null;
  if (budgetRangeError(min ?? null, max ?? null)) {
    delete patch.min_budget;
    delete patch.max_budget;
  }
  const write = { ...patch };
  if (
    ('min_budget' in patch || 'max_budget' in patch) &&
    row.no_budget === true &&
    (min !== null || max !== null)
  ) {
    write.no_budget = false;
  }
  for (const [field, pref] of [
    ['min_budget', 'pref_budget_min'],
    ['max_budget', 'pref_budget_max'],
  ] as const) {
    if (field in patch && Number(row[pref] ?? 0) > 0) write[pref] = null;
  }
  if (Array.isArray(patch.areas_of_interest)) {
    const kept = new Set(patch.areas_of_interest.map(areaKey));
    const removed = new Set(
      textArray(row.areas_of_interest)
        .map(areaKey)
        .filter((key) => key && !kept.has(key))
    );
    const prefAreas = textArray(row.pref_areas);
    const keptPref = prefAreas.filter((area) => !removed.has(areaKey(area)));
    if (keptPref.length !== prefAreas.length) write.pref_areas = keptPref;
  }
  return { patch, write };
}

/** Returns the applied patch, 'stale' when the row is gone,
 *  'unchanged' when the requested values already match, or null on failure. */
export async function applyRecordUpdate(params: {
  entityType: EditableEntity;
  entityId: string;
  accountId: string;
  instruction: string;
  media?: RecordEditMedia;
}): Promise<Record<string, unknown> | 'stale' | 'unchanged' | null> {
  const admin = supabaseAdmin();
  const table = params.entityType === 'contact' ? 'contacts' : 'properties';

  const { data: row, error } = await admin
    .from(table)
    .select('*')
    .eq('id', params.entityId)
    .eq('account_id', params.accountId)
    .maybeSingle();
  if (error) {
    console.error('[record-edit] fetch failed:', error);
    return null;
  }
  if (!row) return 'stale';

  const proposed = await parseRecordUpdate({
    entityType: params.entityType,
    current: row as Record<string, unknown>,
    instruction: params.instruction,
    media: params.media,
  });
  const patch = buildRecordPatch(
    params.entityType,
    row as Record<string, unknown>,
    proposed
  );

  const completed = completeRecordPatch(
    params.entityType,
    row as Record<string, unknown>,
    patch
  );
  if (Object.keys(completed.patch).length === 0) return 'unchanged';

  const { error: updErr } = await admin
    .from(table)
    .update(completed.write)
    .eq('id', params.entityId)
    .eq('account_id', params.accountId);
  if (updErr) {
    console.error('[record-edit] update failed:', updErr);
    return null;
  }
  return formatRecordUpdateResult(completed.patch);
}
