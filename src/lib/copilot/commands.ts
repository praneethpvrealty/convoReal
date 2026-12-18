import type { EntityReference } from './entities';
import { AREA_EDIT, namesNaturalChange } from './record-reference';

export type CopilotCommandKind = 'schedule' | 'update';
export type CopilotUpdateCommandType = 'update_property' | 'update_contact';
export type CopilotCommandType =
  'create_event' | 'create_task' | CopilotUpdateCommandType;

export const COMMAND_TYPES: readonly CopilotCommandType[] = [
  'create_event',
  'create_task',
  'update_property',
  'update_contact',
];

export const MAX_COMMAND_PROPOSALS = 3;
export const COMMAND_CONFIRM_WINDOW_MS = 24 * 60 * 60 * 1000;

export type CommandPlan = 'starter' | 'solo_pro' | 'team' | 'agency';

export const MONTHLY_COMMAND_ALLOWANCE: Record<CommandPlan, number> = {
  starter: 20,
  solo_pro: 100,
  team: 300,
  agency: 1000,
};

export interface CopilotCommandField {
  label: string;
  value: string;
  previous?: string;
}

export interface CopilotCommandMeter {
  used: number;
  limit: number;
  remaining: number;
  resetsOn: string;
}

export function isCommandType(value: unknown): value is CopilotCommandType {
  return COMMAND_TYPES.includes(value as CopilotCommandType);
}

export function isUpdateCommandType(
  value: unknown
): value is CopilotUpdateCommandType {
  return value === 'update_property' || value === 'update_contact';
}

export interface CommandCardCopy {
  saved: string;
  open: string;
  undone: string;
}

export function commandCardCopy(type: CopilotCommandType): CommandCardCopy {
  if (type === 'update_property') {
    return {
      saved: 'Listing updated.',
      open: 'Open listing',
      undone: 'Undone. The listing is back to its earlier values.',
    };
  }
  if (type === 'update_contact') {
    return {
      saved: 'Contact updated.',
      open: 'Open contact',
      undone: 'Undone. The contact is back to its earlier values.',
    };
  }
  return {
    saved: type === 'create_event' ? 'Saved to the calendar.' : 'To-do added.',
    open: 'Open Calendar',
    undone: '',
  };
}

const INSTRUCTIONAL =
  /\b(?:how\s+(?:do|can|should|would)\s+(?:i|we|you)|how\s+to|show\s+me\s+how|kaise|where\s+(?:do|can)\s+i)\b/i;

const POLITE_PREFIX =
  /^\s*(?:(?:hey|hi|ok|okay|please|pls)[\s,]+)*(?:(?:can|could|would|will)\s+you\s+(?:please\s+)?|i\s+(?:want|need|would\s+like)\s+(?:you\s+)?to\s+|please\s+)?/i;

const QUESTION_START =
  /^(?:who|whom|whose|which|what|when|where|why|how|do|does|did|is|are|was|were|am|can|could|would|should|will|have|has|show|list|find|tell|open|kya|kaun|kab|kahan)\b/i;

const EVENT_NOUN =
  /\b(?:site\s*visits?|visits?|meetings?|meet|calls?|call\s*backs?|callbacks?|follow[\s-]?ups?|appointments?|reminders?|tasks?|to[\s-]?dos?|registration|agreement\s+signing|inspection|handover|token\s+payment)\b/i;

const SCHEDULE_VERB =
  /^(?:schedule|book|arrange|fix|plan|set\s+up|set|add|create|log|put|block|note)\b/i;

const REMIND_ME =
  /\b(?:remind\s+(?:me|us)\b|set\s+(?:a\s+)?reminder\b|yaad\s+dila)/i;

const REMIND_QUESTION =
  /\bremind\s+(?:me|us)\s+(?:again\s+)?(?:what|where|which|who|whom|whose|why|how|if|whether)\b/i;

const REMIND_ACTION =
  /\b(?:remind\s+(?:me|us)|set\s+(?:a\s+)?reminder)\s+(?:again\s+)?(?:to|that)\b(?!\s+(?:whom|who|which|what|where|when|how)\b)|yaad\s+dila/i;

const REMIND_LEAD = /\bremind\s+(?:me|us)\s+(?:again\s+)?(?:by\s+)?/i;

const SET_REMINDER = /\bset\s+(?:a\s+)?reminder\b/i;

