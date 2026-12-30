import { greetingName } from '../contacts/greeting-name';
import {
  BROADCAST_UPDATE_TEMPLATE_NAME,
  singleLineMessage,
} from './carrier-template';

/** Stands where the person's name goes until the chat is opened. */
export const FOLLOW_UP_NAME = '{{name}}';
export const FOLLOW_UP_MESSAGE_MAX = 1500;

/** The first `max` characters, never ending in half an emoji. */
export function cutText(text: string, max: number): string {
  return text.slice(0, max).replace(/[\uD800-\uDBFF]$/, '');
}

/** The message within its limit, never ending in part of the name's place. */
export function limitFollowUp(message: string): string {
  const text = message.trim();
  if (text.length <= FOLLOW_UP_MESSAGE_MAX) return text;
  return cutText(text, FOLLOW_UP_MESSAGE_MAX)
    .replace(/\{\{?[a-z]*\}?$/, '')
    .trimEnd();
}

interface StoredVariable {
  type?: unknown;
  value?: unknown;
}

/**
 * What a broadcast said, to be sent on by hand. A hand-written broadcast is
 * its own message; any other is its template's text with the fixed values in
 * place. Null when a value was worked out per person at send time, because
 * the text cannot be rebuilt then.
 */
export function broadcastFollowUpMessage(
  broadcast: {
    template_name: string;
    template_variables: Record<string, StoredVariable> | null;
  },
  templateBody: string | null
): string | null {
  const variables = broadcast.template_variables ?? {};
  if (broadcast.template_name === BROADCAST_UPDATE_TEMPLATE_NAME) {
    const written = variables['3'];
    return typeof written?.value === 'string' && written.value.trim()
      ? singleLineMessage(written.value)
      : null;
  }
  if (!templateBody?.trim()) return null;
  let whole = true;
  const text = templateBody.replace(/\{\{(\d+)\}\}/g, (_, key: string) => {
    const variable = variables[key];
    if (variable?.type === 'static' && typeof variable.value === 'string') {
      return variable.value;
    }
    if (variable?.type === 'field' && variable.value === 'name') {
      return FOLLOW_UP_NAME;
    }
    whole = false;
    return '';
  });
  return whole ? limitFollowUp(text) : null;
}

/** The message with the person's name where the broadcast had it. */
export function namedFollowUp(message: string, name: string | null): string {
  return message.replaceAll(
    FOLLOW_UP_NAME,
    () => greetingName(name) || 'there'
  );
}

export function personalFollowUpText(input: {
  name: string | null;
  sender: string;
  message: string;
  link: string | null;
}): string {
  const first = greetingName(input.name);
  const greets = input.message.includes(FOLLOW_UP_NAME);
  const greeting = `${first ? `Hi ${first}` : 'Hello'}, this is ${input.sender}.`;
  return [
    ...(greets ? [] : [greeting]),
    namedFollowUp(input.message, input.name).trim(),
    ...(input.link ? [`📸 Photos and full details:\n${input.link}`] : []),
  ].join('\n\n');
}

export interface UndeliveredRow {
  error_message: string | null;
  retry_after: string | null;
  status?: string | null;
  /** The contact, for the marketing pause Meta's last refusal left on it. */
  contact?: PausedContact | PausedContact[] | null;
}

interface PausedContact {
  whatsapp_marketing_suppressed_until: string | null;
}

export type UndeliveredBlock = 'stop' | 'number' | 'limit' | 'unknown';

const MARKETING_LIMIT = /marketing (?:messages|templates)|131049|130472/i;
const RATE_LIMIT = /130429|131056|rate limit|too many requests/i;
const UNEXPLAINED =
  /^(?:unknown error|delivery failed|whatsapp could not deliver this message\.?)?$/i;

function limitEnd(until: Date): string {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  }).format(until);
}

export function marketingLimitReason(until: Date | undefined): string {
  return until
    ? `WhatsApp marketing limit until ${limitEnd(until)}`
    : 'WhatsApp marketing limit';
}

