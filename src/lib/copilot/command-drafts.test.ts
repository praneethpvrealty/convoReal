import { describe, expect, it } from 'vitest';
import type { ParsedEventDraft } from '@/lib/calendar/event-parse';
import type { ResolvedEventDraft } from '@/lib/calendar/resolve-event-draft';
import {
  actionableEventDrafts,
  buildCommandProposal,
  buildEventCommandDraft,
  readEventCommandPayload,
} from './command-drafts';

function draft(overrides: Partial<ParsedEventDraft> = {}): ParsedEventDraft {
  return {
    intent: 'schedule',
    title: 'Site visit with Ramesh',
    event_type: 'site_visit',
    start_time: '2026-12-19T17:00',
    end_time: null,
    duration_minutes: null,
    contact_name: 'Ramesh',
    counterparty_name: null,
    service_provider_role: null,
    property_hint: 'HSR flat',
    assignee_name: null,
    recipient_name: null,
    location: 'HSR Layout',
    priority: 'medium',
    notes: null,
    transcript: null,
    day_of_week: null,
    ...overrides,
  };
}

function resolved(
  overrides: Partial<ResolvedEventDraft> = {}
): ResolvedEventDraft {
  return {
    start_time: '2026-12-19T11:30:00.000Z',
    end_time: '2026-12-19T12:30:00.000Z',
    contact: {
      id: 'contact-1',
      name: 'Ramesh Kumar',
      phone: '919812345610',
      name_tag: null,
    },
    property: { id: 'property-1', title: '3 BHK in HSR Layout' },
    assignee: null,
    ...overrides,
  };
}

describe('buildEventCommandDraft', () => {
  it('[CPL-008] shows every field that will be saved, in IST', () => {
    const built = buildEventCommandDraft(draft(), resolved(), 'the message');
    expect(built.type).toBe('create_event');
    expect(built.payload).toMatchObject({
      kind: 'appointment',
      title: 'Site visit with Ramesh',
      contact_id: 'contact-1',
      property_id: 'property-1',
      start_time: '2026-12-19T11:30:00.000Z',
      transcript: 'the message',
    });
    const byLabel = Object.fromEntries(
      built.fields.map((field) => [field.label, field.value])
    );
    expect(byLabel.What).toBe('Site visit with Ramesh');
    expect(byLabel.Type).toBe('Site visit');
    expect(byLabel.When).toMatch(/19 Dec.*5:00\s?pm/i);
    expect(byLabel.With).toBe('Ramesh Kumar');
    expect(byLabel.Property).toBe('3 BHK in HSR Layout');
    expect(byLabel.Where).toBe('HSR Layout');
  });

  it('[CPL-008] never puts a phone number on the card', () => {
    const built = buildEventCommandDraft(draft(), resolved(), 'm');
    expect(JSON.stringify(built.fields)).not.toContain('919812345610');
    expect(JSON.stringify(built.payload)).not.toContain('919812345610');
  });

  it('says so when the named person is not a contact', () => {
    const built = buildEventCommandDraft(
      draft(),
      resolved({ contact: null }),
      'm'
    );
    expect(built.payload.contact_id).toBeNull();
    expect(built.fields.find((field) => field.label === 'With')?.value).toBe(
      'Ramesh (not found in Contacts, so not linked)'
    );
  });

  it('turns a task, or anything without a time, into a to-do', () => {
    const task = buildEventCommandDraft(
      draft({ intent: 'task', title: 'Carry the keys', priority: 'high' }),
      resolved({ contact: null, property: null }),
      'm'
    );
    expect(task.type).toBe('create_task');
    expect(task.fields.map((field) => field.label)).toEqual([
      'What',
      'Due',
      'With',
      'Where',
      'Priority',
    ]);
    const untimed = buildEventCommandDraft(
      draft(),
      resolved({ start_time: null, end_time: null }),
      'm'
    );
    expect(untimed.type).toBe('create_task');
    expect(untimed.payload.kind).toBe('todo');
  });

  it('builds a confirmable proposal for each kind', () => {
    const event = buildCommandProposal(
      'id-1',
      buildEventCommandDraft(draft(), resolved(), 'm')
    );
    expect(event).toMatchObject({
      id: 'id-1',
      type: 'create_event',
      confirmLabel: 'Add to calendar',
    });
    expect(event.title).toBe('Add this site visit to the calendar?');
    const todo = buildCommandProposal(
      'id-2',
      buildEventCommandDraft(draft({ intent: 'task' }), resolved(), 'm')
    );
    expect(todo).toMatchObject({
      type: 'create_task',
      confirmLabel: 'Add to-do',
    });
  });
});

describe('actionableEventDrafts', () => {
  it('drops empty requests, keeps a notify as a to-do and caps the cards', () => {
    const drafts = actionableEventDrafts([
      draft({ intent: 'none' }),
      draft({ intent: 'notify', title: 'Tell Sharan the visit is off' }),
      draft({ title: 'A' }),
      draft({ title: 'B' }),
      draft({ title: 'C' }),
    ]);
    expect(drafts).toHaveLength(3);
    expect(drafts[0].intent).toBe('task');
  });
});

describe('readEventCommandPayload', () => {
  it('round-trips a stored payload and rejects a malformed one', () => {
    const built = buildEventCommandDraft(draft(), resolved(), 'm');
    expect(readEventCommandPayload(built.payload)).toEqual(built.payload);
    expect(readEventCommandPayload(null)).toBeNull();
    expect(
      readEventCommandPayload({ kind: 'appointment', title: 'x' })
    ).toBeNull();
    expect(readEventCommandPayload({ kind: 'deal', title: 'x' })).toBeNull();
  });
});
