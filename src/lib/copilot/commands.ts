import type { EntityReference } from './entities';
import { AREA_EDIT, namesNaturalChange } from './record-reference';

export type CopilotCommandKind = 'schedule' | 'update' | 'create';
export type CopilotUpdateCommandType = 'update_property' | 'update_contact';
export type CopilotCreateCommandType = 'create_property' | 'create_contact';
export type CopilotCommandType =
  | 'create_event'
  | 'create_task'
  | CopilotUpdateCommandType
  | CopilotCreateCommandType;

export const COMMAND_TYPES: readonly CopilotCommandType[] = [
  'create_event',
  'create_task',
  'update_property',
  'update_contact',
  'create_property',
  'create_contact',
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
  /** The part of an event card this row changes when tapped. */
  edit?: CopilotEventCardPart;
}

export type CopilotEventCardPart = 'title' | 'when' | 'person' | 'place';

export interface CopilotContactSuggestion {
  id: string;
  name: string;
  detail?: string;
}

/** What a calendar card can change before it is saved. Date and time are
 *  India wall-clock text, so no device time zone comes into it. */
export interface CopilotEventCard {
  title: string;
  date: string | null;
  time: string | null;
  /** The member named a day but no time, so `time` is the default. */
  timeAssumed: boolean;
  contactId: string | null;
  /** The name the member said when no contact matched it. */
  unmatchedName: string | null;
  suggestions: CopilotContactSuggestion[];
  location: string | null;
}

export interface CopilotEventCardChanges {
  title?: string;
  date?: string;
  time?: string;
  contactId?: string | null;
  location?: string | null;
}

/** One-tap answers to a time the member did not mention. */
export const EVENT_TIME_CHOICES = [
  { time: '10:00', label: '10 am' },
  { time: '12:00', label: '12 pm' },
  { time: '15:00', label: '3 pm' },
  { time: '17:00', label: '5 pm' },
] as const;

