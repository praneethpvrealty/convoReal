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
const CONTACT_WORD_LIMIT = 200;
const CONTACT_LOOSE_LIMIT = 500;
const CONTACT_NAME_WORDS = 6;
const LOOSE_STEM = 2;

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

export function contactNameWords(message: string): string[] {
  return [
    ...new Set(
      referenceWords(referenceSegment(message)).filter((word) =>
        /^\p{L}{3,}$/u.test(word)
      )
    ),
  ].slice(0, CONTACT_NAME_WORDS);
}

export function contactNameFilter(
  words: string[],
  stemLength?: number
): string | null {
  const stems = [
    ...new Set(words.map((word) => word.slice(0, stemLength ?? word.length))),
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

async function queryContacts(
  ctx: ReferenceContext,
  filter: string,
  limit: number
): Promise<ContactReferenceRow[]> {
  const { data, error } = await ctx.supabase
    .from('contacts')
    .select('id, name, second_name, name_tag, classification')
    .eq('account_id', ctx.accountId)
    .is('merged_into_id', null)
    .is('archived_at', null)
    .or('chain_only.is.null,chain_only.eq.false')
    .or(filter)
    .order('updated_at', { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return (data ?? []) as ContactReferenceRow[];
}

function uniqueRows(rows: ContactReferenceRow[][]): ContactReferenceRow[] {
  const seen = new Map<string, ContactReferenceRow>();
  for (const row of rows.flat()) seen.set(row.id, row);
  return [...seen.values()];
}

async function scoreContacts(ctx: ReferenceContext, message: string) {
  const words = contactNameWords(message);
  if (!words.length) return [];
  const exact = uniqueRows(
    await Promise.all(
      words.map((word) =>
        queryContacts(ctx, contactNameFilter([word])!, CONTACT_WORD_LIMIT)
      )
    )
  );
  const scored = scoreContactReferences(message, exact);
  if (scored.length) return scored;
  const loose = await queryContacts(
    ctx,
    contactNameFilter(words, LOOSE_STEM)!,
    CONTACT_LOOSE_LIMIT
  );
  return scoreContactReferences(message, loose);
}

export async function findRecordReference(
  ctx: ReferenceContext,
  message: string
): Promise<RecordReferenceMatch> {
  if (!referenceWords(message).length) return { kind: 'none' };
  const intent = recordIntent(message);
  const [properties, contacts] = await Promise.all([
    intent === 'contact' ? [] : loadProperties(ctx),
    intent === 'property' ? [] : scoreContacts(ctx, message),
  ]);
  return pickRecordReference([
    ...scorePropertyReferences(message, properties),
    ...contacts,
  ]);
}
