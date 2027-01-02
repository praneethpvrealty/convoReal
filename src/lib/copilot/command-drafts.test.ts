import { describe, expect, it } from 'vitest';
import type { ParsedEventDraft } from '@/lib/calendar/event-parse';
import type { ResolvedEventDraft } from '@/lib/calendar/resolve-event-draft';
import {
  actionableEventDrafts,
  buildCommandProposal,
  buildEventCommandDraft,
  changeEventPayload,
  eventCommandDraft,
  readEventCommandPayload,
  suggestContacts,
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

describe('a calendar card that can be corrected', () => {
  const NOW = new Date('2026-12-18T06:00:00Z');
  const untimed = () =>
    buildEventCommandDraft(
      draft({ start_time: '2026-12-19T10:00', time_stated: false }),
      resolved({
        start_time: '2026-12-19T04:30:00.000Z',
        end_time: '2026-12-19T06:00:00.000Z',
      }),
      'Meet Ramesh on Saturday'
    );

  it('[CPL-055] says the time was not mentioned and names the hour on the button', () => {
    const built = untimed();
    const card = buildCommandProposal('id-1', built);
    expect(card.description).toMatch(/did not mention a time/);
    expect(card.confirmLabel).toMatch(/^Add at 10:00\s?am$/i);
    expect(built.fields.find(({ edit }) => edit === 'when')?.value).toContain(
      '(time not mentioned)'
    );
    expect(card).toMatchObject({
      event: { date: '2026-12-19', time: '10:00', timeAssumed: true },
    });
  });

  it('[CPL-055] knows a stated time from the default when the model does not say', () => {
    const at = (message: string, start = '2026-12-19T10:00') =>
      buildEventCommandDraft(draft({ start_time: start }), resolved(), message)
        .payload.time_assumed;
    expect(at('Meet Ramesh on Saturday')).toBe(true);
    expect(at('Meet Ramesh on Saturday at 10 am')).toBe(false);
    expect(at('Meet Ramesh Saturday morning')).toBe(false);
    expect(at('Meet Ramesh on Saturday', '2026-12-19T17:00')).toBe(false);
  });

  it('[CPL-055] a new time settles it and keeps the length; a new day does not', () => {
    const { payload } = untimed();
    const timed = changeEventPayload(payload, { time: '17:30' })!;
    expect(timed).toMatchObject({
      start_time: '2026-12-19T12:00:00.000Z',
      end_time: '2026-12-19T13:30:00.000Z',
      time_assumed: false,
    });
    expect(
      buildCommandProposal('id-1', eventCommandDraft(timed, NOW)).confirmLabel
    ).toBe('Add to calendar');
    const moved = changeEventPayload(payload, { date: '2026-12-21' })!;
    expect(moved).toMatchObject({
      start_time: '2026-12-21T04:30:00.000Z',
      time_assumed: true,
    });
    expect(
      changeEventPayload({ ...payload, start_time: null }, { time: '17:30' })
    ).toBeNull();
  });

  it('[CPL-055] warns when the start has already passed', () => {
    const past = changeEventPayload(untimed().payload, {
      date: '2026-12-01',
      time: '17:00',
    })!;
    expect(
      eventCommandDraft(past, NOW).fields.find(({ edit }) => edit === 'when')
        ?.value
    ).toContain('(already passed)');
  });

  const person = (id: string, name: string, over = {}) => ({
    id,
    name,
    phone: '+919800012345',
    last_inquired_property_id: null,
    name_tag: null,
    ...over,
  });

  it('[CPL-056] suggests the closest contacts without a full phone number', () => {
    const contacts = [
      person('1', 'Suresh Kumar'),
      person('2', 'Ramesh Rao', { name_tag: 'Investor' }),
      person('3', 'Ramesh Gowda'),
      person('4', 'Ramesh Merged', { is_merged: true }),
      person('5', 'Rameshh Shetty'),
      person('6', 'Anita'),
    ];
    expect(suggestContacts('Mr Ramesh', contacts)).toEqual([
      { id: '3', name: 'Ramesh Gowda', detail: 'Number ends 2345' },
      { id: '2', name: 'Ramesh Rao', detail: 'Investor' },
      { id: '5', name: 'Rameshh Shetty', detail: 'Number ends 2345' },
    ]);
    expect(suggestContacts('Zubin', contacts)).toEqual([]);
    expect(suggestContacts(null, contacts)).toEqual([]);
  });

  it('[CPL-056] offers suggestions only for a name that matched nobody', () => {
    const contacts = [person('3', 'Ramesh Gowda')];
    const card = (contact: ResolvedEventDraft['contact']) =>
      buildEventCommandDraft(draft(), resolved({ contact }), 'm', contacts)
        .payload;
    expect(card(null)).toMatchObject({
      unmatched_name: 'Ramesh',
      suggestions: [{ id: '3' }],
    });
    expect(card(resolved().contact)).toMatchObject({
      unmatched_name: null,
      suggestions: [],
    });
  });
});