/** What to tell a member before they message a paused contact themselves. */
export function marketingPauseWarning(
  suppressedUntil: string | null | undefined,
  now: Date = new Date()
): string | null {
  const until = suppressedUntil ? new Date(suppressedUntil) : null;
  if (!until || !(until > now)) return null;
  return `WhatsApp is limiting marketing messages to them from your business number until ${limitEnd(until)}. You can still message them yourself, but only if they are expecting it: people who do not want a message can block or report your number.`;
}

const MARKETING_PAUSE_WARNING =
  'WhatsApp held back this marketing message to them from your business number. You can still message them yourself, but only if they are expecting it: people who do not want a message can block or report your number.';

/**
 * Why a broadcast message did not arrive, in words a member can act on.
 * `warning` is a marketing cap on the person: the member may still write to
 * them one at a time, as when sharing a listing, after reading it.
 * `limit` is a rate limit on the business number, which retries by itself,
 * so a personal message would reach them twice. `unknown` gets no chat
 * either, because nothing says why the message was refused.
 */
export function undeliveredReason(
  row: UndeliveredRow,
  now: Date = new Date()
): { reason: string; blocked?: UndeliveredBlock; warning?: string } {
  const error = row.error_message?.replace(/\s+/g, ' ').trim() ?? '';
  if (/opted out|stop alerts/i.test(error)) {
    return { reason: 'Asked to stop messages', blocked: 'stop' };
  }
  if (/undeliverable|131026|not a (?:valid )?whatsapp|no phone/i.test(error)) {
    return {
      reason: 'WhatsApp cannot reach this number',
      blocked: 'number',
    };
  }
  if (row.status === 'rate_limited') {
    return {
      reason: 'WhatsApp rate limit, the business number is retrying',
      blocked: 'limit',
    };
  }
  if (RATE_LIMIT.test(error)) {
    return { reason: 'WhatsApp rate limit', blocked: 'limit' };
  }
  const marketing = MARKETING_LIMIT.test(error);
  const contact = Array.isArray(row.contact) ? row.contact[0] : row.contact;
  const until = [
    marketing ? row.retry_after : null,
    contact?.whatsapp_marketing_suppressed_until,
  ]
    .flatMap((iso) => (iso ? [new Date(iso)] : []))
    .filter((date) => date > now)
    .sort((a, b) => b.getTime() - a.getTime())[0];
  if (marketing || until) {
    return {
      reason: marketingLimitReason(until),
      warning:
        marketingPauseWarning(until?.toISOString(), now) ??
        MARKETING_PAUSE_WARNING,
    };
  }
  if (UNEXPLAINED.test(error)) {
    return {
      reason: 'WhatsApp gave no reason it did not arrive',
      blocked: 'unknown',
    };
  }
  return { reason: error.slice(0, 120) };
}

export const FOLLOW_UP_LIMIT_REFUSAL =
  'WhatsApp is limiting how fast your business number sends, and it tries them again by itself. A message from you as well would reach them twice. Use Retry failed on the broadcast if it still has not arrived.';

export const FOLLOW_UP_UNEXPLAINED_REFUSAL =
  'WhatsApp gave no reason this did not arrive, so it is not safe to send it again from another number. Use Retry failed on the broadcast instead.';

export function personalFollowUpNote(
  broadcastName: string,
  maybeBoth = false
): string {
  const sent = `📱 Sent from personal WhatsApp: “${singleLineMessage(broadcastName) || 'a broadcast'}”`;
  return maybeBoth
    ? `${sent}. The business number was messaging them too, so they may have both.`
    : `${sent}, which WhatsApp did not deliver from the business number.`;
}

export const PERSONAL_SEND_LABEL = 'Send from personal WhatsApp';
export const PERSONAL_SEND_WRITE =
  'This broadcast said something different to each person, so write the message to send.';

export function personalSendLinkLabel(title: string): string {
  return `Add each person’s own link to ${title}`;
}

export const PERSONAL_FOLLOW_UP_LABEL = 'Sent from a personal WhatsApp';
