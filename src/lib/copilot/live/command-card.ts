import type { CopilotActionProposal } from '../actions';
import {
  LIVE_MAX_MESSAGE_CHARS,
  liveResultToText,
  type LiveCommand,
  type LiveResult,
} from './protocol';

export const LIVE_COMMAND_NOTE = 'Nothing is saved until you confirm.';
export const LIVE_COMMAND_SAVING = 'Saving';
export const LIVE_COMMAND_SAVED = 'Saved.';
export const LIVE_COMMAND_OPEN = 'Open it';
export const LIVE_COMMAND_FAILED = 'Could not save this. Try again.';
export const LIVE_COMMAND_TAP =
  'Tap the button on the card to save it. Nothing is saved by voice.';
export const LIVE_COMMAND_DROP =
  'Nothing was saved. Close the card to leave it, or ask for something else.';
export const LIVE_COMMAND_CARD = 'command';
export const LIVE_COMMAND_MORE =
  'Say it now and I will add it to what you asked.';

const ASKED = 'Asked: ';
const CORRECTION = '. Correction: ';
const SAID_MAX_CHARS = 320;

type CommandProposal = Extract<CopilotActionProposal, { fields: unknown }>;

/** The one card of changes a Helper answer waits to have confirmed. Several
 *  cards, or a card that only opens a screen, stay with the Helper panel. */
export function liveCommandProposal(answer: {
  action?: CopilotActionProposal;
  actions?: CopilotActionProposal[];
}): CommandProposal | null {
  const proposals = answer.actions?.length
    ? answer.actions
    : answer.action
      ? [answer.action]
      : [];
  const [only] = proposals;
  return proposals.length === 1 && 'fields' in only ? only : null;
}

export function liveCommandCard(
  proposal: CommandProposal,
  reply: string,
  options: { note?: string; said?: string } = {}
): LiveResult {
  const { note, said } = options;
  const command: LiveCommand = {
    id: proposal.id,
    type: proposal.type,
    confirmLabel: proposal.confirmLabel,
    ...(said ? { said } : {}),
  };
  return {
    title: proposal.title,
    ...(reply ? { summary: reply } : {}),
    groups: proposal.fields.length
      ? [
          {
            items: proposal.fields.map((field) => ({
              label: field.label,
              subtitle: field.previous
                ? `${field.value} (was ${field.previous})`
                : field.value,
            })),
          },
        ]
      : [],
    notes: [LIVE_COMMAND_NOTE, ...(note ? [note] : [])],
    command,
  };
}

const clean = (text: string) =>
  text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.\s]+$/, '');

/** The instruction as the card keeps it for the next correction. */
export function liveCommandAsked(said: string): string {
  return clean(said).slice(0, SAID_MAX_CHARS);
}

/** The instruction with a correction added. When it grows too long the
 *  oldest corrections go, never the request itself or the newest one. */
export function liveCommandRevised(said: string, correction: string): string {
  const [asked, ...earlier] = said.split(CORRECTION);
  const corrections = [...earlier, clean(correction)];
  while (
    corrections.length > 1 &&
    [asked, ...corrections].join(CORRECTION).length > SAID_MAX_CHARS
  ) {
    corrections.shift();
  }
  return [clean(asked), ...corrections]
    .join(CORRECTION)
    .slice(0, SAID_MAX_CHARS);
}

/** What the member said to get the draft waiting on the conversation's last
 *  card, or null when no draft there takes corrections. */
export function liveCommandSaid(text: string): string | null {
  if (!text.trimEnd().endsWith(LIVE_COMMAND_NOTE)) return null;
  const line = text
    .split('\n')
    .filter((entry) => entry.startsWith(ASKED))
    .at(-1);
  return line ? line.slice(ASKED.length).trim() || null : null;
}

/** The card once its change is saved: no button, and a way to open it. */
export function liveCommandSaved(
  result: LiveResult,
  navigateTo: string
): LiveResult {
  const rest = { ...result };
  delete rest.command;
  return {
    ...rest,
    summary: LIVE_COMMAND_SAVED,
    groups: [
      ...result.groups,
      ...(navigateTo
        ? [{ items: [{ label: LIVE_COMMAND_OPEN, navigateTo }] }]
        : []),
    ],
    notes: [],
  };
}

/** The card as the next turn reads it. A long card is cut short, and a
 *  waiting one still ends with its note so a correction finds it. */
export function liveHistoryText(result: LiveResult): string {
  const text = result.text ?? liveResultToText(result);
  const said = result.command?.said ?? result.pending;
  if (result.note) {
    const [waiting = ''] = result.notes;
    const tail = `\n${result.note.text}\n${waiting}`;
    return `${result.title.slice(0, Math.max(LIVE_MAX_MESSAGE_CHARS - tail.length, 0))}${tail}`;
  }
  if (!said) return text.slice(0, LIVE_MAX_MESSAGE_CHARS);
  const tail = `\n${ASKED}${clean(said).slice(0, SAID_MAX_CHARS)}\n${LIVE_COMMAND_NOTE}`;
  const card = result.text ?? liveResultToText({ ...result, notes: [] });
  return `${card.slice(0, LIVE_MAX_MESSAGE_CHARS - tail.length)}${tail}`;
}

/** What the Helper's own endpoint answered when the card was confirmed. */
export function readLiveCommandReply(
  ok: boolean,
  payload: unknown
): { navigateTo: string } | { error: string } {
  const body =
    payload && typeof payload === 'object'
      ? (payload as { data?: { navigateTo?: unknown }; error?: unknown })
      : {};
  if (ok && body.data && typeof body.data === 'object') {
    return {
      navigateTo:
        typeof body.data.navigateTo === 'string' ? body.data.navigateTo : '',
    };
  }
  return {
    error:
      typeof body.error === 'string' && body.error
        ? body.error
        : LIVE_COMMAND_FAILED,
  };
}

/** The confirm the Helper's own endpoint reads. */
export function liveCommandConfirm(
  command: LiveCommand,
  platform: 'web' | 'mobile'
): { actionId: string; type: string; platform: string; decision: 'confirm' } {
  return {
    actionId: command.id,
    type: command.type,
    platform,
    decision: 'confirm',
  };
}