const TIME_CUE =
  /\b(?:today|tonight|tomorrow|tmrw|day\s+after(?:\s+tomorrow)?|this\s+(?:morning|afternoon|evening|weekend|week)|next\s+(?:week|month|mon|tue|wed|thu|fri|sat|sun)[a-z]*|(?:on\s+|this\s+|coming\s+)?(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?|in\s+\d+\s+(?:min(?:ute)?s?|hours?|hrs?|days?|weeks?)|after\s+(?:a|one|two|\d+)\s+(?:days?|weeks?|months?)|\d{1,2}(?::\d{2})?\s*(?:am|pm)|at\s+\d{1,2}(?::\d{2})?\b|\d{1,2}(?:st|nd|rd|th)?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*|aaj|kal|parso|subah|shaam|baje)\b/i;

const LEADING_EVENT_NOUN =
  /^(?:site\s*visit|visit|meeting|meet|call|follow[\s-]?up|appointment)\b/i;

const UPDATE_VERB =
  /^(?:change|update(?!\s+(?:me|us)\b)|set(?!\s+up\b|\s+an?\s)|make(?!\s+(?:an?|new|some)\s)|mark|edit|correct|fix(?!\s+an?\s)|rename|increase|reduce|lower|raise|drop|revise|move(?!\s+(?:an?|new)\s))\b/i;

const UPDATE_PHRASE =
  /\b(?:is\s+now|are\s+now|should\s+be|has\s+(?:changed|become)|changed\s+to|now\s+(?:at|costs?|wants?|is))\b/i;

const RECORD_TOKEN = /(?:^|\s)[#@][^\s#@&]|\bprop[\s_-]*\d{1,6}\b/i;

function remindsAtTime(text: string): boolean {
  const lead = REMIND_LEAD.exec(text);
  if (!lead) return false;
  const rest = text.slice(lead.index + lead[0].length);
  const time = TIME_CUE.exec(rest);
  return time?.index === 0 && !/^['’]s\b/i.test(rest.slice(time[0].length));
}

export function recognizeCommand(
  message: string,
  entities: readonly EntityReference[] = []
): CopilotCommandKind | null {
  const schedule = recognizeSchedule(message);
  if (schedule) return schedule;
  return recognizeUpdate(message, entities);
}

export function namesRecordExplicitly(
  message: string,
  entities: readonly EntityReference[]
): boolean {
  return (
    entities.some(
      (entity) => entity.kind === 'property' || entity.kind === 'contact'
    ) || RECORD_TOKEN.test(message)
  );
}

function recognizeUpdate(
  message: string,
  entities: readonly EntityReference[]
): CopilotCommandKind | null {
  const text = message.trim();
  if (!text || text.length > 500) return null;
  if (INSTRUCTIONAL.test(text)) return null;
  const core = text.replace(POLITE_PREFIX, '');
  if (!core) return null;
  const asked = core.length !== text.length;
  if (QUESTION_START.test(core)) return null;
  if (!asked && /\?\s*$/.test(core)) return null;
  const named =
    namesRecordExplicitly(core, entities) || namesNaturalChange(core);
  if (!named) return null;
  return UPDATE_VERB.test(core) ||
    UPDATE_PHRASE.test(core) ||
    AREA_EDIT.test(core)
    ? 'update'
    : null;
}

function recognizeSchedule(message: string): CopilotCommandKind | null {
  const text = message.trim();
  if (!text || text.length > 500) return null;
  if (INSTRUCTIONAL.test(text)) return null;
  const core = text.replace(POLITE_PREFIX, '');
  if (!core) return null;
  const asked = core.length !== text.length;
  if (QUESTION_START.test(core)) return null;
  if (!asked && /\?\s*$/.test(core)) return null;
  if (REMIND_QUESTION.test(core)) return null;
  if (REMIND_ME.test(core)) {
    return REMIND_ACTION.test(core) ||
      remindsAtTime(core) ||
      (SET_REMINDER.test(core) && TIME_CUE.test(core))
      ? 'schedule'
      : null;
  }
  if (!TIME_CUE.test(core)) return null;
  if (SCHEDULE_VERB.test(core) && EVENT_NOUN.test(core)) return 'schedule';
  if (LEADING_EVENT_NOUN.test(core)) return 'schedule';
  if (TIME_CUE.exec(core)?.index === 0 && EVENT_NOUN.test(core)) {
    return 'schedule';
  }
  return null;
}

export function commandMonthStart(now: Date = new Date()): Date {
  const ist = new Date(now.getTime() + 330 * 60 * 1000);
  return new Date(
    Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), 1) - 330 * 60 * 1000
  );
}

export function commandMonthReset(now: Date = new Date()): string {
  const ist = new Date(now.getTime() + 330 * 60 * 1000);
  const next = new Date(
    Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth() + 1, 1)
  );
  return next.toISOString().slice(0, 10);
}

export function buildCommandMeter(
  plan: CommandPlan,
  used: number,
  now: Date = new Date()
): CopilotCommandMeter {
  const limit =
    MONTHLY_COMMAND_ALLOWANCE[plan] ?? MONTHLY_COMMAND_ALLOWANCE.starter;
  return {
    used,
    limit,
    remaining: Math.max(0, limit - used),
    resetsOn: commandMonthReset(now),
  };
}

export function formatMeterResetDate(resetsOn: string): string {
  const [year, month, day] = resetsOn.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  });
}

export function meterExhaustedReply(
  meter: CopilotCommandMeter,
  kind: CopilotCommandKind = 'schedule'
): string {
  const fallback =
    kind === 'update'
      ? 'You can still make this change on the record itself'
      : 'You can still add this from the Calendar';
  return `You have used all ${meter.limit} Helper commands included in your plan this month. They reset on ${formatMeterResetDate(meter.resetsOn)}. ${fallback}, and questions and guides here stay unlimited.`;
}

export function meterNote(meter: CopilotCommandMeter): string {
  return `${meter.remaining} of ${meter.limit} Helper commands left this month.`;
}