/** Parts a card has no row for yet, offered as buttons under it. */
export function missingCardParts(
  fields: readonly CopilotCommandField[]
): { part: CopilotEventCardPart; label: string }[] {
  return (
    [
      { part: 'when', label: 'Add date' },
      { part: 'person', label: 'Add person' },
      { part: 'place', label: 'Add place' },
    ] as const
  ).filter(({ part }) => !fields.some((field) => field.edit === part));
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

export function isCreateRecordCommandType(
  value: unknown
): value is CopilotCreateCommandType {
  return value === 'create_property' || value === 'create_contact';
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
  if (type === 'create_property') {
    return { saved: 'Listing added.', open: 'Open listing', undone: '' };
  }
  if (type === 'create_contact') {
    return { saved: 'Contact added.', open: 'Open contact', undone: '' };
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
  /^\s*(?:(?:hey|hi|ok|okay|please|pls|sir|madam)[\s,]+)*(?:(?:can|could|would|will)\s+you\s+(?:please\s+)?|i\s+(?:want|need|would\s+like)\s+(?:you\s+)?to\s+|please\s+)?/i;

const QUESTION_START =
  /^(?:who|whom|whose|which|what|when|where|why|how|do|does|did|is|are|was|were|am|can|could|would|should|will|have|has|show|list|find|tell|open|kya|kaun|kab|kahan)\b/i;

const EVENT_NOUN =
  /\b(?:site\s*visits?|visits?|meetings?|meet|calls?|call\s*backs?|callbacks?|follow[\s-]?ups?|following\s+up|appointments?|(?:calendar\s+)?events?|reminders?|tasks?|to[\s-]?dos?|registration|agreement\s+signing|inspection|handover|token\s+payment)\b/i;

const SCHEDULE_VERB =
  /^(?:schedule|book|arrange|fix|plan|set\s+up|set|add|create|log|put|block|note)\b/i;

const UNTIMED_SCHEDULE =
  /^(?:schedule|book|arrange|plan|set\s+up|add|create|put|block)\s+(?:(?:a|an|the|one|new|another|calendar)\s+)*(?:site\s*visit|visit|meeting|call\s*back|callback|call|follow[\s-]?up|appointment|reminder|event|inspection|handover)\s+(?:with|for|to|regarding|about)\s+\S/i;

export const SCHEDULE_TIME_ASK = 'When should I put this on the calendar?';

export const SCHEDULE_TIME_REPLY = `${SCHEDULE_TIME_ASK} Reply with the day and time, for example "tomorrow at 5 pm". Nothing is saved until you confirm.`;

const REMIND_ME =
  /\b(?:remind\s+(?:me|us)\b|set\s+(?:a\s+)?reminder\b|yaad\s+dila)/i;

const REMIND_QUESTION =
  /\bremind\s+(?:me|us)\s+(?:again\s+)?(?:what|where|which|who|whom|whose|why|how|if|whether)\b/i;

const REMIND_ACTION =
  /\b(?:remind\s+(?:me|us)|set\s+(?:a\s+)?reminder)\s+(?:again\s+)?(?:to|that)\b(?!\s+(?:whom|who|which|what|where|when|how)\b)|yaad\s+dila/i;

const REMIND_LEAD = /\bremind\s+(?:me|us)\s+(?:again\s+)?(?:by\s+)?/i;

const SET_REMINDER = /\bset\s+(?:a\s+)?reminder\b/i;

const TIME_CUE =
  /\b(?:today|tonight|tomorrow|tmrw|day\s+after(?:\s+tomorrow)?|this\s+(?:morning|afternoon|evening|weekend|week)|next\s+(?:week|month|mon|tue|wed|thu|fri|sat|sun)[a-z]*|(?:on\s+|this\s+|coming\s+)?(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?|in\s+\d+\s+(?:min(?:ute)?s?|hours?|hrs?|days?|weeks?)|after\s+(?:a|one|two|\d+)\s+(?:days?|weeks?|months?)|\d{1,2}(?::\d{2})?\s*(?:a\.?m|p\.?m)|at\s+\d{1,2}(?::\d{2})?\b|\d{1,2}(?:st|nd|rd|th)?\s+(?:of\s+)?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+\d{1,2}(?:st|nd|rd|th)?|aaj|kal|parso|subah|shaam|baje)\b/i;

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
  if (recognizeCreate(message)) return 'create';
  return recognizeUpdate(message, entities);
}

export function needsScheduleTime(message: string): boolean {
  const text = message.trim();
  if (!text || text.length > 500) return false;
  if (INSTRUCTIONAL.test(text)) return false;
  const core = text.replace(POLITE_PREFIX, '');
  if (!core || QUESTION_START.test(core)) return false;
  if (/\?\s*$/.test(core) && core.length === text.length) return false;
  if (TIME_CUE.test(core) || REMIND_ME.test(core)) return false;
  return UNTIMED_SCHEDULE.test(core);
}

export function completeScheduleTime(
  message: string,
  history: readonly { role: 'user' | 'assistant'; text: string }[]
): string | null {
  const answer = message.trim();
  if (!answer || answer.length > 120 || !TIME_CUE.test(answer)) return null;
  if (
    INSTRUCTIONAL.test(answer) ||
    QUESTION_START.test(answer) ||
    /\?\s*$/.test(answer)
  ) {
    return null;
  }
  const asked = history[history.length - 1];
  const instruction = history[history.length - 2];
  if (asked?.role !== 'assistant' || instruction?.role !== 'user') return null;
  if (!asked.text.startsWith(SCHEDULE_TIME_ASK)) return null;
  if (!needsScheduleTime(instruction.text)) return null;
  if (recognizeCommand(answer)) return null;
  return `${instruction.text.trim().replace(/[.!\s]+$/, '')} ${answer}`;
}

const CREATE_LEAD =
  /^(?:add|create|save|register|enter|new)\s+(?:(?:a|an|this|my|one|the)\s+)?(?:new\s+)?(?:(?:\d\s*bhk|residential|commercial|industrial|agricultural|independent|corner)\s+)*(listing|property|flat|apartment|villa|plot|site(?!\s*visit)|land|house|office|shop|showroom|building|warehouse|penthouse|farm\s*house|contact|lead|client|customer|buyer|seller|owner|landlord|tenant|number)\b/i;

const CONTACT_NOUN =
  /^(?:contact|lead|client|customer|buyer|seller|owner|landlord|tenant|number)$/i;

const CREATE_CONTACT_PHONE =
  /^(?:add|save|create)\s+(?!(?:a|an|the|this|my)\s)(?!(?:reminder|remind|note|task|to-?do|call|meeting|visit|follow[\s-]?up|event|appointment)\b)[\p{L}.' ]{2,60}?[\s,:-]+\+?\d[\d\s-]{8,15}\d\b/iu;

export function createRecordEntity(message: string): 'property' | 'contact' {
  const core = message.trim().replace(POLITE_PREFIX, '');
  const noun = CREATE_LEAD.exec(core)?.[1];
  if (noun) return CONTACT_NOUN.test(noun) ? 'contact' : 'property';
  return CREATE_CONTACT_PHONE.test(core) ? 'contact' : 'property';
}

function recognizeCreate(message: string): boolean {
  const text = message.trim();
  if (!text || text.length > 800) return false;
  if (INSTRUCTIONAL.test(text)) return false;
  const core = text.replace(POLITE_PREFIX, '');
  if (!core || QUESTION_START.test(core)) return false;
  if (/\?\s*$/.test(core) && core.length === text.length) return false;
  return CREATE_LEAD.test(core) || CREATE_CONTACT_PHONE.test(core);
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
      : kind === 'create'
        ? 'You can still add it from Inventory or Contacts'
        : 'You can still add this from the Calendar';
  return `You have used all ${meter.limit} Helper commands included in your plan this month. They reset on ${formatMeterResetDate(meter.resetsOn)}. ${fallback}, and questions and guides here stay unlimited.`;
}

export function meterNote(meter: CopilotCommandMeter): string {
  return `${meter.remaining} of ${meter.limit} Helper commands left this month.`;
}
