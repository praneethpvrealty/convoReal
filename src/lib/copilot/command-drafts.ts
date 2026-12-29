import {
  istLocalToUtcIso,
  type EventTypeKey,
  type ParsedEventDraft,
} from '@/lib/calendar/event-parse';
import { movedEventEnd, startsInPast } from '@/lib/calendar/event-timing';
import type {
  EventDraftDirectory,
  ResolvedEventDraft,
} from '@/lib/calendar/resolve-event-draft';
import type { CopilotActionProposal } from './actions';
import {
  MAX_COMMAND_PROPOSALS,
  type CopilotCommandField,
  type CopilotCommandType,
  type CopilotContactSuggestion,
  type CopilotEventCard,
  type CopilotEventCardChanges,
} from './commands';
import { wordsMatch } from './record-reference';

export interface EventCommandPayload {
  kind: 'appointment' | 'todo';
  title: string;
  event_type: EventTypeKey;
  start_time: string | null;
  time_assumed: boolean;
  end_time: string | null;
  contact_id: string | null;
  contact_name: string | null;
  unmatched_name: string | null;
  suggestions: CopilotContactSuggestion[];
  property_id: string | null;
  property_title: string | null;
  assigned_to: string | null;
  assignee_name: string | null;
  location: string | null;
  priority: 'low' | 'medium' | 'high';
  notes: string | null;
  transcript: string;
}

export interface EventCommandDraft {
  type: CopilotCommandType;
  payload: EventCommandPayload;
  fields: CopilotCommandField[];
}

const EVENT_TYPE_LABEL: Record<EventTypeKey, string> = {
  site_visit: 'Site visit',
  call: 'Call',
  follow_up: 'Follow-up',
  document: 'Document work',
  meeting: 'Meeting',
  other: 'Event',
};

const MAX_TITLE_CHARS = 160;
const MAX_NOTES_CHARS = 600;
const MAX_FIELD_CHARS = 120;
const MAX_SUGGESTIONS = 3;

