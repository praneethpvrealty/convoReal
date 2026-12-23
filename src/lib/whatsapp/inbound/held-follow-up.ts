import { addDays, endOfDay, isAfter } from 'date-fns';
import {
  isInboundVisitRequest,
  isAvailabilityConditionedRequest,
} from '@/lib/calendar/whatsapp-scheduler';
import { followUpCallStart } from '@/lib/journey/follow-up-call-start';
import { requestsHumanContact } from '@/lib/ai/lead-question';
import {
  isBuyerRequirementMessage,
  routeLeadMessage,
} from '@/lib/ai/lead-routing';
import {
  MAX_QUIET_DAYS,
  UNCOMMITTED_QUIET_DAYS,
  parseCheckBackDate,
} from '@/lib/journey/pitch-quiet';
import { isPropertyDisinterest } from '@/lib/whatsapp/property-disinterest';
import type { HeldThreadRow } from './held-replay';

/** What is left to do about a client's last message once the team has
 *  answered it: arrange the call they put off to a date, or run the
 *  message through the bot as if it had just arrived. */
export type HeldFollowUp =
  | { kind: 'call'; text: string; due: Date }
  | { kind: 'replay'; row: HeldThreadRow };

const CONTACT_VERB =
  '(?:contact|call|ring|phone|message|msg|text|ping|inform|update|confirm|revert|decide|discuss|plan|think|tell you|let (?:you|u) know|get back|come back|reach out|get in touch|talk|speak)';

const CLIENT_WILL = new RegExp(
  `(?:\\b(?:will|shall|let me|going to|gonna)|['’]ll)\\b[^?!]{0,40}?\\b${CONTACT_VERB}\\b|^\\s*(?:can )?(?:let (?:you|u) know|(?:call|contact|message|text|update|inform) (?:you|u))\\b`,
  'i'
);
const CLIENT_ASKS_US =
  /\b(?:call|contact|message|text|ping|remind|reach out to|get in touch with)\s+(?:me|us)\b|\b(?:check back|follow[- ]?up|(?:talk|speak) later)\b/i;
const CLIENT_WAITS =
  /\b(?:wait|need|give me|give us)\b[^?!]{0,20}\b(?:day|week|month|time)s?\b/i;
const BARE_DATE =
  /^(?:(?:yes|yeah|ok|okay|sure|maybe|may be|only)[,\s]+)?(?:next (?:week|month)|tomorrow|(?:after|in) (?:\w+ ){1,2}(?:day|week|month)s?|(?:on |by |this |next |coming )?(?:mon|tues|wednes|thurs|fri|satur|sun)day)(?:\s+(?:sir|madam|only|please|pls))?[.!\s]*$/i;
const CLIENT_OFFERS =
  /(?:\b(?:will|shall|can|let me)|['’]ll)\s+(?:send|share)\b/i;
const REFUSED =
  /\b(?:not|never|no need|don['’]?t|won['’]?t|can['’]?t|cannot|stop)\b/i;
const SAME_DAY =
  /\b(?:now|today|tonight|soon|shortly|morning|afternoon|evening|(?:a |few |\d+ ?)?(?:min|minute|hr|hour)s?)\b/i;

const WEEKDAY = /\b(sun|mon|tues|wednes|thurs|fri|satur)day\b/i;
const WEEKDAYS = ['sun', 'mon', 'tues', 'wednes', 'thurs', 'fri', 'satur'];

const AGENT_TOOK_IT_FORWARD =
  /\b(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day|today|tonight|\d{1,2}\s*(?:am|pm)|\d{1,2}[:.]\d{2}|i(?:['’]?ll| will)|we(?:['’]?ll| will)|call(?:ing)? you)\b/i;
const ACKNOWLEDGED = new Set(
  'ok okay k sure noted fine alright all right great good thanks thank you yes yeah got it understood no problem np'.split(
    ' '
  )
);
const COURTESY = new Set(
  'sir madam mam maam ma am mr mrs ms ji so much very well'.split(' ')
);

/** Nothing in the reply beyond an acknowledgement, a courtesy and the
 *  client's own name: any other word may be the agent acting on it. */
function onlyAcknowledged(text: string, clientName: string): boolean {
  const words = (value: string) =>
    value.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  const names = new Set(words(clientName));
  const said = words(text);
  return (
    said.every(
      (word) => ACKNOWLEDGED.has(word) || COURTESY.has(word) || names.has(word)
    ) &&
    (said.length === 0 || said.some((word) => ACKNOWLEDGED.has(word)))
  );
}

function defers(text: string): boolean {
  if (text.includes('?')) return false;
  if (BARE_DATE.test(text)) return true;
  return text
    .split(/[.,;\n]+|\bbut\b/i)
    .some(
      (clause) =>
        !REFUSED.test(clause) &&
        (CLIENT_WILL.test(clause) ||
          CLIENT_ASKS_US.test(clause) ||
          CLIENT_WAITS.test(clause))
    );
}

function namedWeekday(text: string, from: Date): Date | null {
  const match = text.match(WEEKDAY);
  if (!match) return null;
  const day = WEEKDAYS.indexOf(match[1].toLowerCase());
  return endOfDay(addDays(from, (day - from.getDay() + 7) % 7 || 7));
}

function followUpDate(text: string, saidAt: Date): Date | null {
  const named = parseCheckBackDate(text, saidAt) ?? namedWeekday(text, saidAt);
  if (named) return named;
  if (SAME_DAY.test(text) || CLIENT_ASKS_US.test(text)) return null;
  return endOfDay(addDays(saidAt, UNCOMMITTED_QUIET_DAYS));
}

export function heldFollowUp(
  rows: HeldThreadRow[],
  now: Date,
  clientName = ''
): HeldFollowUp | null {
  const ordered = [...rows].sort(
    (a, b) =>
      new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
  );
  const lastCustomer = ordered.findLastIndex(
    (row) => row.sender_type === 'customer'
  );
  if (lastCustomer < 0) return null;
  const row = ordered[lastCustomer];
  const text = (row.content_text ?? '').trim();
  if (row.content_type !== 'text' || !row.message_id || !text) return null;

  const answers = ordered.slice(lastCustomer + 1);
  const leftOpen =
    answers.length > 0 &&
    answers.every(
      (answer) =>
        answer.sender_type === 'agent' &&
        answer.content_type === 'text' &&
        !(answer.content_text ?? '').includes('?') &&
        !AGENT_TOOK_IT_FORWARD.test(answer.content_text ?? '') &&
        !parseCheckBackDate(answer.content_text, now)
    );
  if (!leftOpen) return null;

  const disinterest = isPropertyDisinterest(text);
  if (!disinterest && defers(text)) {
    const due = followUpDate(text, new Date(row.created_at));
    if (due) {
      return isAfter(followUpCallStart(due, text), now) &&
        !isAfter(due, addDays(now, MAX_QUIET_DAYS))
        ? { kind: 'call', text, due }
        : null;
    }
  }

  const unhandled =
    disinterest ||
    (isInboundVisitRequest(text) && !isAvailabilityConditionedRequest(text)) ||
    requestsHumanContact(text) ||
    routeLeadMessage(text) === 'more_listings' ||
    (routeLeadMessage(text) === 'photo_request' && !CLIENT_OFFERS.test(text)) ||
    isBuyerRequirementMessage(text);
  return unhandled &&
    answers.every((answer) =>
      onlyAcknowledged(answer.content_text ?? '', clientName)
    )
    ? { kind: 'replay', row }
    : null;
}
