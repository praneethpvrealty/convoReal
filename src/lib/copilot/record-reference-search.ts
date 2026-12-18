import type { SupabaseClient } from '@supabase/supabase-js';
import {
  pickRecordReference,
  recordIntent,
  referenceSegment,
  referenceWords,
  scoreContactReferences,
  scorePropertyReferences,
  type ContactReferenceRow,
  type PropertyReferenceRow,
  type RecordReferenceMatch,
} from './record-reference';

const PROPERTY_SCAN_LIMIT = 2000;
const CONTACT_SCAN_LIMIT = 500;
const CONTACT_NAME_WORDS = 10;

interface ReferenceContext {
  supabase: SupabaseClient;
  accountId: string;
}

async function loadProperties(
  ctx: ReferenceContext
): Promise<PropertyReferenceRow[]> {
  const { data, error } = await ctx.supabase
    .from('properties')
    .select(
      'id, property_code, title, location, sublocality, locality_canonical, city, project, type, bedrooms, tags, listing_type, status'
    )
    .eq('account_id', ctx.accountId)
    .order('updated_at', { ascending: false })
    .limit(PROPERTY_SCAN_LIMIT);
  if (error) throw new Error(error.message);
  return (data ?? []) as PropertyReferenceRow[];
}

export function contactNameFilter(message: string): string | null {
  const stems = [
    ...new Set(
      referenceWords(referenceSegment(message))
        .filter((word) => /^\p{L}{3,}$/u.test(word))
        .slice(0, CONTACT_NAME_WORDS)
        .map((word) => word.slice(0, 4))
    ),
  ];
  if (!stems.length) return null;
  return stems
    .flatMap((stem) => [
      `name.ilike.${stem}%`,
      `name.ilike."% ${stem}%"`,
      `second_name.ilike.${stem}%`,
    ])
    .join(',');
}

async function loadContacts(
  ctx: ReferenceContext,
  message: string
): Promise<ContactReferenceRow[]> {
  const filter = contactNameFilter(message);
  if (!filter) return [];
  const { data, error } = await ctx.supabase
    .from('contacts')
    .select('id, name, second_name, name_tag, classification')
    .eq('account_id', ctx.accountId)
    .is('merged_into_id', null)
    .is('archived_at', null)
    .or('chain_only.is.null,chain_only.eq.false')
    .or(filter)
    .order('updated_at', { ascending: false })
    .limit(CONTACT_SCAN_LIMIT);
  if (error) throw new Error(error.message);
  return (data ?? []) as ContactReferenceRow[];
}

export async function findRecordReference(
  ctx: ReferenceContext,
  message: string
): Promise<RecordReferenceMatch> {
  if (!referenceWords(message).length) return { kind: 'none' };
  const intent = recordIntent(message);
  const [properties, contacts] = await Promise.all([
    intent === 'contact' ? [] : loadProperties(ctx),
    intent === 'property' ? [] : loadContacts(ctx, message),
  ]);
  return pickRecordReference([
    ...scorePropertyReferences(message, properties),
    ...scoreContactReferences(message, contacts),
  ]);
}
