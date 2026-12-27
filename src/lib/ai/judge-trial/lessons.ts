import type { CandidateId } from './candidates';
import type { TrialDataset } from './dataset';
import type { TrialResult } from './run';

export interface Lesson {
  threadId: string;
  kind: string;
  customer: string | null;
  botReply: string;
  notes: string[];
  judges: CandidateId[];
}

const RULE_KINDS = new Set(['tone', 'wrong-answer']);

/** Replies the judges faulted inside threads a person marked bad: the
 *  customer's message, what the bot answered and why it was wrong. A
 *  thread the person marked good teaches nothing here. */
export function collectLessons(
  dataset: TrialDataset,
  results: TrialResult[]
): Lesson[] {
  const lessons = new Map<string, Lesson>();
  for (const thread of dataset.threads) {
    if (thread.label !== 'bad') continue;
    for (const result of results) {
      if (result.threadId !== thread.id) continue;
      for (const issue of result.issues) {
        const index = issue.message_index;
        const reply = index === null ? undefined : thread.transcript[index];
        if (index === null || reply?.sender !== 'bot' || reply.context) {
          continue;
        }
        const key = `${thread.id}:${index}:${issue.kind}`;
        const lesson = lessons.get(key) ?? {
          threadId: thread.id,
          kind: issue.kind,
          customer:
            thread.transcript
              .slice(0, index)
              .findLast((m) => m.sender === 'customer')?.text ?? null,
          botReply: reply.text,
          notes: [],
          judges: [],
        };
        if (!lesson.judges.includes(result.candidate)) {
          lesson.judges.push(result.candidate);
        }
        if (issue.note) lesson.notes.push(issue.note);
        lessons.set(key, lesson);
      }
    }
  }
  return [...lessons.values()].sort(
    (a, b) => b.judges.length - a.judges.length || a.kind.localeCompare(b.kind)
  );
}

const quote = (text: string) => `> ${text.replace(/\n/g, '\n> ')}`;

const SUGGESTED = {
  change: 'Change to:',
  remove: 'Remove this message.',
  add: 'Add after this message:',
} as const;

/** What the person wrote on single messages, on good and bad threads. */
function renderSuggestions(dataset: TrialDataset): string[] {
  const lines: string[] = [];
  for (const thread of dataset.threads) {
    for (const item of thread.feedback ?? []) {
      const message = thread.transcript[item.message_index];
      if (!message) continue;
      lines.push(
        '',
        `### ${thread.id}, message ${item.message_index} (${message.sender})`,
        '',
        quote(message.text),
        '',
        SUGGESTED[item.action],
        ...(item.text ? ['', quote(item.text)] : [])
      );
    }
  }
  return lines.length > 0 ? ['', '## What a person suggested', ...lines] : [];
}

export function renderLessons(
  dataset: TrialDataset,
  lessons: Lesson[]
): string {
  const lines = [
    '# Lessons for the bot',
    '',
    'Draft for a person to review. Nothing here has changed the bot.',
    ...renderSuggestions(dataset),
  ];
  for (const lesson of lessons) {
    lines.push(
      '',
      `## ${lesson.kind} (${lesson.threadId})`,
      '',
      `Raised by: ${lesson.judges.join(', ')}`,
      '',
      'Customer:',
      '',
      quote(lesson.customer ?? '(had not written yet)'),
      '',
      'Bot:',
      '',
      quote(lesson.botReply),
      '',
      ...lesson.notes.map((note) => `- ${note}`),
      '',
      RULE_KINDS.has(lesson.kind)
        ? 'Next step: a bot rule in Settings, or a regression test if the facts were wrong.'
        : 'Next step: a code fix with this thread saved as a regression fixture.',
      '',
      'Better reply (written by a person):'
    );
  }
  return `${lines.join('\n')}\n`;
}
