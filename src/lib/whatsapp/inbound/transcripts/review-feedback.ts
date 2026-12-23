export const FEEDBACK_ACTIONS = ['change', 'remove', 'add'] as const;
export type FeedbackAction = (typeof FEEDBACK_ACTIONS)[number];

export interface ReviewFeedback {
  action: FeedbackAction;
  /** The message to change or remove, or the one to add a reply after. */
  message_index: number;
  /** The better wording; for a removal, an optional reason. */
  text: string;
}

export const MAX_FEEDBACK_TEXT = 2000;
const MAX_FEEDBACK_ITEMS = 100;

/** Actions open to a message: only the bot's own can change or go. */
export function feedbackActionsFor(sender: string): FeedbackAction[] {
  return sender === 'bot' ? [...FEEDBACK_ACTIONS] : ['add'];
}

const clashes = (a: ReviewFeedback, b: ReviewFeedback) =>
  a.message_index === b.message_index &&
  (a.action === b.action || (a.action !== 'add' && b.action !== 'add'));

/** One suggestion per message and action; a message is changed or
 *  removed, never both, so the newer of the two stands. */
export function withFeedback(
  items: ReviewFeedback[],
  next: ReviewFeedback
): ReviewFeedback[] {
  return [...items.filter((item) => !clashes(item, next)), next].sort(
    (a, b) => a.message_index - b.message_index
  );
}

/** The feedback as stored, or null when any item does not fit the thread. */
export function parseFeedback(
  raw: unknown,
  transcript: Array<{ sender: string }>
): ReviewFeedback[] | null {
  if (!Array.isArray(raw) || raw.length > MAX_FEEDBACK_ITEMS) return null;
  let items: ReviewFeedback[] = [];
  for (const entry of raw as unknown[]) {
    if (!entry || typeof entry !== 'object') return null;
    const { action, message_index, text } = entry as Record<string, unknown>;
    if (!Number.isInteger(message_index) || typeof text !== 'string') {
      return null;
    }
    const message = transcript[message_index as number];
    if (
      !message ||
      !feedbackActionsFor(message.sender).includes(action as FeedbackAction)
    ) {
      return null;
    }
    const clean = text.trim();
    if (clean.length > MAX_FEEDBACK_TEXT) return null;
    if (!clean && action !== 'remove') return null;
    items = withFeedback(items, {
      action: action as FeedbackAction,
      message_index: message_index as number,
      text: clean,
    });
  }
  return items;
}
