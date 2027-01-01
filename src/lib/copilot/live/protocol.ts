export const LIVE_MAX_MESSAGE_CHARS = 500;

export interface LiveResultItem {
  label: string;
  subtitle?: string;
  navigateTo?: string;
  /** The record behind the row, so a follow-up can act on it. */
  ref?: { entity: string; id: string };
  /** The person can be ticked in or out; the value is where they stand. */
  tick?: boolean;
  /** Read before this person is messaged from the member's own WhatsApp. */
  warning?: string;
}

export interface LiveResultGroup {
  heading?: string;
  items: LiveResultItem[];
  /** Records that matched, when more matched than are listed. */
  total?: number;
  /** The read that produced the list, repeated to the model on a follow-up. */
  source?: string;
  /** The screen that lists the rest. */
  seeAll?: { navigateTo: string; label: string };
}

/** The result the member is looking at when they ask a follow-up. */
export interface LiveScreenGroup {
  entity: string;
  ids: string[];
  heading?: string;
  source?: string;
  total?: number;
}

/** A broadcast prepared for review. Nothing is sent from the card. */
export interface LiveBroadcast {
  name: string;
  message: string;
  contactIds: string[];
}

/** What a broadcast could not deliver, sent on from the member's own
 *  WhatsApp, one chat at a time. The ticked rows are the people. */
export interface LiveFollowUp {
  broadcastId: string;
  name: string;
  /** May hold FOLLOW_UP_NAME where the person's name belongs. */
  message: string;
  listing?: { id: string; title: string };
}

/** The app's own Share screen, opened with the listing and people picked, or
 *  another screen that does the sending. */
export interface LiveShare {
  navigateTo: string;
  /** The screen's name, when it is not Share. */
  screen?: string;
  /** The member asked for the greeting to be made, so the screen starts
   *  composing at once. Only the fresh result does this, never a saved one. */
  compose?: boolean;
}

export function liveShareScreen(share: LiveShare): string {
  return share.screen ?? 'Share';
}

/** An invoice worked out for review. Nothing exists until the member taps
 *  the button, and the server works it out again then. */
export interface LiveInvoice {
  contactId: string;
  propertyId?: string;
  dealId?: string;
  /** The property in the member's words, printed on the invoice. */
  property?: string;
  value?: number;
  percent?: number;
  /** A fixed brokerage, in place of a percentage. */
  amount?: number;
  side?: 'buyer' | 'seller';
  discount?: number;
  /** The GST rate the member asked for on this invoice, 0 for none. Left
   *  out, the invoice settings decide. */
  gst?: number;
  /** The share of the deal's brokerage on the card, so pressing twice
   *  bills the same amount. */
  share?: number;
}

/** A calendar event, to-do, new record or change drafted for review. It is
 *  saved only when the member confirms, through the Helper's own endpoint. */
export interface LiveCommand {
  id: string;
  type: string;
  confirmLabel: string;
  /** Everything the member said that the draft was made from, so the next
   *  correction redrafts all of it. Left out, the draft takes no corrections. */
  said?: string;
}

/** A note drafted for one contact. It is written only when the member taps
 *  the button; the id makes a second tap save nothing more. */
export interface LiveNote {
  id: string;
  contactId: string;
  text: string;
}

/** The record the member tapped when a result asked which one they meant. */
export interface LivePicked {
  entity: string;
  id: string;
}

export interface LiveResult {
  title: string;
  summary?: string;
  /** A written answer, shown in full under the title. */
  text?: string;
  groups: LiveResultGroup[];
  notes: string[];
  broadcast?: LiveBroadcast;
  followUp?: LiveFollowUp;
  /** Opens that screen at once; nothing is sent from the card. */
  share?: LiveShare;
  invoice?: LiveInvoice;
  command?: LiveCommand;
  note?: LiveNote;
  /** An instruction that still needs a detail. The next words are joined to
   *  it, so the member does not say it all again. */
  pending?: string;
  /** The broadcast the card is about, so "send it from my WhatsApp" is a
   *  follow-up on it even when nobody on the card can be messaged. */
  about?: LivePicked;
  /** The rows are choices: tapping one runs this task again about that row. */
  pick?: { task: string };
}

/** The existing Helper's answer, passed through for its own panel to render. */
export interface LiveAnswer {
  reply: string;
}

export type LiveEvent =
  | { type: 'task'; title: string }
  | { type: 'status'; text: string }
  | { type: 'navigate'; navigateTo: string; label: string }
  | { type: 'result'; result: LiveResult; id?: string; at?: string }
  | { type: 'answer'; answer: LiveAnswer }
  | { type: 'error'; message: string }
  | { type: 'done' };

export function encodeLiveEvent(event: LiveEvent): string {
  return `${JSON.stringify(event)}\n`;
}

const EVENT_TYPES = new Set([
  'task',
  'status',
  'navigate',
  'result',
  'answer',
  'error',
  'done',
]);

export function parseLiveEventLine(line: string): LiveEvent | null {
  const text = line.trim();
  if (!text) return null;
  try {
    const parsed = JSON.parse(text) as { type?: unknown };
    return parsed &&
      typeof parsed === 'object' &&
      EVENT_TYPES.has(String(parsed.type))
      ? (parsed as LiveEvent)
      : null;
  } catch {
    return null;
  }
}

export function createLiveEventReader(onEvent: (event: LiveEvent) => void): {
  push: (chunk: string) => void;
  end: () => void;
} {
  let buffer = '';
  const flush = (final: boolean) => {
    const lines = buffer.split('\n');
    buffer = final ? '' : (lines.pop() ?? '');
    for (const line of lines) {
      const event = parseLiveEventLine(line);
      if (event) onEvent(event);
    }
  };
  return {
    push: (chunk) => {
      buffer += chunk;
      flush(false);
    },
    end: () => flush(true),
  };
}

export const LIVE_IDLE_LABEL = 'Tap the mic to speak';
export const LIVE_NEXT_LABEL = 'Tap the mic to continue';

/** What the bar says under an open card: the next thing said carries on
 *  from it. */
export function liveNextHint(result: LiveResult): string {
  if (result.invoice) return 'Ask for a change, like “add 18% GST”.';
  if (result.command) return 'Say a change, like “make it 11 am”, or confirm.';
  if (result.pending) return 'Say what is missing. It joins what you asked.';
  if (result.note) return 'Say a change to the note, or save it.';
  if (result.pick) return 'Name the one you mean, or tap it.';
  return 'Ask a follow-up or start the next task.';
}

export function liveResultToText(result: LiveResult): string {
  const lines: string[] = [result.title];
  if (result.text) lines.push('', result.text);
  if (result.broadcast) lines.push('', `Draft: ${result.broadcast.message}`);
  if (result.followUp) lines.push('', `Draft: ${result.followUp.message}`);
  for (const group of result.groups) {
    if (group.heading) lines.push('', group.heading);
    for (const item of group.items) {
      lines.push(
        `• ${item.label}${item.subtitle ? ` — ${item.subtitle}` : ''}`
      );
    }
    if (group.total != null && group.total > group.items.length) {
      lines.push(`…and ${group.total - group.items.length} more`);
    }
  }
  if (result.notes.length) lines.push('', ...result.notes);
  return lines.join('\n');
}
