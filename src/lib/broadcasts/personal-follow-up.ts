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
}

/** Why a broadcast message did not arrive, in words a member can act on. */
export function undeliveredReason(
  row: UndeliveredRow,
  now: Date = new Date()
): { reason: string; blocked?: 'stop' | 'number' } {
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
  if (/marketing (?:messages|templates)|131049|130472/i.test(error)) {
    const until = row.retry_after ? new Date(row.retry_after) : null;
    return {
      reason:
        until && until > now
          ? `WhatsApp marketing limit until ${new Intl.DateTimeFormat('en-IN', {
              timeZone: 'Asia/Kolkata',
              day: 'numeric',
              month: 'short',
              hour: 'numeric',
              minute: '2-digit',
            }).format(until)}`
          : 'WhatsApp marketing limit',
    };
  }
  return { reason: error ? error.slice(0, 120) : 'Did not arrive' };
}

export function personalFollowUpNote(
  broadcastName: string,
  maybeBoth = false
): string {
  const sent = `📱 Sent from personal WhatsApp: “${singleLineMessage(broadcastName) || 'a broadcast'}”`;
  return maybeBoth
    ? `${sent}. The business number was messaging them too, so they may have both.`
    : `${sent}, which WhatsApp did not deliver from the business number.`;
}

export const PERSONAL_FOLLOW_UP_LABEL = 'Sent from a personal WhatsApp';