function clip(value: string | null | undefined, max: number): string | null {
  const text = (value ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return null;
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export function formatCommandTime(iso: string): string {
  return new Date(iso).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

export function actionableEventDrafts(
  drafts: ParsedEventDraft[]
): ParsedEventDraft[] {
  return drafts
    .filter((draft) => draft.intent !== 'none' && clip(draft.title, 1))
    .map((draft) =>
      draft.intent === 'notify' ? { ...draft, intent: 'task' as const } : draft
    )
    .slice(0, MAX_COMMAND_PROPOSALS);
}

const TEN_OCLOCK =
  /\b10(?:[:.]00)?\s*(?:a\.?m|o['’]?clock|baje)|\bat\s+10\b|\b(?:morning|subah)\b/i;

/** Whether the hour is the parser's default rather than what was said. */
function assumesTime(draft: ParsedEventDraft, message: string): boolean {
  if (!draft.start_time) return false;
  if (draft.time_stated != null) return !draft.time_stated;
  return /[T ]10:00/.test(draft.start_time) && !TEN_OCLOCK.test(message);
}

const TITLES = new Set(['mr', 'mrs', 'ms', 'dr', 'sir', 'madam', 'ji']);
const nameWords = (name: string) =>
  name
    .toLowerCase()
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter((word) => word.length >= 2 && !TITLES.has(word));

/** The contacts closest to a name that matched nobody, or more than one. */
export function suggestContacts(
  name: string | null,
  contacts: EventDraftDirectory['contacts']
): CopilotContactSuggestion[] {
  const spoken = nameWords(name ?? '');
  if (!spoken.length) return [];
  const score = (word: string, stored: string) =>
    word === stored
      ? 3
      : Math.min(word.length, stored.length) >= 3 &&
          (stored.startsWith(word) || word.startsWith(stored))
        ? 2
        : wordsMatch(word, stored)
          ? 1
          : 0;
  return contacts
    .flatMap((contact) => {
      if (contact.is_merged || !contact.name) return [];
      const stored = nameWords(contact.name);
      const total = spoken.reduce(
        (sum, word) => sum + Math.max(0, ...stored.map((w) => score(word, w))),
        0
      );
      return total ? [{ contact, name: contact.name, total }] : [];
    })
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name))
    .slice(0, MAX_SUGGESTIONS)
    .map(({ contact, name: label }) => {
      const digits = (contact.phone ?? '').replace(/\D/g, '').slice(-4);
      const detail =
        contact.name_tag?.trim() || (digits && `Number ends ${digits}`);
      return { id: contact.id, name: label, ...(detail ? { detail } : {}) };
    });
}

export function buildEventCommandDraft(
  draft: ParsedEventDraft,
  resolved: ResolvedEventDraft,
  message: string,
  contacts: EventDraftDirectory['contacts'] = []
): EventCommandDraft {
  const kind =
    draft.intent === 'task' || !resolved.start_time ? 'todo' : 'appointment';
  const title = clip(draft.title, MAX_TITLE_CHARS) ?? 'Untitled';
  const location = clip(draft.location, MAX_FIELD_CHARS);
  const notes = clip(draft.notes, MAX_NOTES_CHARS);
  const contactName = clip(resolved.contact?.name, MAX_FIELD_CHARS);
  const unmatchedName = resolved.contact
    ? null
    : clip(draft.contact_name, MAX_FIELD_CHARS);
  const payload: EventCommandPayload = {
    kind,
    title,
    event_type: draft.event_type,
    start_time: resolved.start_time,
    time_assumed: assumesTime(draft, message),
    end_time: resolved.end_time,
    contact_id: resolved.contact?.id ?? null,
    contact_name: contactName,
    unmatched_name: unmatchedName,
    suggestions: suggestContacts(unmatchedName, contacts),
    property_id: resolved.property?.id ?? null,
    property_title: clip(resolved.property?.title, MAX_FIELD_CHARS),
    assigned_to: resolved.assignee?.user_id ?? null,
    assignee_name: clip(resolved.assignee?.full_name, MAX_FIELD_CHARS),
    location,
    priority: draft.priority,
    notes,
    transcript: message,
  };
  return eventCommandDraft(payload);
}

/** The card for a stored payload, so an edited card reads like a new one. */
export function eventCommandDraft(
  payload: EventCommandPayload,
  now: Date = new Date()
): EventCommandDraft {
  const { kind } = payload;
  const fields: CopilotCommandField[] = [
    { label: 'What', value: payload.title, edit: 'title' },
  ];
  if (kind === 'appointment') {
    fields.push({ label: 'Type', value: EVENT_TYPE_LABEL[payload.event_type] });
  }
  if (payload.start_time) {
    const note = payload.time_assumed
      ? ' (time not mentioned)'
      : startsInPast(new Date(payload.start_time), now)
        ? ' (already passed)'
        : '';
    fields.push({
      label: kind === 'todo' ? 'Due' : 'When',
      value: `${formatCommandTime(payload.start_time)}${note}`,
      edit: 'when',
    });
  }
  if (payload.contact_name) {
    fields.push({ label: 'With', value: payload.contact_name, edit: 'person' });
  } else if (payload.unmatched_name) {
    fields.push({
      label: 'With',
      value: `${payload.unmatched_name} (not found in Contacts, so not linked)`,
      edit: 'person',
    });
  }
  if (payload.property_title) {
    fields.push({ label: 'Property', value: payload.property_title });
  }
  if (payload.assignee_name) {
    fields.push({ label: 'Assigned to', value: payload.assignee_name });
  }
  if (payload.location) {
    fields.push({ label: 'Where', value: payload.location, edit: 'place' });
  }
  if (kind === 'todo' && payload.priority !== 'medium') {
    fields.push({
      label: 'Priority',
      value: payload.priority === 'high' ? 'High' : 'Low',
    });
  }
  if (payload.notes) fields.push({ label: 'Notes', value: payload.notes });

  return {
    type: kind === 'appointment' ? 'create_event' : 'create_task',
    payload,
    fields,
  };
}

function istWallClock(iso: string): { date: string; time: string } {
  const local = new Date(+new Date(iso) + 330 * 60_000).toISOString();
  return { date: local.slice(0, 10), time: local.slice(11, 16) };
}

/** Applies a member's changes. A new day keeps the time, and stays marked as
 *  assumed until a time is picked; a new start keeps the length. */
export function changeEventPayload(
  payload: EventCommandPayload,
  changes: CopilotEventCardChanges,
  contact: { id: string; name: string } | null = null
): EventCommandPayload | null {
  const next = { ...payload };
  if (changes.title !== undefined) next.title = changes.title;
  if (changes.location !== undefined) next.location = changes.location;
  if (changes.contactId !== undefined) {
    next.contact_id = contact?.id ?? null;
    next.contact_name = contact?.name ?? null;
    next.unmatched_name = null;
    next.suggestions = [];
  }
  if (changes.date !== undefined || changes.time !== undefined) {
    const held = payload.start_time ? istWallClock(payload.start_time) : null;
    const date = changes.date ?? held?.date;
    if (!date) return null;
    const start = istLocalToUtcIso(
      `${date}T${changes.time ?? held?.time ?? '10:00'}`
    );
    if (!start) return null;
    next.start_time = start;
    next.time_assumed =
      changes.time === undefined && (payload.time_assumed || !held);
    next.end_time = movedEventEnd(
      payload.start_time ?? start,
      payload.end_time,
      new Date(start)
    ).toISOString();
  }
  return next;
}

export function buildCommandProposal(
  id: string,
  draft: EventCommandDraft
): CopilotActionProposal {
  const { payload } = draft;
  const start = payload.start_time ? istWallClock(payload.start_time) : null;
  const event: CopilotEventCard = {
    title: payload.title,
    date: start?.date ?? null,
    time: start?.time ?? null,
    timeAssumed: payload.time_assumed,
    contactId: payload.contact_id,
    unmatchedName: payload.unmatched_name,
    suggestions: payload.suggestions,
    location: payload.location,
  };
  if (draft.type === 'create_event') {
    const clock =
      payload.time_assumed && payload.start_time
        ? new Date(payload.start_time).toLocaleTimeString('en-IN', {
            timeZone: 'Asia/Kolkata',
            hour: 'numeric',
            minute: '2-digit',
            hour12: true,
          })
        : null;
    return {
      id,
      type: 'create_event',
      title: `Add this ${EVENT_TYPE_LABEL[draft.payload.event_type].toLowerCase()} to the calendar?`,
      description: clock
        ? `You did not mention a time. Pick one, or add it at ${clock}.`
        : 'Nothing is saved until you confirm.',
      confirmLabel: clock ? `Add at ${clock}` : 'Add to calendar',
      fields: draft.fields,
      event,
    };
  }
  return {
    id,
    type: 'create_task',
    title: 'Add this to-do?',
    description: 'Nothing is saved until you confirm.',
    confirmLabel: 'Add to-do',
    fields: draft.fields,
    event,
  };
}

export function readEventCommandPayload(
  raw: unknown
): EventCommandPayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Partial<EventCommandPayload>;
  if (p.kind !== 'appointment' && p.kind !== 'todo') return null;
  if (typeof p.title !== 'string' || !p.title) return null;
  if (p.kind === 'appointment' && typeof p.start_time !== 'string') return null;
  const text = (value: unknown) => (typeof value === 'string' ? value : null);
  return {
    kind: p.kind,
    title: p.title,
    event_type: (p.event_type ?? 'other') as EventTypeKey,
    start_time: typeof p.start_time === 'string' ? p.start_time : null,
    time_assumed: p.time_assumed === true,
    end_time: typeof p.end_time === 'string' ? p.end_time : null,
    contact_id: typeof p.contact_id === 'string' ? p.contact_id : null,
    contact_name: text(p.contact_name),
    unmatched_name: text(p.unmatched_name),
    suggestions: Array.isArray(p.suggestions) ? p.suggestions : [],
    property_id: typeof p.property_id === 'string' ? p.property_id : null,
    property_title: text(p.property_title),
    assigned_to: typeof p.assigned_to === 'string' ? p.assigned_to : null,
    assignee_name: text(p.assignee_name),
    location: typeof p.location === 'string' ? p.location : null,
    priority:
      p.priority === 'low' || p.priority === 'high' ? p.priority : 'medium',
    notes: typeof p.notes === 'string' ? p.notes : null,
    transcript: typeof p.transcript === 'string' ? p.transcript : '',
  };
}
