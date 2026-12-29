import { greetingName } from '../../contacts/greeting-name';
import type { LiveFollowUp, LiveResult } from './protocol';
import { liveTickedPeople, type LiveTickedPerson } from './ticks';

/** Going through the ticked people one chat at a time. */
export interface LiveFollowUpRun {
  people: LiveTickedPerson[];
  at: number;
  /** The chat of the person at hand was opened. */
  opened: boolean;
  sent: number;
  skipped: number;
}

export interface LiveFollowUpChat {
  url: string;
  /** Their own tracked link to the listing is in the message. */
  linked: boolean;
}

export function startLiveFollowUp(result: LiveResult): LiveFollowUpRun {
  return {
    people: liveTickedPeople(result),
    at: 0,
    opened: false,
    sent: 0,
    skipped: 0,
  };
}

export function liveFollowUpPerson(
  run: LiveFollowUpRun
): LiveTickedPerson | null {
  return run.people[run.at] ?? null;
}

export function openedLiveFollowUp(run: LiveFollowUpRun): LiveFollowUpRun {
  return { ...run, opened: true };
}

export function nextLiveFollowUp(
  run: LiveFollowUpRun,
  outcome: 'sent' | 'skipped'
): LiveFollowUpRun {
  return {
    ...run,
    at: run.at + 1,
    opened: false,
    [outcome]: run[outcome] + 1,
  };
}

function called(person: { name: string } | undefined): string {
  return person ? greetingName(person.name) || person.name : '';
}

/** The words on the step, so web and app say the same thing. */
export function liveFollowUpWords(run: LiveFollowUpRun): {
  position: string;
  primary: string;
  secondary: string;
} {
  const person = run.people[run.at];
  const next = run.people[run.at + 1];
  return {
    position: person ? `${run.at + 1} of ${run.people.length}` : 'Finished',
    primary: !run.opened
      ? `Open ${called(person)}’s chat`
      : next
        ? `Sent. Open ${called(next)}’s chat`
        : 'Sent. Finish',
    secondary: run.opened ? 'I did not send it' : 'Skip',
  };
}

export function liveFollowUpDone(run: LiveFollowUpRun): string {
  const sent = run.sent
    ? `${run.sent} sent from your WhatsApp`
    : 'Nothing was marked as sent';
  const skipped = run.skipped ? `, ${run.skipped} skipped` : '';
  const track = run.sent ? ' Opened links show in Pulse → Shared links.' : '';
  return `${sent}${skipped}.${track}`;
}

/** What the member settled on before starting. Null until there are words. */
export function settledFollowUp(
  followUp: LiveFollowUp,
  { written, withLink }: { written: string; withLink: boolean }
): LiveFollowUp | null {
  const message = followUp.message || written.trim();
  if (!message) return null;
  return {
    ...followUp,
    message,
    listing: withLink ? followUp.listing : undefined,
  };
}

export function liveFollowUpPath(followUp: LiveFollowUp): string {
  return `/api/broadcasts/${encodeURIComponent(followUp.broadcastId)}/personal`;
}

export function liveFollowUpBody(
  followUp: LiveFollowUp,
  contactId: string
): string {
  return JSON.stringify({
    contact_id: contactId,
    property_id: followUp.listing?.id ?? null,
    message: followUp.message,
  });
}

export function readLiveFollowUpChat(raw: unknown): LiveFollowUpChat | null {
  const data = (raw as { data?: { url?: unknown; linked?: unknown } } | null)
    ?.data;
  return typeof data?.url === 'string' &&
    /^https:\/\/wa\.me\/\d{8,15}\?text=/.test(data.url)
    ? { url: data.url, linked: data.linked === true }
    : null;
}

export const LIVE_FOLLOW_UP_START = 'Start in my WhatsApp';
export const LIVE_FOLLOW_UP_NOBODY = 'Tick who to message';
export const LIVE_FOLLOW_UP_HINT =
  'Press send in WhatsApp, then come back here for the next person.';
export const LIVE_FOLLOW_UP_NO_LINK_SENT =
  'This listing cannot be linked for them, so the message went without a link.';
export const LIVE_FOLLOW_UP_NOT_OPENED =
  'Their chat could not be opened. Try again, or skip them.';
export const LIVE_FOLLOW_UP_NOT_RECORDED =
  'That could not be recorded, so they stay on the list. Try again.';
