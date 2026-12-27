import type {
  EventTypeKey,
  ParsedEventDraft,
} from '@/lib/calendar/event-parse';
import type { ResolvedEventDraft } from '@/lib/calendar/resolve-event-draft';
import type { CopilotActionProposal } from './actions';
import {
  MAX_COMMAND_PROPOSALS,
  type CopilotCommandField,
  type CopilotCommandType,
} from './commands';

export interface EventCommandPayload {
  kind: 'appointment' | 'todo';
  title: string;
  event_type: EventTypeKey;
  start_time: string | null;
  end_time: string | null;
  contact_id: string | null;
  property_id: string | null;
  assigned_to: string | null;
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

export function buildEventCommandDraft(
  draft: ParsedEventDraft,
  resolved: ResolvedEventDraft,
  message: string
): EventCommandDraft {
  const kind =
    draft.intent === 'task' || !resolved.start_time ? 'todo' : 'appointment';
  const title = clip(draft.title, MAX_TITLE_CHARS) ?? 'Untitled';
  const location = clip(draft.location, MAX_FIELD_CHARS);
  const notes = clip(draft.notes, MAX_NOTES_CHARS);
  const payload: EventCommandPayload = {
    kind,
    title,
    event_type: draft.event_type,
    start_time: resolved.start_time,
    end_time: resolved.end_time,
    contact_id: resolved.contact?.id ?? null,
    property_id: resolved.property?.id ?? null,
    assigned_to: resolved.assignee?.user_id ?? null,
    location,
    priority: draft.priority,
    notes,
    transcript: message,
  };

  const fields: CopilotCommandField[] = [{ label: 'What', value: title }];
  if (kind === 'appointment') {
    fields.push({ label: 'Type', value: EVENT_TYPE_LABEL[draft.event_type] });
  }
  if (resolved.start_time) {
    fields.push({
      label: kind === 'todo' ? 'Due' : 'When',
      value: formatCommandTime(resolved.start_time),
    });
  }
  const contactName = clip(resolved.contact?.name, MAX_FIELD_CHARS);
  const spokenContact = clip(draft.contact_name, MAX_FIELD_CHARS);
  if (contactName) {
    fields.push({ label: 'With', value: contactName });
  } else if (spokenContact) {
    fields.push({
      label: 'With',
      value: `${spokenContact} (not found in Contacts, so not linked)`,
    });
  }
  const propertyTitle = clip(resolved.property?.title, MAX_FIELD_CHARS);
  if (propertyTitle) fields.push({ label: 'Property', value: propertyTitle });
  const assignee = clip(resolved.assignee?.full_name, MAX_FIELD_CHARS);
  if (assignee) fields.push({ label: 'Assigned to', value: assignee });
  if (location) fields.push({ label: 'Where', value: location });
  if (kind === 'todo' && draft.priority !== 'medium') {
    fields.push({
      label: 'Priority',
      value: draft.priority === 'high' ? 'High' : 'Low',
    });
  }
  if (notes) fields.push({ label: 'Notes', value: notes });

  return {
    type: kind === 'appointment' ? 'create_event' : 'create_task',
    payload,
    fields,
  };
}

export function buildCommandProposal(
  id: string,
  draft: EventCommandDraft
): CopilotActionProposal {
  if (draft.type === 'create_event') {
    return {
      id,
      type: 'create_event',
      title: `Add this ${EVENT_TYPE_LABEL[draft.payload.event_type].toLowerCase()} to the calendar?`,
      description: 'Nothing is saved until you confirm.',
      confirmLabel: 'Add to calendar',
      fields: draft.fields,
    };
  }
  return {
    id,
    type: 'create_task',
    title: 'Add this to-do?',
    description: 'Nothing is saved until you confirm.',
    confirmLabel: 'Add to-do',
    fields: draft.fields,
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
  return {
    kind: p.kind,
    title: p.title,
    event_type: (p.event_type ?? 'other') as EventTypeKey,
    start_time: typeof p.start_time === 'string' ? p.start_time : null,
    end_time: typeof p.end_time === 'string' ? p.end_time : null,
    contact_id: typeof p.contact_id === 'string' ? p.contact_id : null,
    property_id: typeof p.property_id === 'string' ? p.property_id : null,
    assigned_to: typeof p.assigned_to === 'string' ? p.assigned_to : null,
    location: typeof p.location === 'string' ? p.location : null,
    priority:
      p.priority === 'low' || p.priority === 'high' ? p.priority : 'medium',
    notes: typeof p.notes === 'string' ? p.notes : null,
    transcript: typeof p.transcript === 'string' ? p.transcript : '',
  };
}
