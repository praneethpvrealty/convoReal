import type { SupabaseClient } from '@supabase/supabase-js';
import { autoLinkContactProperty } from '@/lib/calendar/auto-link';
import {
  istLocalToUtcIso,
  resolveByName,
  type ParsedEventDraft,
} from '@/lib/calendar/event-parse';

export interface EventDraftMember {
  user_id: string;
  full_name: string | null;
}

export interface EventDraftDirectory {
  members: EventDraftMember[];
  contacts: {
    id: string;
    name: string | null;
    phone: string | null;
    last_inquired_property_id: string | null;
    name_tag: string | null;
    is_merged?: boolean | null;
  }[];
  properties: {
    id: string;
    title: string | null;
    property_code: string | null;
    location: string | null;
    sublocality: string | null;
  }[];
}

export interface ResolvedEventDraft {
  start_time: string | null;
  end_time: string | null;
  contact: {
    id: string;
    name: string | null;
    phone: string | null;
    name_tag: string | null;
  } | null;
  property: { id: string; title: string | null } | null;
  assignee: { user_id: string; full_name: string | null } | null;
}

export async function loadEventDraftMembers(
  supabase: SupabaseClient,
  accountId: string
): Promise<EventDraftMember[]> {
  const { data } = await supabase
    .from('profiles')
    .select('user_id, full_name')
    .eq('account_id', accountId);
  return (data || []) as EventDraftMember[];
}

export async function loadEventDraftDirectory(
  supabase: SupabaseClient,
  accountId: string,
  members: EventDraftMember[]
): Promise<EventDraftDirectory> {
  const [{ data: contacts }, { data: properties }] = await Promise.all([
    supabase
      .from('contacts')
      .select('id, name, phone, last_inquired_property_id, name_tag, is_merged')
      .eq('account_id', accountId),
    supabase
      .from('properties')
      .select('id, title, property_code, location, sublocality')
      .eq('account_id', accountId),
  ]);
  return {
    members,
    contacts: (contacts || []) as EventDraftDirectory['contacts'],
    properties: (properties || []) as EventDraftDirectory['properties'],
  };
}

export function resolveEventDraft(
  draft: ParsedEventDraft,
  directory: EventDraftDirectory,
  options: { keepUnmatchedNames?: boolean } = {}
): ResolvedEventDraft {
  const namedContact = resolveByName(
    draft.contact_name,
    directory.contacts,
    (c) => c.name || ''
  );
  const namedProperty = resolveByName(
    draft.property_hint,
    directory.properties,
    (p) =>
      `${p.property_code || ''} ${p.title || ''} ${p.location || ''} ${p.sublocality || ''}`
  );
  const linked = autoLinkContactProperty(
    namedContact,
    namedProperty,
    directory.contacts,
    directory.properties
  );
  const strict = options.keepUnmatchedNames === true;
  const contact =
    strict && draft.contact_name?.trim() ? namedContact : linked.contact;
  const property =
    strict && draft.property_hint?.trim() ? namedProperty : linked.property;
  const assignee = resolveByName(
    draft.assignee_name,
    directory.members.map((m) => ({ id: m.user_id, full_name: m.full_name })),
    (m) => m.full_name || ''
  );

  const startIso = istLocalToUtcIso(draft.start_time);
  let endIso = istLocalToUtcIso(draft.end_time);
  if (startIso && !endIso) {
    const mins = draft.duration_minutes || 60;
    endIso = new Date(
      new Date(startIso).getTime() + mins * 60 * 1000
    ).toISOString();
  }

  return {
    start_time: startIso,
    end_time: endIso,
    contact: contact
      ? {
          id: contact.id,
          name: contact.name,
          phone: contact.phone,
          name_tag: contact.name_tag,
        }
      : null,
    property: property ? { id: property.id, title: property.title } : null,
    assignee: assignee
      ? { user_id: assignee.id, full_name: assignee.full_name }
      : null,
  };
}
