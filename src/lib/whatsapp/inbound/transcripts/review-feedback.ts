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

/** Actions open to a message: only the bot's own can change or go. */
export function feedbackActionsFor(sender: string): FeedbackAction[] {
  return sender === 'bot' ? [...FEEDBACK_ACTIONS] : ['add'];
}

const clashes = (a: ReviewFeedback, b: ReviewFeedback) =>
  a.message_index === b.message_index &&
  (a.action === b.action || (a.action !== 'add' && b.action !== 'add'));

/** One suggestion per message and action; a message is changed or
 *  removed, never both, so the newer of the two stands. */
function withFeedback(
  items: ReviewFeedback[],
  next: ReviewFeedback
): ReviewFeedback[] {
  return [...items.filter((item) => !clashes(item, next)), next].sort(
    (a, b) => a.message_index - b.message_index
  );
}

/** One edit to a thread's feedback; a null text deletes the suggestion. */
export type FeedbackChange = Omit<ReviewFeedback, 'text'> & {
  text: string | null;
};

/** The thread's feedback with one change applied, or null when the
 *  change does not fit the thread. One at a time, so a browser holding
 *  an old list never overwrites what was saved since. */
export function applyFeedbackChange(
  current: ReviewFeedback[],
  raw: unknown,
  transcript: Array<{ sender: string }>
): ReviewFeedback[] | null {
  if (!raw || typeof raw !== 'object') return null;
  const change = raw as Record<string, unknown>;
  const action = change.action as FeedbackAction;
  const message_index = change.message_index as number;
  if (!Number.isInteger(message_index)) return null;
  const message = transcript[message_index];
  if (!message || !feedbackActionsFor(message.sender).includes(action)) {
    return null;
  }
  if (change.text === null) {
    return current.filter(
      (item) => item.action !== action || item.message_index !== message_index
    );
  }
  if (typeof change.text !== 'string') return null;
  const text = change.text.trim();
  if (text.length > MAX_FEEDBACK_TEXT || (!text && action !== 'remove')) {
    return null;
  }
  return withFeedback(current, { action, message_index, text });
}
