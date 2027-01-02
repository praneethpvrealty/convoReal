// ============================================================
// WhatsApp scheduling for the owner chatbot — the agent texts or
// voice-notes their own bot ("site visit with Varun tomorrow 4pm
// at the JP Nagar plot") and it lands on the Engine calendar.
//
// Runs BEFORE the property/contact intake flows, but only when no
// draft session is active. A strict keyword pre-filter keeps
// forwarded listings and lead details flowing to intake untouched;
// only when the AI confirms intent does anything get created.
// "today" / "agenda" are free deterministic commands that reply
// with the day's schedule — no AI, no credits.
// ============================================================

import { supabaseAdmin } from '@/lib/supabase/admin';
import {
  sendTextMessage,
  getMediaUrl,
  downloadMedia,
} from '@/lib/whatsapp/meta-api';
import { burnCredits } from '@/lib/credits/burn';
import { claimCreditsLockedNotice } from '@/lib/credits/locked-notice';
import { AI_FEATURE_COSTS, type AiFeatureKey } from '@/lib/credits/types';
import {
  parseEventFromInput,
  parseEventsFromInput,
  parseEventUpdate,
  resolveByName,
  istLocalToUtcIso,
  coerceEventDraft,
  type ParsedEventDraft,
  type CandidateScheduleItem,
  type ParsedSchedulingResult,
} from '@/lib/calendar/event-parse';
import {
  clearBotTarget,
  latestBotTargetForPrompt,
  recordBotTarget,
} from '@/lib/whatsapp/bot-message-target';
import { parseEventOutcome } from '@/lib/calendar/event-outcome';
import { autoLinkContactProperty } from '@/lib/calendar/auto-link';
import { findDuplicate, type ExistingRow } from '@/lib/calendar/event-dedupe';
import { createNotification } from '@/lib/notifications/create';
import { scanMessagesForProperties } from '@/lib/journey/chat-scan';
import {
  recordSiteVisitBooked,
  recordVisitRequestOnJourney,
} from '@/lib/journey/visit-capture';
import { sendWhatsAppMessageAndPersist } from '@/lib/whatsapp/meta-api-dispatcher';
import { buildCallUpdateParams } from '@/lib/whatsapp/call-update-template';
import { CALL_UPDATE_TEMPLATE_NAME } from '@/lib/whatsapp/call-update-template';
import {
  loadTemplateForContact,
  warnLanguageFallback,
} from '@/lib/whatsapp/template-language';
import { isReengagementError } from '@/lib/whatsapp/customer-window';
import { canSendToEveryLead } from '@/lib/reengagement/template-gate';
import {
  sanitizeParamText,
  truncateParametersToBudget,
} from '@/lib/whatsapp/template-send-builder';
import { type MessageTemplate } from '@/types';
import {
  agendaItemTitle,
  agendaLinkLine,
  contactLine,
  overdueLine,
  propertyLine,
  unwrapRelation,
  type AgendaContact,
  type AgendaProperty,
} from '@/lib/calendar/agenda-format';
import { agendaPdfLinkFor, istDateOf } from '@/lib/calendar/agenda-pdf-link';
import { withOwnLinks } from '@/lib/calendar/own-links';

const EVENT_TYPE_EMOJI: Record<string, string> = {
  site_visit: '📍',
  call: '📞',
  follow_up: '🔁',
  document: '📄',
  meeting: '🤝',
  other: '🗓',
};

/** Phrases that are a scheduling request on their own. */
const SCHEDULING_VERB =
  /\b(remind me|reminder|schedule|re-?schedule|book|arrange (a |the )?(meeting|visit|call|appointment)|fix (a |the )?(meeting|visit|call|appointment)|set up (a )?(meeting|visit|call)|follow ?up (with|on)|site visit)\b/i;

/**
 * An explicit to-do declaration.
 *
 * The colon form is the obvious one ("task: call the lawyer"), but a
 * dictated list does not use it — "Add for today's task 1) …" states
 * the intent just as plainly and used to miss, which cost it the
 * stated-outright pass and left it to be vetoed by the portal back-off
 * below. So a list marker after the noun counts too — and so does
 * the word "list", because "Add to the todo list - ..." puts a noun
 * between the declaration and the jobs.
 */
const TASK_PREFIX = /\b(task|todo|to-do)s?\b(\s*(:|-|\d)|\s+list\b)/i;

const ACTION_ITEM =
  /^(call|meet|visit|send|share|email|message|contact|speak (with|to)|talk (with|to)|discuss( with)?|follow ?up( with)?|check with|connect with|coordinate with|inform)\b/i;

/** Something that happens at a time, which needs a WHEN to be a request. */
const EVENT_VERB = /\b(call|meet|meeting|visit|appointment)\b/i;

/**
 * Telling a teammate something — a request with no WHEN at all, so the
 * verb-plus-time gate below can never let it through on its own.
 *
 * Every branch names who is being told, because the bare verbs are the
 * ambiguous ones: "update the price" is an edit and "tell me the rate" is
 * a question. First and second person are excluded for the same reason —
 * "let me know" and "tell me about X" are addressed to the bot, not to a
 * colleague, and they are far and away the most common phrasings.
 */
const NOTIFY_VERB =
  /\b(tell|inform|update)\s+(?!me\b|us\b|you\b)[^.!?]{0,45}\s+(that|about|the)\b|\blet\s+(?!me\b|us\b)\w+\s+know\b|\b(send|share|pass on)\b[^.!?]{0,40}\bupdate\b|\bloop\s+\w+\s+in\b|\bkeep\s+(?!me\b|us\b)\w+\s+(posted|updated|informed)\b/i;

/**
 * Relative days and clock times: "tomorrow", "next fri", "at 4pm", "18:30".
 * The bare form requires a colon — "3.50" is an acreage or a price far more
 * often than it is half past three.
 */
const TIME_CUE =
  /\b(tomorrow|today|tonight|day after|(this|next|coming) (week|month|mon|tue|wed|thu|fri|sat|sun)[a-z]*|at \d{1,2}([:.]\d{2})?\s?(am|pm)?|\d{1,2}\s?(am|pm)|\d{1,2}:\d{2})\b/i;

/**
 * Calendar dates: "30th July 2026", "Jul 30", "30/07/2026", "on Friday".
 * A named day or a written-out date is how anyone books more than a week
 * out, and the relative-day cues above cannot express it.
 *
 * The numeric form takes a slash, or dashes with a year — a bare "2-3" is
 * a budget range ("2-3 crore"), not the second of March.
 */
const DATE_CUE =
  /\b(\d{1,2}(st|nd|rd|th)? (jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*|(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* \d{1,2}(st|nd|rd|th)?|\d{1,2}\/\d{1,2}(\/\d{2,4})?|\d{1,2}-\d{1,2}-\d{2,4}|(mon|tues|wednes|thurs|fri|satur|sun)day)\b/i;

const INBOUND_VISIT_REQUEST =
  /\b(?:arrange|book|schedule|fix|set\s*up)\s+(?:a\s+|the\s+)?(?:(?:property|site)\s+)?visit\b|\b(?:want|would like|need|like)\s+to\s+(?:visit|view|see)\b|\binterested\s+in\s+(?:visiting|viewing|seeing)\b|\bcan\s+(?:we|i)\s+(?:visit|view)\b/i;
const VISIT_PROMPT =
  /property visit details|visit date and time|visit time|visit date/i;
const VISIT_DATE_CUE =
  /\b(?:today|tomorrow|day after tomorrow|in\s+\d+\s+days?|(?:this|next|coming)\s+(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b|\b\d{1,2}(?:st|nd|rd|th)?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2}(?:st|nd|rd|th)?\b|\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b/i;
const VISIT_TIME_CUE =
  /\b(?:at\s*)?\d{1,2}(?::\d{2})?\s*(?:am|pm)\b|\b\d{1,2}:\d{2}\b/i;

const AVAILABILITY_CONDITION =
  /\bif\s+(?:u|you|there)\s+(?:have|has|got|get|find|is|are)\s+(?:a|an|any|some|something|anything)\b|\bif\s+(?:any|some)(?:thing|one)?\b|\bif\s+(?:(?:it|that|this|the\s+\w+)\s*(?:is|'s)\s+)?(?:still\s+)?available\b|\b(?:let\s+me\s+know|message\s+me|tell\s+me|inform\s+me)\s+if\b/i;
const PROPERTY_SEARCH =
  /\b(?:looking|searching)\s+(?!forward\b)(?:out\s+)?(?:for\s+)?(?:a\s+|an\s+|some\s+|any\s+)?(?:\d+(?:\.\d+)?\s*(?:bhk|rk|bed|cr|crore|lakh|lac|sq|acre|cent|gunta)|(?:propert\w*|flats?|apartments?|villas?|plots?|sites?|houses?|homes?|land|units?|options?)\b(?!\s+(?:visit|viewing|tour)))/i;
const INBOUND_CONFIRMATION = /noted your request|updated your request/i;
const LOOSE_CLOCK_TIME =
  /\bat\s+\d{1,2}\b|\b\d{1,2}\s*o'?\s*clock\b|\b(?:noon|midday|midnight)\b|\bhalf\s+past\s+\d{1,2}\b/i;
const LEAD_CHANGE_CUE =
  /\b(?:reschedul\w*|postpon\w*|prepon\w*|instead|make\s+it|change|shift|move|different\s+(?:time|day|date))\b/i;

export function isAvailabilityConditionedRequest(text: string): boolean {
  const value = text.trim();
  return AVAILABILITY_CONDITION.test(value) || PROPERTY_SEARCH.test(value);
}

export function isInboundVisitRequest(text: string): boolean {
  const value = text.trim();
  return INBOUND_VISIT_REQUEST.test(value) || isVisitAnnouncement(value);
}

export function missingVisitDetails(text: string): Array<'date' | 'time'> {
  const missing: Array<'date' | 'time'> = [];
  if (!VISIT_DATE_CUE.test(text)) missing.push('date');
  if (!VISIT_TIME_CUE.test(text)) missing.push('time');
  return missing;
}

const ARRIVAL_CUE =
  /\b(?:coming|reaching|arriving|heading)\s+(?:(?:over|there|here|now|today|tomorrow|tonight|soon|shortly)\b|(?:to|for|in|at|by|with|around|within|on)\b)|\bon\s+(?:my|our|the)\s+way\b|(?:\b(?:will|shall)|['’]ll)\s+(?:come|reach|visit|be\s+there|drop\s+(?:by|in))\b(?!\s+back)/i;
const ON_SITE_CUE =
  /\b(?:i|we)\s+(?:(?:have|just|already)\s+)*reached\s+(?:at\s+)?(?:the\s+|your\s+|this\s+)?(?:site|property|plot|location|gate|flat|apartment|villa|building|project|there|here)\b|\b(?:i\s+am|i['’]?m|we\s+are|we['’]?re)\s+(?:waiting\s+)?(?:at|outside|near|in\s+front\s+of)\s+(?:the\s+|your\s+)?(?:site|property|plot|location|gate|flat|apartment|villa|building|project)\b/i;
const VISIT_TARGET =
  /\b(?:site|property|plot|flat|apartment|villa|house|location)\b|\b(?:a|the|for)\s+visit\b|\b(?:see|visit)\s+(?:it|this|that)\b/i;
const VISIT_VERB_CUE = /(?:\b(?:will|shall)|['’]ll)\s+visit\b/i;
const NEGATED_ARRIVAL =
  /\b(?:not|never|no\s+longer|cannot|unable\s+to|(?:ca|wo|did|could|is|are|was|do|does)n['’]?t|cant|wont)\b(?!\s+(?:worry|bother|hesitate|forget|go|leave|wait|mind)\b)[^.,;!?\n]{0,25}\b(?:com(?:e|ing)|reach\w*|arriv\w*|visit\w*|head\w*|mak(?:e|ing)\s+it)\b/i;
const THIRD_PARTY_ARRIVAL =
  /\b(?:(?:your|ur|the)\s+(?:agent|team|people|person|guy|executive|staff|manager|representative|broker|owner|seller|landlord)|agent|owner|seller|landlord|broker|someone|somebody|anyone|nobody)\s+(?:(?:is|are|was|will|shall|has|have|should|can)\s+)?(?:be\s+)?(?:coming|reaching|arriving|heading|come|reach|visit|on\s+(?:the|his|her|their)\s+way)\b/i;
const OTHER_DESTINATION =
  /\b(?:office|meeting|meet|discussion|registration|agreement|bank|home|work|airport|station|hospital|school)\b/i;
const FIGURE_SUBJECT =
  /\b(?:price|pricing|rent|rental|rate|amount|cost|total|value|emi|budget|deal|offer|quote|figure|loan|discount)\b[^.,!?\n]{0,25}\b(?:coming|comes?|reaching)\b|\b(?:coming|comes)\s+(?:in\s+at|to|at|around)\s+(?:rs\.?\s*|₹\s*)?\d/i;
const INTERROGATIVE_OPENER =
  /^(?:is|are|when|who|what|where|how|can|could|do|does|did|should)\b(?!['’]t)/i;
const RELATIVE_ARRIVAL =
  /\b(?:in|within)\s+(?:(?:another|the\s+next|next|about|around|approx(?:imately)?|just)\s+)*(?:(\d{1,3}(?:\.\d)?)\s*(?:(?:-|to)\s*\d{1,3}\s*)?|(an?|one|two|three|half\s+an?)\s+)(hours?|hrs?|minutes?|mins?)\b/i;
const IMMINENT_ARRIVAL =
  /\bon\s+(?:my|our|the)\s+way\b|\b(?:coming|reaching|leaving|starting|started|heading)\s+(?:right\s+)?now\b|\bnow\s+(?:coming|reaching|leaving|starting)\b|\balmost\s+there\b/i;
const SELF_ARRIVAL =
  /(?:^|[.,;!\n]\s*|\b(?:i|we)\s+|\b(?:i|we)['’](?:m|re|ll)\s+|\bim\s+)(?:(?:am|are|will|shall|be|just|now|also|already|almost|sir|madam|ok|okay|yes|sure|hi|hello)\s+)*(?:coming|reaching|arriving|heading|leaving|starting|started|come|reach|there|drop)\b|\bon\s+(?:my|our)\s+way\b/i;
const PAST_TIME_MARKER =
  /\b(?:yesterday|day\s+before|last\s+(?:time|week|month|night|evening|(?:mon|tues|wednes|thurs|fri|satur|sun)day)|earlier|previously|ago)\b/i;
const ARRIVAL_WORD_COUNTS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
};

export function isVisitAnnouncement(text: string): boolean {
  const value = text.trim();
  if (!value || value.includes('?') || INTERROGATIVE_OPENER.test(value))
    return false;
  if (
    NEGATED_ARRIVAL.test(value) ||
    THIRD_PARTY_ARRIVAL.test(value) ||
    FIGURE_SUBJECT.test(value) ||
    PAST_TIME_MARKER.test(value)
  )
    return false;
  if (ON_SITE_CUE.test(value)) return true;
  if (!ARRIVAL_CUE.test(value)) return false;
  if (VISIT_TARGET.test(value)) return true;
  if (OTHER_DESTINATION.test(value) || !SELF_ARRIVAL.test(value)) return false;
  if (/\bthere\b/i.test(value)) return true;
  return (
    !VISIT_VERB_CUE.test(value) &&
    (RELATIVE_ARRIVAL.test(value) || IMMINENT_ARRIVAL.test(value))
  );
}

export function isImminentArrival(text: string): boolean {
  return ON_SITE_CUE.test(text) || IMMINENT_ARRIVAL.test(text);
}

export function relativeArrivalTime(
  text: string,
  now: Date = new Date()
): Date | null {
  const match = text.match(RELATIVE_ARRIVAL);
  if (!match) return null;
  const word = (match[2] || '').toLowerCase().replace(/\s+/g, ' ');
  const count = match[1]
    ? Number(match[1])
    : word.startsWith('half')
      ? 0.5
      : ARRIVAL_WORD_COUNTS[word];
  if (!count || !Number.isFinite(count)) return null;
  const hours = /^h/i.test(match[3]);
  const rest = text.slice((match.index ?? 0) + match[0].length);
  const tail = rest.match(
    /^\s*(?:and\s+|,\s*)?(?:(\d{1,2})\s*(hours?|hrs?|minutes?|mins?)\b|(a\s+half)\b)/i
  );
  let extra = 0;
  if (tail) {
    if (tail[3]) extra = hours ? 30 : 0.5;
    else if (hours && /^m/i.test(tail[2])) extra = Number(tail[1]);
    else return null;
  }
  const minutes = Math.round(count * (hours ? 60 : 1) + extra);
  if (minutes < 1 || minutes > 24 * 60) return null;
  return new Date(now.getTime() + minutes * 60_000);
}

const SCHEDULE_NOUNS =
  '(?:site\\s+|property\\s+)?(?:visits?|appointments?|bookings?|meetings?)';
const BARE_SCHEDULE_QUERY = new RegExp(
  `^(?:(?:show|list|check|see|view|tell)\\s+(?:me\\s+)?)?(?:(?:my|our|the|all|any)\\s+)*(?:(?:upcoming|scheduled|booked|next)\\s+)*(?:${SCHEDULE_NOUNS}|schedule)(?:\\s+(?:please|pls|plz|today|tomorrow|this\\s+week|details|status))*[\\s?.!]*$`,
  'i'
);
const SCHEDULE_INQUIRY = new RegExp(
  [
    `\\b(?:when|what\\s+time|which\\s+(?:day|date|time))\\b[^.!?\\n]{0,20}(?:\\b(?:is|are|was)\\b|['’]s\\b)[^.!?\\n]{0,25}\\b${SCHEDULE_NOUNS}\\b`,
    `\\b(?:do|did|have)\\s+(?:i|we)\\s+(?:have|got|booked?)\\b[^.!?\\n]{0,30}\\b${SCHEDULE_NOUNS}\\b`,
    `\\b(?:what|which|how\\s+many)\\s+(?:\\w+\\s+){0,2}${SCHEDULE_NOUNS}\\b[^.!?\\n]{0,25}\\b(?:(?:do|did|have)\\s+(?:i|we)|for\\s+(?:me|us))\\b`,
    `\\b(?:is|are|was)\\s+(?:my|our)\\b[^.!?\\n]{0,25}\\b${SCHEDULE_NOUNS}\\b`,
    `\\b(?:my|our)\\s+(?:(?:upcoming|scheduled|booked|next)\\s+)?${SCHEDULE_NOUNS}\\b[^.!?\\n]{0,40}\\?`,
    `\\b(?:what|when|show|check)\\b[^.!?\\n]{0,20}\\b(?:my|our)\\s+schedule\\b`,
  ].join('|'),
  'i'
);

export function isLeadScheduleQuery(text: string): boolean {
  const value = text.trim();
  if (!value || isInboundVisitRequest(value)) return false;
  return BARE_SCHEDULE_QUERY.test(value) || SCHEDULE_INQUIRY.test(value);
}

/** Forwarded listings and portal leads — intake material, not events. */
const LISTING_SIGNAL =
  /\b(bhk|sqft|sq ?ft|crore|lakh|per sqft|facing|carpet|super built|listing|for sale|for rent)\b/gi;
const LEAD_FORWARD =
  /\b(is interested in|referred by|magicbricks|99acres|housing\.com)\b/i;

/** Cheap deterministic gate so we never burn AI credits on forwarded
 *  listings / lead texts. Requires a scheduling verb or an event verb
 *  with a WHEN, and backs off when the text smells like intake material.
 *  Passing only buys an AI parse — `intent: 'none'` still falls through
 *  to the intake flows, so this errs toward letting a request in. */
export function looksLikeSchedulingText(text: string): boolean {
  const t = text.toLowerCase().trim();
  if (!t) return false;

  const taskList = isDictatedTaskList(t);

  // Verb and WHEN are tested independently rather than as one ordered
  // pattern: "on Monday, meet the lawyer" is the same request as "meet
  // the lawyer on Monday", and a WhatsApp message often wraps the two
  // onto separate lines.
  const explicit =
    SCHEDULING_VERB.test(t) ||
    TASK_PREFIX.test(t) ||
    NOTIFY_VERB.test(t) ||
    taskList;
  const verbWithWhen =
    EVENT_VERB.test(t) && (TIME_CUE.test(t) || DATE_CUE.test(t));
  if (!explicit && !verbWithWhen) return false;

  // "Remind me" / "schedule" / "task:" is the user saying it outright, so
  // it survives the back-offs below.
  const statedOutright =
    /\b(remind me|schedule)\b/i.test(t) || TASK_PREFIX.test(t) || taskList;
  if (statedOutright) return true;

  // A long listing-style forward wins even if it mentions "visit".
  const listingSignals = (t.match(LISTING_SIGNAL) || []).length;
  if (listingSignals >= 2) return false;

  // So does a forwarded lead that happens to say "call him on Monday" —
  // it has to reach contact ingestion, which is what these same phrases
  // gate there (chatbot-engine's hasContactKeywords).
  if (LEAD_FORWARD.test(t)) return false;

  return true;
}

export function isAgendaCommand(text: string): boolean {
  return /^(today|agenda|my day|schedule\??|today'?s schedule)$/i.test(
    text.trim()
  );
}

/**
 * A dictated to-do list, split into its items.
 *
 * "Add for today's task 1) … 2) … 3) …" is one message carrying three
 * separate jobs, and everything downstream resolves exactly one draft —
 * so without this the second and third items are swallowed into the
 * first one's title.
 *
 * Deterministic and free. The numbering is the author's own structure;
 * paying for an AI call to rediscover it would be paying to be told
 * what the text already says.
 *
 * Only a run that actually counts 1, 2, 3 splits. That is what keeps
 * "12 acres" and a lone "2)" out of it, and it is why the marker has to
 * be followed by a separator and a space — a bare number is a quantity
 * far more often than it is a heading.
 *
 * Numbers win, and while a numbered run exists the lettered markers
 * inside it are left alone: "3) Followup with X regarding a) … b) …"
 * is one job with two things to raise, not three jobs.
 *
 * Letters only split when there is NO numbered run at all — "Add to
 * the todo list - Work on Dinakar site a) Cleaning up the site b) E
 * khata", which is two jobs and was reaching the classifier as
 * "I couldn't tell what that was". The words before the first letter
 * are carried onto each item, because "Cleaning up the site" on its
 * own does not say which site.
 *
 * Returns [] when there is no list, which leaves the single-draft path
 * exactly as it was.
 */
export function splitTaskList(text: string): string[] {
  const t = (text || '').trim();
  if (!t) return [];

  const numbered = markerRun(
    t,
    /(?:^|[\s.,;])(\d{1,2})\s*[).:]\s+/g,
    (raw, i) => Number(raw) === i + 1
  );
  if (numbered.length >= 2) return sliceItems(t, numbered);

  // A letter needs no space after its bracket ("b)E khata"), because
  // unlike a digit it is never part of the value that follows.
  const lettered = markerRun(
    t,
    /(?:^|[\s.,;(])([a-z])\s*[).:]\s*/gi,
    (raw, i) => raw.toLowerCase().charCodeAt(0) === 97 + i
  );
  if (lettered.length < 2) return [];

  // "Add to the todo list - Work on Dinakar site" → "Work on Dinakar
  // site". The declaration is scaffolding; what follows it is the
  // subject the lettered parts belong to.
  const lead = t
    .slice(0, lettered[0].at)
    .replace(/^.*?\b(task|todo|to-do)s?\b(\s+list\b)?\s*[-:–—]?\s*/i, '')
    .trim()
    .replace(/[-–—:,.\s]+$/, '')
    .trim();

  return sliceItems(t, lettered).map((item) =>
    lead ? `${lead} — ${item}` : item
  );
}

/** Positions of a marker sequence that actually counts from its start. */
function markerRun(
  t: string,
  pattern: RegExp,
  inSequence: (raw: string, index: number) => boolean
): { at: number; from: number }[] {
  const hits: { at: number; from: number }[] = [];
  let m: RegExpExecArray | null;
  while ((m = pattern.exec(t)) !== null) {
    if (!inSequence(m[1], hits.length)) continue;
    hits.push({ at: m.index, from: m.index + m[0].length });
  }
  return hits;
}

function sliceItems(t: string, hits: { at: number; from: number }[]): string[] {
  return hits
    .map((h, i) =>
      t.slice(h.from, i + 1 < hits.length ? hits[i + 1].at : undefined)
    )
    .map((s) =>
      s
        .trim()
        .replace(/[.,;\s]+$/, '')
        .trim()
    )
    .filter(Boolean);
}

/**
 * Text that is unmistakably a dictated to-do list: it either says so,
 * or starts a numbered run with an action.
 *
 * Strong enough to interrupt an intake draft. The ordinary scheduling
 * pre-filter is not — "site visit" inside a correction to a listing is
 * describing the listing — which is why the intercept normally stands
 * down while a draft is mid-flight. A message that declares itself a
 * task list and then numbers the tasks is not a correction to anything.
 *
 * Without this the first misroute was self-perpetuating: a listing
 * draft opened by a task list swallowed the next task list as an edit,
 * refreshing its own timeout each time, so it never expired and the
 * calendar never saw another one.
 */
export function isDictatedTaskList(text?: string | null): boolean {
  const t = (text || '').trim();
  if (!t) return false;
  const items = splitTaskList(t);
  return (
    items.length >= 2 && (TASK_PREFIX.test(t) || ACTION_ITEM.test(items[0]))
  );
}

interface AgendaEvent {
  title: string;
  event_type: string | null;
  start_time: string;
  location: string | null;
  status: string;
  contact?: AgendaContact | AgendaContact[] | null;
  property?: AgendaProperty | AgendaProperty[] | null;
}

interface AgendaTodo {
  title: string;
  priority: string;
  /** Null for "do it whenever" — a voice note that named no day. Those
   *  tasks still belong on the agenda, under their own heading, or the
   *  card's "Reply *today* to see your day's schedule" is a lie. */
  due_date?: string | null;
  contact?: AgendaContact | AgendaContact[] | null;
  property?: AgendaProperty | AgendaProperty[] | null;
}

/** Undated tasks shown before the list is truncated — enough to be
 *  useful, not so many that a long backlog buries the actual day. */
const MAX_UNDATED_TODOS = 5;

/** Dated tasks shown in the message. WhatsApp caps a text at 4096
 *  characters; the PDF carries the full list. */
const MAX_DATED_TODOS = 25;

/** Budget under WhatsApp's 4096-character text limit, with headroom
 *  for the greeting the morning digest puts in front. */
const MAX_AGENDA_CHARS = 3900;

const MAX_ITEM_CHARS = 160;

const AGENDA_RULE = '━━━━━━━━━━━━━━';

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function byPriority<T extends { priority: string }>(items: T[]): T[] {
  const rank = (p: string) => (p === 'high' ? 0 : p === 'low' ? 2 : 1);
  return [...items].sort((a, b) => rank(a.priority) - rank(b.priority));
}

function clip(text: string, max = MAX_ITEM_CHARS): string {
  const chars = [...text];
  return chars.length > max
    ? `${chars
        .slice(0, max - 1)
        .join('')
        .trimEnd()}…`
    : text;
}

function detailLines(
  siteUrl: string | null,
  title: string,
  shown: string,
  contact: AgendaContact | null,
  property: AgendaProperty | null,
  location?: string | null
): string[] {
  const named = property?.title?.trim();
  const place = named && shown.includes(named) ? null : propertyLine(property);
  return [
    contactLine(contact),
    place ? clip(place) : null,
    location ? `📌 ${clip(location, 120)}` : null,
    agendaLinkLine(siteUrl, title, contact, property),
  ]
    .filter((l): l is string => l !== null)
    .map((l) => `      ${l}`);
}

function todoLines(
  t: AgendaTodo,
  siteUrl: string | null,
  dayStartIso: string | null
): string[] {
  const contact = unwrapRelation(t.contact);
  const property = unwrapRelation(t.property);
  const late = overdueLine(t.due_date, dayStartIso);
  const title = clip(
    agendaItemTitle(t.title, contact, property, { overdue: late !== null })
  );
  const head = t.priority === 'high' ? `🔴 *${title}*` : `🔹 ${title}`;
  return [
    head,
    ...(late ? [`      ${late}`] : []),
    ...detailLines(siteUrl, t.title, title, contact, property),
  ];
}

function eventLines(ev: AgendaEvent, siteUrl: string | null): string[] {
  const time = new Date(ev.start_time).toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
  const emoji = EVENT_TYPE_EMOJI[ev.event_type || 'other'] || '🗓';
  return [
    `${emoji} *${time}* — ${clip(ev.title)}`,
    ...detailLines(
      siteUrl,
      ev.title,
      ev.title,
      unwrapRelation(ev.contact),
      unwrapRelation(ev.property),
      ev.location
    ),
  ];
}

export function formatAgendaMessage(
  dateLabel: string,
  events: AgendaEvent[],
  todos: AgendaTodo[],
  options: {
    pdfUrl?: string | null;
    siteUrl?: string | null;
    dayStartIso?: string | null;
  } = {}
): string {
  const siteUrl =
    options.siteUrl === undefined
      ? process.env.NEXT_PUBLIC_SITE_URL ||
        process.env.NEXT_PUBLIC_APP_URL ||
        null
      : options.siteUrl;
  const dayStartIso = options.dayStartIso ?? null;
  const header = `🗓 *Your schedule — ${dateLabel}*`;

  const active = events.filter((e) => e.status === 'scheduled');
  const dated = byPriority(todos.filter((t) => t.due_date != null));
  const undated = byPriority(todos.filter((t) => t.due_date == null));
  const urgent = dated.filter((t) => t.priority === 'high').length;

  if (active.length === 0 && todos.length === 0) {
    return [
      header,
      '',
      'Nothing scheduled. Enjoy the breather — or send me a voice note to line something up. 🎙',
    ].join('\n');
  }

  const summary = [
    active.length > 0 ? plural(active.length, 'appointment') : null,
    dated.length > 0 ? plural(dated.length, 'task') : null,
    urgent > 0 ? `${urgent} high priority` : null,
  ].filter(Boolean);
  const moreWhere = options.pdfUrl
    ? 'in the PDF below'
    : 'on the Calendar page';

  const render = (shown: {
    events: number;
    dated: number;
    undated: number;
  }) => {
    const lines: string[] = [header];
    if (summary.length > 0) lines.push(`_${summary.join(' · ')}_`);

    if (active.length > 0) {
      lines.push('', AGENDA_RULE, '📅 *Appointments*');
      for (const ev of active.slice(0, shown.events)) {
        lines.push('', ...eventLines(ev, siteUrl));
      }
      const hidden = active.length - shown.events;
      if (hidden > 0) lines.push('', `_+${hidden} more ${moreWhere}._`);
    }

    if (dated.length > 0) {
      lines.push('', AGENDA_RULE, `✅ *Tasks due:* ${dated.length}`);
      for (const t of dated.slice(0, shown.dated)) {
        lines.push('', ...todoLines(t, siteUrl, dayStartIso));
      }
      const hidden = dated.length - shown.dated;
      if (hidden > 0) lines.push('', `_+${hidden} more ${moreWhere}._`);
    }

    if (undated.length > 0) {
      lines.push('', AGENDA_RULE, '📌 *No date set:*');
      for (const t of undated.slice(0, shown.undated)) {
        lines.push('', ...todoLines(t, siteUrl, dayStartIso));
      }
      const hidden = undated.length - shown.undated;
      if (hidden > 0) lines.push('', `_+${hidden} more ${moreWhere}._`);
    }

    if (options.pdfUrl) {
      lines.push('', AGENDA_RULE, '📄 *Download as PDF:*', options.pdfUrl);
    }
    return lines.join('\n');
  };

  const shown = {
    events: active.length,
    dated: Math.min(dated.length, MAX_DATED_TODOS),
    undated: Math.min(undated.length, MAX_UNDATED_TODOS),
  };
  let text = render(shown);
  while (text.length > MAX_AGENDA_CHARS) {
    if (shown.undated > 0) shown.undated--;
    else if (shown.dated > 0) shown.dated--;
    else if (shown.events > 0) shown.events--;
    else break;
    text = render(shown);
  }
  return text;
}

/** Confirmation sent back to a lead whose inbound message we turned
 *  into an appointment. Deliberately non-committal — the event lands on
 *  the agent's calendar and the agent confirms — and phrased for the
 *  contact, not the Engine owner. */
export function formatInboundConfirmation(params: {
  contactName: string | null;
  title: string;
  eventType: string;
  startIso: string;
  propertyTitle: string | null;
  location: string | null;
  updated?: boolean;
  note?: string | null;
}): string {
  const titleText = params.title.toLowerCase();
  const repeatsTitle = (value: string | null) =>
    !value || titleText.includes(value.trim().toLowerCase());
  const when = new Date(params.startIso).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
  const emoji = EVENT_TYPE_EMOJI[params.eventType] || '🗓';
  return [
    `Hi ${params.contactName || 'there'},`,
    '',
    params.updated
      ? "🗓 *I've updated your request:*"
      : "🗓 *I've noted your request:*",
    `${emoji} ${params.title}`,
    `🕐 ${when}`,
    repeatsTitle(params.propertyTitle) ? null : `🏡 ${params.propertyTitle}`,
    repeatsTitle(params.location) ? null : `📌 ${params.location}`,
    params.note ? `📝 "${params.note}"` : null,
    '',
    'Our team will confirm shortly. Reply here if you need a different time.',
  ]
    .filter((l): l is string => l !== null)
    .join('\n');
}

/** Current hour-of-day in IST (0-23). hourCycle 'h23' avoids the
 *  Intl quirk where hour12:false can render midnight as "24". */
export function istHourOf(now: Date = new Date()): number {
  return Number(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      hourCycle: 'h23',
    }).format(now)
  );
}

/** IST midnight-to-midnight window for a given instant. */
export function istDayWindow(now: Date = new Date()): {
  startIso: string;
  endIso: string;
  label: string;
} {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  const start = new Date(`${parts}T00:00:00+05:30`);
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  const label = now.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    weekday: 'long',
    day: 'numeric',
    month: 'short',
  });
  return { startIso: start.toISOString(), endIso: end.toISOString(), label };
}

async function hardBurn(
  accountId: string,
  feature: AiFeatureKey
): Promise<boolean> {
  try {
    const result = await burnCredits(
      accountId,
      feature,
      AI_FEATURE_COSTS[feature],
      { hardBlock: true }
    );
    return result.success;
  } catch (err) {
    console.error(
      `[wa-scheduler] burn failed (fail-open) for '${feature}':`,
      err
    );
    return true;
  }
}

async function replyAndLog(params: {
  phoneNumberId: string;
  accessToken: string;
  toPhone: string;
  conversationId: string;
  text: string;
}): Promise<string | null> {
  const sendRes = await sendTextMessage({
    phoneNumberId: params.phoneNumberId,
    accessToken: params.accessToken,
    to: params.toPhone,
    text: params.text,
  });
  const { error } = await supabaseAdmin()
    .from('messages')
    .insert({
      conversation_id: params.conversationId,
      sender_type: 'bot',
      content_type: 'text',
      content_text: params.text,
      message_id: sendRes.messageId || `bot-${Date.now()}`,
      status: 'sent',
      created_at: new Date().toISOString(),
    });
  if (error) {
    console.error('[wa-scheduler] Failed to log bot reply:', error);
  }
  await supabaseAdmin()
    .from('conversations')
    .update({
      last_message_text: params.text,
      last_message_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      awaiting_reply: false,
    })
    .eq('id', params.conversationId);
  return sendRes.messageId || null;
}

export interface SchedulingEditParams {
  target: { entityType: 'appointment' | 'todo'; entityId: string };
  instruction: string;
  contactRecord: { id: string; phone: string };
  conversation: { id: string };
  accountId: string;
  userId: string;
  accessToken: string;
  phoneNumberId: string;
  now?: Date;
}

/** Scheduled is the source of truth for editability. An overdue event is
 *  deliberately still open so the owner can complete, cancel, reschedule,
 *  or correct it from the reminder that offers those exact actions. */
function isEditableAppointment(row: { status: string }): boolean {
  return row.status === 'scheduled';
}

function hasPropertyCorrection(text: string): boolean {
  return /\b(prop(?:erty)?[-\s#]*\d+|property|plot|site|house|home|apartment|flat|building|land|villa|layout)\b/i.test(
    text
  );
}

function normalizeCompactMeridiemTime(text: string): string {
  return text.replace(
    /\b(\d{1,2})(\d{2})\s*(am|pm)\b/gi,
    (match, hourText, minuteText, meridiem) => {
      const hour = Number(hourText);
      const minute = Number(minuteText);
      if (hour < 1 || hour > 12 || minute > 59) return match;
      return `${hour}:${minuteText} ${String(meridiem).toLowerCase()}`;
    }
  );
}

function utcIsoToIstLocal(value: string | null): string | null {
  if (!value) return null;
  const instant = new Date(value);
  if (Number.isNaN(instant.getTime())) return value;
  return new Date(instant.getTime() + 330 * 60_000).toISOString().slice(0, 16);
}

function hasScheduleTimeCorrection(text: string): boolean {
  return /\b(today|tomorrow|tonight|morning|afternoon|evening|night|noon|midnight|day after tomorrow|next (?:week|month|mon|tue|wed|thu|fri|sat|sun)[a-z]*|this (?:mon|tue|wed|thu|fri|sat|sun)[a-z]*|(?:mon|tues|wednes|thurs|fri|satur|sun)day|\d{1,2}(?:st|nd|rd|th)?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2}(?:st|nd|rd|th)?|\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?|\d{1,2}(?::\d{2})?\s*(?:am|pm)|\d{1,2}:\d{2}|reschedul\w*|postpon\w*|change (?:the )?(?:date|time)|move (?:it|this|the (?:event|appointment|meeting|task))|shift (?:it|this|the (?:event|appointment|meeting|task)))\b/i.test(
    text
  );
}

function hasUnspecifiedScheduleTimeComplaint(text: string): boolean {
  return /\b(?:wrong|incorrect|mistaken)\s+(?:date|day|time)|\b(?:date|day|time)\s+(?:is|was|looks?)\s+(?:wrong|incorrect|mistaken)\b/i.test(
    text
  );
}

/**
 * A quote-reply on a confirmation card ("change this to Monday 5pm").
 * Edits the row that card announced. Returns 'edited' when the row was
 * updated, 'stale' when it is gone or no longer editable — the caller
 * then falls through to the normal create path, so the correction still
 * lands as a fresh event and the user is told which happened.
 */
export async function applySchedulingEdit(
  params: SchedulingEditParams
): Promise<'edited' | 'stale' | 'skipped'> {
  const {
    target,
    instruction,
    contactRecord,
    conversation,
    accountId,
    accessToken,
    phoneNumberId,
  } = params;
  const now = params.now || new Date();
  const admin = supabaseAdmin();
  const table = target.entityType === 'appointment' ? 'appointments' : 'todos';

  const { data: row, error } = await admin
    .from(table)
    .select('*')
    .eq('id', target.entityId)
    .eq('account_id', accountId)
    .maybeSingle();
  if (error) {
    console.error('[wa-scheduler] edit target fetch failed:', error);
    return 'skipped';
  }
  if (!row) return 'stale';

  // ── "This is already done." ──────────────────────────────────
  // Closing the event out, ahead of the reschedule parse and ahead of
  // the editability window: an outcome is reported AFTER the thing
  // happened, and isEditableAppointment deliberately refuses anything
  // past its end time. Applying the same rule here would reject every
  // report that arrived at the only moment it could be true.
  //
  // Free — no model call, and the agent's own sentence is the outcome.
  if (target.entityType === 'appointment' && row.status === 'scheduled') {
    const reported = parseEventOutcome(instruction);
    if (reported) {
      const { error: outcomeErr } = await admin
        .from('appointments')
        .update({
          status: reported.status,
          // Kept for a completion only. A cancelled visit has no
          // outcome — nothing happened to report on — and writing the
          // cancellation sentence into the feedback field would put it
          // in front of an agent later as if it were one.
          ...(reported.status === 'completed'
            ? { outcome: reported.outcome }
            : {}),
        })
        .eq('id', target.entityId)
        .eq('account_id', accountId);
      if (outcomeErr) {
        console.error('[wa-scheduler] outcome update failed:', outcomeErr);
        return 'skipped';
      }

      const closedWamid = await replyAndLog({
        phoneNumberId,
        accessToken,
        toPhone: contactRecord.phone,
        conversationId: conversation.id,
        text: [
          reported.status === 'completed'
            ? '✅ *Marked done on your calendar*'
            : '🚫 *Cancelled on your calendar*',
          `🗓 ${row.title as string}`,
          reported.status === 'completed' ? `📝 ${reported.outcome}` : null,
          '',
          '_Reply to this message to correct it._',
        ]
          .filter((l): l is string => l !== null)
          .join('\n'),
      });
      await recordBotTarget({
        accountId,
        waMessageId: closedWamid,
        entityType: 'appointment',
        entityId: target.entityId,
        client: admin,
      });
      return 'edited';
    }
  }

  if (target.entityType === 'appointment') {
    if (!isEditableAppointment(row as { status: string })) {
      return 'stale';
    }
  } else if (row.completed) {
    return 'stale';
  }

  const normalizedInstruction = normalizeCompactMeridiemTime(instruction);
  const scheduleTimeWasCorrected = hasScheduleTimeCorrection(
    normalizedInstruction
  );

  if (
    target.entityType === 'appointment' &&
    hasUnspecifiedScheduleTimeComplaint(instruction) &&
    !scheduleTimeWasCorrected
  ) {
    const clarificationWamid = await replyAndLog({
      phoneNumberId,
      accessToken,
      toPhone: contactRecord.phone,
      conversationId: conversation.id,
      text: [
        '🕐 *What is the correct date or time?*',
        `🗓 ${row.title as string}`,
        '',
        '_Reply with something like “4:30 pm” or “tomorrow at 4:30 pm”._',
      ].join('\n'),
    });
    await recordBotTarget({
      accountId,
      waMessageId: clarificationWamid,
      entityType: target.entityType,
      entityId: target.entityId,
      client: admin,
    });
    return 'edited';
  }

  if (!(await hardBurn(accountId, 'event_parse'))) {
    if (await claimCreditsLockedNotice(accountId, conversation.id)) {
      await replyAndLog({
        phoneNumberId,
        accessToken,
        toPhone: contactRecord.phone,
        conversationId: conversation.id,
        text: "🔒 *Out of AI credits — that correction wasn't applied.* Buy more credits or upgrade your plan from the dashboard.",
      });
    }
    return 'skipped';
  }

  const [{ data: members }, { data: contacts }, { data: properties }] =
    await Promise.all([
      admin
        .from('profiles')
        .select('user_id, full_name')
        .eq('account_id', accountId),
      admin
        .from('contacts')
        .select('id, name, phone, last_inquired_property_id')
        .eq('account_id', accountId),
      admin
        .from('properties')
        .select('id, title, property_code, location, sublocality')
        .eq('account_id', accountId),
    ]);

  const currentContact = (contacts || []).find(
    (contact) => contact.id === row.contact_id
  );
  const currentProperty = (properties || []).find(
    (property) => property.id === row.property_id
  );

  let draft: ParsedEventDraft;
  try {
    draft = await parseEventUpdate({
      current: {
        title: row.title as string,
        event_type: (row.event_type as string) ?? null,
        start_time: utcIsoToIstLocal(
          (row.start_time as string) ?? (row.due_date as string) ?? null
        ),
        end_time: utcIsoToIstLocal((row.end_time as string) ?? null),
        location: (row.location as string) ?? null,
        agenda: (row.agenda as string) ?? (row.description as string) ?? null,
        contact_name: (currentContact?.name as string | null) ?? null,
        property_hint: currentProperty
          ? [
              currentProperty.property_code,
              currentProperty.title,
              currentProperty.location,
            ]
              .filter(Boolean)
              .join(' · ')
          : null,
      },
      instruction: normalizedInstruction,
      memberNames: (members || [])
        .map((m) => m.full_name)
        .filter(Boolean) as string[],
      now,
    });
  } catch (err) {
    console.error('[wa-scheduler] edit parse failed:', err);
    return 'skipped';
  }

  if (draft.intent === 'none') return 'skipped';

  const startIso = istLocalToUtcIso(draft.start_time);
  let endIso = istLocalToUtcIso(draft.end_time);
  if (startIso && !endIso) {
    endIso = new Date(
      new Date(startIso).getTime() + (draft.duration_minutes || 60) * 60 * 1000
    ).toISOString();
  }

  const resolvedContact = resolveByName(
    draft.contact_name,
    (contacts || []) as SchedulerContact[],
    (contact) => contact.name || ''
  );
  const resolvedProperty = resolveByName(
    draft.property_hint,
    (properties || []) as SchedulerProperty[],
    (property) =>
      `${property.property_code || ''} ${property.title || ''} ${property.location || ''} ${property.sublocality || ''}`
  );
  const propertyWasCorrected = hasPropertyCorrection(instruction);
  const persistedStart =
    (row.start_time as string) ?? (row.due_date as string) ?? null;

  if (scheduleTimeWasCorrected && !startIso) {
    const clarificationWamid = await replyAndLog({
      phoneNumberId,
      accessToken,
      toPhone: contactRecord.phone,
      conversationId: conversation.id,
      text: [
        '🕐 *I couldn’t understand the new date or time, so I didn’t change it.*',
        `🗓 ${row.title as string}`,
        '',
        '_Reply with something like “4:30 pm” or “tomorrow at 4:30 pm”._',
      ].join('\n'),
    });
    await recordBotTarget({
      accountId,
      waMessageId: clarificationWamid,
      entityType: target.entityType,
      entityId: target.entityId,
      client: admin,
    });
    return 'edited';
  }

  const patch: Record<string, unknown> =
    target.entityType === 'appointment'
      ? {
          title: draft.title,
          event_type: draft.event_type,
          location: draft.location,
          ...(resolvedContact ? { contact_id: resolvedContact.id } : {}),
          ...(propertyWasCorrected
            ? { property_id: resolvedProperty?.id || null }
            : {}),
          ...(scheduleTimeWasCorrected && startIso
            ? {
                start_time: startIso,
                end_time: endIso || startIso,
                // A moved event has to re-arm its reminders, exactly as
                // the dashboard PUT route does when the time changes.
                reminder_morning_sent: false,
                reminder_1h_sent: false,
                agent_reminder_sent: false,
                reschedule_requested_at: null,
                client_confirmed_at: null,
              }
            : {}),
        }
      : {
          title: draft.title,
          priority: draft.priority,
          ...(scheduleTimeWasCorrected && startIso
            ? { due_date: startIso }
            : {}),
        };

  const { error: updErr } = await admin
    .from(table)
    .update(patch)
    .eq('id', target.entityId)
    .eq('account_id', accountId);
  if (updErr) {
    console.error('[wa-scheduler] edit update failed:', updErr);
    return 'skipped';
  }

  const emoji = EVENT_TYPE_EMOJI[draft.event_type] || '🗓';
  const displayedStart = scheduleTimeWasCorrected ? startIso : persistedStart;
  const when = displayedStart
    ? new Date(displayedStart).toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      })
    : null;

  const confirmationWamid = await replyAndLog({
    phoneNumberId,
    accessToken,
    toPhone: contactRecord.phone,
    conversationId: conversation.id,
    text: [
      target.entityType === 'appointment'
        ? '✏️ *Updated on your calendar*'
        : '✏️ *Task updated*',
      `${target.entityType === 'appointment' ? emoji : '📝'} ${draft.title}`,
      when ? `🕐 ${when}` : null,
      draft.location ? `📌 ${draft.location}` : null,
      '',
      '_Reply to this message again to make another change._',
    ]
      .filter((l): l is string => l !== null)
      .join('\n'),
  });
  // The new card becomes the editable one, so corrections can chain.
  await recordBotTarget({
    accountId,
    waMessageId: confirmationWamid,
    entityType: target.entityType,
    entityId: target.entityId,
    client: admin,
  });
  return 'edited';
}

export interface OwnerSchedulingParams {
  message: {
    id: string;
    type: string;
    audio?: { id: string; mime_type: string };
    context?: { id: string };
  };
  /** Set only by the classifier route in chatbot-engine, which has
   *  already decided this image is a scheduling request and downloaded
   *  the bytes. Its presence is what lets an image past the text
   *  pre-filter below. */
  image?: { buffer: Buffer; mimeType: string };
  contentText: string | null;
  contactRecord: { id: string; phone: string };
  conversation: { id: string };
  accountId: string;
  userId: string;
  accessToken: string;
  phoneNumberId: string;
}

/**
 * Returns true when the message was fully handled as a scheduling
 * interaction (event created, outcome recorded, agenda sent, or a
 * scheduling-specific error reply sent). Returns false to let the intake flows proceed.
 */
export async function tryHandleOwnerScheduling(
  params: OwnerSchedulingParams
): Promise<boolean> {
  const {
    message,
    image,
    contentText,
    contactRecord,
    conversation,
    accountId,
    userId,
    accessToken,
    phoneNumberId,
  } = params;
  const admin = supabaseAdmin();
  const text = contentText?.trim() || '';
  const isAudio = message.type === 'audio' && !!message.audio?.id;
  const isImage = !!image;

  // The chatbot engine transcribes an owner's voice note before routing
  // it, so the words usually arrive here already. Only a caller that
  // hands over raw audio still pays to transcribe it inside the parse.
  const needsAudioParse = isAudio && !text;

  // Free deterministic agenda command — no AI, no credits. Spoken
  // counts: "today" said out loud is the same request as typed.
  if (text && isAgendaCommand(text)) {
    const { startIso, endIso, label } = istDayWindow();
    const assignmentFilterId = String(userId).replace(/[\\"]/g, '\\$&');
    const [{ data: events }, { data: todos }] = await Promise.all([
      admin
        .from('appointments')
        .select(
          'account_id, title, event_type, start_time, location, status, contact:contacts(id, account_id, name, phone), property:properties(id, account_id, title, property_code)'
        )
        .eq('account_id', accountId)
        .or(
          `assigned_to.eq."${assignmentFilterId}",and(assigned_to.is.null,user_id.eq."${assignmentFilterId}"),and(user_id.eq."${assignmentFilterId}",remind_creator.eq.true)`
        )
        .gte('start_time', startIso)
        .lt('start_time', endIso)
        .order('start_time', { ascending: true }),
      // due_date IS NULL is included on purpose: a task dictated without
      // a day never compares true against a range, so it was invisible
      // to this reply on every day, not just today. That widens the set
      // enough that the same assignment scoping as appointments above is
      // now required — otherwise "today" would list the whole account's
      // undated backlog rather than this agent's.
      admin
        .from('todos')
        .select(
          'account_id, title, priority, due_date, contact:contacts(id, account_id, name, phone), property:properties(id, account_id, title, property_code)'
        )
        .eq('account_id', accountId)
        .eq('completed', false)
        .or(
          `assigned_to.eq."${assignmentFilterId}",and(assigned_to.is.null,user_id.eq."${assignmentFilterId}")`
        )
        .or(
          `due_date.is.null,and(due_date.gte.${startIso},due_date.lt.${endIso})`
        )
        .order('due_date', { ascending: true, nullsFirst: false }),
    ]);
    const reply = formatAgendaMessage(
      label,
      (events || []).map(withOwnLinks) as unknown as AgendaEvent[],
      (todos || []).map(withOwnLinks) as unknown as AgendaTodo[],
      {
        dayStartIso: startIso,
        pdfUrl: agendaPdfLinkFor({
          accountId,
          userId: userId,
          date: istDateOf(new Date(startIso)),
        }),
      }
    );
    await replyAndLog({
      phoneNumberId,
      accessToken,
      toPhone: contactRecord.phone,
      conversationId: conversation.id,
      text: reply,
    });
    return true;
  }

  // A dictated to-do list, filed item by item. Free and deterministic,
  // like the agenda command above: the author numbered the jobs, so the
  // only question left is when they are due.
  //
  // Gated on the text SAYING it is a task list, not merely on carrying
  // numbers — a forwarded listing with numbered floors is not an agenda.
  const listItems =
    !isImage && text && TASK_PREFIX.test(text) ? splitTaskList(text) : [];
  if (listItems.length >= 2) {
    // "today" is the only due date a list like this states, and it is
    // stated in the preamble rather than per item. Anything else is
    // left undated, which the agenda reply already surfaces.
    const dueIso = /\btoday\b/i.test(text) ? istDayWindow().endIso : null;
    const { data: createdTodos, error } = await admin
      .from('todos')
      .insert(
        listItems.map((title) => ({
          account_id: accountId,
          user_id: userId,
          assigned_to: userId,
          title: title.slice(0, 300),
          due_date: dueIso,
          priority: 'medium',
          completed: false,
          source: 'whatsapp',
        }))
      )
      .select('id');
    if (error) {
      console.error('[wa-scheduler] task list insert failed:', error);
      await replyAndLog({
        phoneNumberId,
        accessToken,
        toPhone: contactRecord.phone,
        conversationId: conversation.id,
        text: '⚠️ Something went wrong saving those tasks. Please try again or add them from the Calendar page.',
      });
      return true;
    }
    const reply = [
      `✅ *${createdTodos?.length ?? listItems.length} tasks added to your list*`,
      dueIso ? '🕐 Due today' : null,
      '',
      ...listItems.map((title, i) => `${i + 1}. ${title}`),
      '',
      "_Reply *today* anytime to see your day's schedule._",
    ]
      .filter((l): l is string => l !== null)
      .join('\n');
    await replyAndLog({
      phoneNumberId,
      accessToken,
      toPhone: contactRecord.phone,
      conversationId: conversation.id,
      text: reply,
    });
    return true;
  }

  // An image arrives here twice: first on this pre-classification pass
  // with no buffer, then again from the classifier route with one. Bail
  // on the first pass — the caption alone ("schedule this") would burn a
  // parse on text that isn't where the request actually is.
  if (!isImage && message.type === 'image') {
    return false;
  }

  // If quoting a message (e.g. morning digest or reminder card), fetch the quoted text
  let quotedContext: string | undefined;
  if (message.context?.id) {
    const { data: qMsg } = await admin
      .from('messages')
      .select('content_text')
      .eq('conversation_id', conversation.id)
      .eq('message_id', message.context.id)
      .maybeSingle();
    if (qMsg?.content_text) {
      quotedContext = qMsg.content_text;
    }
  }

  const isSchedulingOrOutcome =
    looksLikeSchedulingText(text) ||
    !!quotedContext ||
    /\b(called(?!\s+off)|spoke\s+(to|with)|talked\s+(to|with)|visited|met\s+(him|her|them|the|[a-z]+)|done|completed|cancel|postpone|reschedule)\b/i.test(
      text
    );

  if (!isAudio && !isImage && (!text || !isSchedulingOrOutcome)) {
    return false;
  }

  const feature: AiFeatureKey = needsAudioParse
    ? 'voice_event_parse'
    : isImage
      ? 'image_event_parse'
      : 'event_parse';
  if (!(await hardBurn(accountId, feature))) {
    if (await claimCreditsLockedNotice(accountId, conversation.id)) {
      await replyAndLog({
        phoneNumberId,
        accessToken,
        toPhone: contactRecord.phone,
        conversationId: conversation.id,
        text: "🔒 *Out of AI credits — this message wasn't processed.* Buy more credits or upgrade your plan from the dashboard to unlock AI features.",
      });
    }
    return true;
  }

  const assignmentFilterId = String(userId).replace(/[\\"]/g, '\\$&');
  const [
    { data: members },
    { data: contacts },
    { data: openAppts },
    { data: openTodos },
  ] = await Promise.all([
    admin
      .from('profiles')
      .select('user_id, full_name')
      .eq('account_id', accountId),
    admin
      .from('contacts')
      .select('id, name, phone, last_inquired_property_id')
      .eq('account_id', accountId),
    admin
      .from('appointments')
      .select(
        'id, account_id, title, event_type, start_time, location, contact:contacts(account_id, name)'
      )
      .eq('account_id', accountId)
      .eq('status', 'scheduled')
      .or(
        `assigned_to.eq."${assignmentFilterId}",and(assigned_to.is.null,user_id.eq."${assignmentFilterId}"),and(user_id.eq."${assignmentFilterId}",remind_creator.eq.true)`
      )
      .gte('start_time', new Date(Date.now() - 48 * 3600_000).toISOString())
      .lt('start_time', new Date(Date.now() + 48 * 3600_000).toISOString())
      .order('start_time', { ascending: true }),
    admin
      .from('todos')
      .select('id, title, priority, due_date')
      .eq('account_id', accountId)
      .eq('completed', false)
      .or(
        `assigned_to.eq."${assignmentFilterId}",and(assigned_to.is.null,user_id.eq."${assignmentFilterId}")`
      )
      .order('due_date', { ascending: true, nullsFirst: false }),
  ]);
  const memberNames = (members || [])
    .map((m) => m.full_name)
    .filter(Boolean) as string[];
  const contactNames = (contacts || [])
    .map((contact) => contact.name)
    .filter(Boolean) as string[];

  const candidateItems: CandidateScheduleItem[] = [
    ...(openAppts || []).map(withOwnLinks).map((a) => ({
      id: a.id as string,
      type: 'appointment' as const,
      title: a.title as string,
      event_type: (a.event_type as string) || null,
      start_time: a.start_time as string,
      contact_name:
        (a.contact as unknown as { name: string | null } | null)?.name || null,
      location: (a.location as string) || null,
    })),
    ...(openTodos || []).map((t) => ({
      id: t.id as string,
      type: 'todo' as const,
      title: t.title as string,
      due_date: (t.due_date as string) || null,
    })),
  ];

  let drafts: ParsedEventDraft[];
  try {
    if (needsAudioParse) {
      const { url, mimeType } = await getMediaUrl({
        mediaId: message.audio!.id,
        accessToken,
      });
      const { buffer } = await downloadMedia({ downloadUrl: url, accessToken });
      drafts = await parseEventsFromInput({
        audio: {
          base64: buffer.toString('base64'),
          mimeType: mimeType || message.audio!.mime_type || 'audio/ogg',
        },
        memberNames,
        contactNames,
        quotedContext,
        candidateItems,
      });
    } else if (isImage) {
      drafts = await parseEventsFromInput({
        image: {
          base64: image!.buffer.toString('base64'),
          mimeType: image!.mimeType,
        },
        text: text || undefined,
        memberNames,
        contactNames,
        quotedContext,
        candidateItems,
      });
    } else {
      drafts = await parseEventsFromInput({
        text,
        memberNames,
        contactNames,
        quotedContext,
        candidateItems,
      });
    }
  } catch (err) {
    console.error('[wa-scheduler] parse failed:', err);
    if (needsAudioParse) {
      await replyAndLog({
        phoneNumberId,
        accessToken,
        toPhone: contactRecord.phone,
        conversationId: conversation.id,
        text: '😕 Couldn\'t process that voice note. Try again, mentioning what, who, and when — e.g. "Site visit with Varun tomorrow 4pm at JP Nagar".',
      });
      return true;
    }
    return false;
  }

  const fullResult = (
    drafts as unknown as { _fullResult?: ParsedSchedulingResult }
  )?._fullResult;
  const completedItems = fullResult?.completedItems || [];
  const updatedItems = fullResult?.updatedItems || [];

  const completedBlocks: string[][] = [];
  const updatedBlocks: { row: CreatedRow; lines: string[] }[] = [];
  const affectedRows: CreatedRow[] = [];

  // 1. Process completed/cancelled items
  for (const comp of completedItems) {
    if (comp.type === 'appointment') {
      const targetAppt = (openAppts || []).find((a) => a.id === comp.id);
      const { error: compErr } = await admin
        .from('appointments')
        .update({
          status: comp.status,
          ...(comp.status === 'completed'
            ? { outcome: comp.outcome || text }
            : {}),
        })
        .eq('id', comp.id)
        .eq('account_id', accountId);
      if (!compErr) {
        affectedRows.push({ type: 'appointment', id: comp.id });
        const emoji =
          EVENT_TYPE_EMOJI[targetAppt?.event_type || 'other'] || '🗓';
        const headline =
          comp.status === 'completed'
            ? '✅ *Marked done on your calendar*'
            : '🚫 *Cancelled on your calendar*';
        completedBlocks.push(
          [
            headline,
            `${emoji} ${targetAppt?.title || comp.title || 'Appointment'}`,
            comp.status === 'completed' && (comp.outcome || text)
              ? `📝 ${comp.outcome || text}`
              : null,
          ].filter((l): l is string => l !== null)
        );
      }
    } else if (comp.type === 'todo') {
      const targetTodo = (openTodos || []).find((t) => t.id === comp.id);
      const { error: todoErr } = await admin
        .from('todos')
        .update({ completed: true })
        .eq('id', comp.id)
        .eq('account_id', accountId);
      if (!todoErr) {
        affectedRows.push({ type: 'todo', id: comp.id });
        completedBlocks.push(
          [
            '✅ *Task marked done*',
            `📝 ${targetTodo?.title || comp.title || 'Task'}`,
            comp.outcome && comp.outcome !== 'Done'
              ? `💬 ${comp.outcome}`
              : null,
          ].filter((l): l is string => l !== null)
        );
      }
    }
  }

  // 2. Process updated/rescheduled items
  for (const upd of updatedItems) {
    if (upd.type === 'appointment' && upd.start_time) {
      const startIso = istLocalToUtcIso(upd.start_time);
      if (startIso) {
        const targetAppt = (openAppts || []).find((a) => a.id === upd.id);
        const { error: updErr } = await admin
          .from('appointments')
          .update({
            start_time: startIso,
            end_time: startIso,
            reminder_morning_sent: false,
            reminder_1h_sent: false,
            agent_reminder_sent: false,
            reschedule_requested_at: null,
            client_confirmed_at: null,
          })
          .eq('id', upd.id)
          .eq('account_id', accountId);
        if (!updErr) {
          affectedRows.push({ type: 'appointment', id: upd.id });
          const emoji =
            EVENT_TYPE_EMOJI[targetAppt?.event_type || 'other'] || '🗓';
          updatedBlocks.push({
            row: { type: 'appointment', id: upd.id },
            lines: [
              '✏️ *Updated on your calendar*',
              `${emoji} ${targetAppt?.title || upd.title || 'Appointment'}`,
              `🕐 ${whenLabel(startIso)}`,
            ],
          });
        }
      }
    } else if (upd.type === 'todo' && (upd.due_date || upd.start_time)) {
      const dueIso = istLocalToUtcIso((upd.due_date || upd.start_time) ?? null);
      if (dueIso) {
        const targetTodo = (openTodos || []).find((t) => t.id === upd.id);
        const { error: todoErr } = await admin
          .from('todos')
          .update({ due_date: dueIso })
          .eq('id', upd.id)
          .eq('account_id', accountId);
        if (!todoErr) {
          affectedRows.push({ type: 'todo', id: upd.id });
          updatedBlocks.push({
            row: { type: 'todo', id: upd.id },
            lines: [
              '✏️ *Task updated*',
              `📝 ${targetTodo?.title || upd.title || 'Task'}`,
              `🕐 Due ${whenLabel(dueIso)}`,
            ],
          });
        }
      }
    }
  }
  const filed: FiledDraft[] = [];
  if (drafts.length > 0) {
    const [{ data: properties }, { data: liaisons }] = await Promise.all([
      admin
        .from('properties')
        .select('id, title, property_code, location, sublocality')
        .eq('account_id', accountId),
      drafts.some((d) => d.service_provider_role)
        ? admin
            .from('liaisons')
            .select('id, name, phone')
            .eq('account_id', accountId)
            .eq('is_active', true)
        : Promise.resolve({
            data: [] as { id: string; name: string; phone: string | null }[],
          }),
    ]);

    const ctx: DraftFilingContext = {
      admin,
      accountId,
      userId,
      conversationId: conversation.id,
      contacts: (contacts || []) as SchedulerContact[],
      properties: (properties || []) as SchedulerProperty[],
      liaisons: (liaisons || []) as SchedulerLiaison[],
      members: (members || []) as SchedulerMember[],
      source: isAudio ? 'voice' : 'whatsapp',
      fallbackTranscript: text || null,
    };

    for (const draft of drafts) {
      filed.push(await fileDraft(draft, ctx));
    }
  }

  // If nothing was created, completed, or updated:
  if (
    completedBlocks.length === 0 &&
    updatedBlocks.length === 0 &&
    filed.length === 0
  ) {
    if (needsAudioParse) {
      await replyAndLog({
        phoneNumberId,
        accessToken,
        toPhone: contactRecord.phone,
        conversationId: conversation.id,
        text: '🎙 Heard you, but I couldn\'t find an event or task in that. Say something like *"Remind me to call Snigdha tomorrow at 5pm"* and I\'ll put it on your calendar.',
      });
      return true;
    }
    return false;
  }

  const filedRows = filed
    .map((f) => f.row)
    .filter((c): c is CreatedRow => c !== null);
  const filedKeys = new Set(filedRows.map((row) => `${row.type}:${row.id}`));
  const standaloneUpdatedBlocks = updatedBlocks.filter(
    ({ row }) => !filedKeys.has(`${row.type}:${row.id}`)
  );
  const confirmation = [
    ...completedBlocks.flatMap((b) => [...b, '']),
    ...standaloneUpdatedBlocks.flatMap((b) => [...b.lines, '']),
    ...filed.flatMap((f) => [...f.lines, '']),
    "_Reply *today* anytime to see your day's schedule._",
  ].join('\n');

  const confirmationWamid = await replyAndLog({
    phoneNumberId,
    accessToken,
    toPhone: contactRecord.phone,
    conversationId: conversation.id,
    text: confirmation,
  });

  const editableRows =
    filedRows.length === 1 ? filedRows : [...affectedRows, ...filedRows];
  if (editableRows.length === 1) {
    await recordBotTarget({
      accountId,
      waMessageId: confirmationWamid,
      entityType: editableRows[0].type,
      entityId: editableRows[0].id,
      client: admin,
    });
  }
  return true;
}

interface SchedulerContact {
  id: string;
  name: string | null;
  phone: string | null;
  last_inquired_property_id?: string | null;
}
interface SchedulerProperty {
  id: string;
  title: string | null;
  property_code: string | null;
  location: string | null;
  sublocality: string | null;
}
interface SchedulerLiaison {
  id: string;
  name: string;
  phone: string | null;
}
interface SchedulerMember {
  user_id: string;
  full_name: string | null;
}

interface DraftFilingContext {
  admin: ReturnType<typeof supabaseAdmin>;
  accountId: string;
  userId: string;
  conversationId: string;
  contacts: SchedulerContact[];
  properties: SchedulerProperty[];
  liaisons: SchedulerLiaison[];
  members: SchedulerMember[];
  source: 'voice' | 'whatsapp';
  fallbackTranscript: string | null;
}

type CreatedRow = { type: 'appointment' | 'todo'; id: string };

interface FiledDraft {
  /** The confirmation block for this request, without the shared footer. */
  lines: string[];
  /** The row this block announced, created or updated — the target a
   *  quote-reply on the card should edit. */
  row: CreatedRow | null;
}

function normalizeNotifyName(raw: string | null): string | null {
  if (!raw || !raw.trim()) return null;

  const trimmed = raw.trim();
  return trimmed
    .replace(/^client\s+/i, '')
    .replace(/^customer\s+/i, '')
    .replace(/^lead\s+/i, '')
    .trim();
}

function contactUpdateMessage(draft: ParsedEventDraft): string {
  const body = [draft.title, draft.notes]
    .filter((l): l is string => !!l)
    .join('\n');
  return body || draft.title || 'Update from your account manager.';
}

function resolveTemplateBodyText(
  bodyTemplateText: string,
  params: string[]
): string {
  return bodyTemplateText.replace(/\{\{(\d+)\}\}/g, (_match, numberStr) => {
    const index = Number(numberStr) - 1;
    return index >= 0 && index < params.length ? params[index] : '';
  });
}

/**
 * The already-existing appointment this request restates, if any.
 *
 * Bounded to the draft's own IST day and to the rows the new one would
 * belong to, so the scan is small and can never reach another agent's
 * calendar. Cancelled and completed events are history and never match.
 */
async function existingAppointment(
  ctx: DraftFilingContext,
  startIso: string,
  assignedTo: string
): Promise<ExistingRow[]> {
  const day = istDayWindow(new Date(startIso));
  const { data, error } = await ctx.admin
    .from('appointments')
    .select(
      'id, title, start_time, contact_id, liaison_id, transcript, assigned_to, user_id'
    )
    .eq('account_id', ctx.accountId)
    .eq('status', 'scheduled')
    .gte('start_time', day.startIso)
    .lt('start_time', day.endIso)
    .limit(50);
  if (error) {
    console.error('[wa-scheduler] duplicate lookup failed:', error);
    return [];
  }
  // assigned_to wins over user_id, the same ownership rule the reminders
  // and the agenda use.
  return (data || [])
    .filter((r) => (r.assigned_to || r.user_id) === assignedTo)
    .map((r) => ({
      id: r.id as string,
      title: (r.title as string) || '',
      when: r.start_time as string,
      contact_id: (r.contact_id as string | null) ?? null,
      liaison_id: (r.liaison_id as string | null) ?? null,
      transcript: (r.transcript as string | null) ?? null,
    }));
}

/** The already-existing open to-do this request restates, if any. An
 *  undated repeat matches only another undated one, which findDuplicate
 *  enforces; the query just has to offer both. */
async function existingTodos(
  ctx: DraftFilingContext,
  dueIso: string | null,
  assignedTo: string
): Promise<ExistingRow[]> {
  let query = ctx.admin
    .from('todos')
    .select('id, title, due_date, contact_id, assigned_to, user_id')
    .eq('account_id', ctx.accountId)
    .eq('completed', false)
    .limit(50);
  if (dueIso) {
    const day = istDayWindow(new Date(dueIso));
    query = query.gte('due_date', day.startIso).lt('due_date', day.endIso);
  } else {
    query = query.is('due_date', null);
  }

  const { data, error } = await query;
  if (error) {
    console.error('[wa-scheduler] duplicate lookup failed:', error);
    return [];
  }
  return (data || [])
    .filter((r) => (r.assigned_to || r.user_id) === assignedTo)
    .map((r) => ({
      id: r.id as string,
      title: (r.title as string) || '',
      when: (r.due_date as string | null) ?? null,
      contact_id: (r.contact_id as string | null) ?? null,
    }));
}

function whenLabel(iso: string): string {
  return new Date(iso).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

/** The body of an appointment card, under whichever headline says
 *  whether the row is new or was corrected. */
function appointmentCardLines(
  headline: string,
  p: {
    draft: ParsedEventDraft;
    startIso: string;
    attendees: { id: string; name: string | null }[];
    liaison: { name: string } | null;
    property: { title: string | null } | null;
    assignee: { id: string; full_name: string | null } | null;
    unknownProvider: string | null;
    unresolvedParticipants: string[];
    selfUserId: string;
  }
): string[] {
  const emoji = EVENT_TYPE_EMOJI[p.draft.event_type] || '🗓';
  return [
    headline,
    `${emoji} ${p.draft.title}`,
    `🕐 ${whenLabel(p.startIso)}`,
    p.attendees.length > 0
      ? `👤 ${p.attendees.map((c) => c.name).join(', ')}`
      : null,
    p.liaison
      ? `⚖️ ${p.liaison.name} (${p.draft.service_provider_role})`
      : null,
    p.property ? `🏠 ${p.property.title}` : null,
    p.draft.location ? `📌 ${p.draft.location}` : null,
    p.assignee && p.assignee.id !== p.selfUserId
      ? `➡️ Assigned to ${p.assignee.full_name}`
      : null,
    p.unknownProvider
      ? `\n💡 ${p.unknownProvider} (${p.draft.service_provider_role}) isn't in your contacts or your liaisons directory. Add them under *Liaisons* to keep their number and fees to hand.`
      : null,
    p.unresolvedParticipants.length > 0
      ? `\n⚠️ Not added to the reminder audience: ${p.unresolvedParticipants.join(', ')}. Check the spelling or add them under *Contacts*.`
      : null,
  ].filter((l): l is string => l !== null);
}

/**
 * Files ONE parsed request and describes what happened.
 *
 * Split out of tryHandleOwnerScheduling when a voice note stopped being
 * one request: the resolution and confirmation work is per-request, while
 * the tenant lookups feeding it are per-message and stay with the caller.
 */
async function fileDraft(
  draft: ParsedEventDraft,
  ctx: DraftFilingContext
): Promise<FiledDraft> {
  if (draft.intent === 'notify') {
    const notifyName = normalizeNotifyName(
      draft.recipient_name || draft.contact_name
    );
    const member = resolveByName(
      notifyName,
      ctx.members.map((m) => ({ id: m.user_id, full_name: m.full_name })),
      (m) => m.full_name || ''
    );
    const contact = resolveByName(
      notifyName,
      ctx.contacts,
      (c) => c.name || ''
    );

    if (member && contact) {
      return {
        lines: [
          '🤔 *Which person do you mean?*',
          `*${notifyName}* matches both a client and a teammate. Say “client ${contact.name}” or “teammate ${member.full_name}”.`,
        ],
        row: null,
      };
    }
    if (!member && !contact) {
      return {
        lines: [
          "⚠️ *Couldn't send that update*",
          notifyName
            ? `👤 No teammate or client called *${notifyName}* — check the spelling, or add them under *Agents* / *Contacts*.`
            : '👤 Say who should get it, e.g. "inform C Kumar about this update".',
          `💬 ${draft.title}`,
        ],
        row: null,
      };
    }

    const resolvedDraft =
      notifyName === draft.recipient_name
        ? draft
        : { ...draft, recipient_name: notifyName };
    if (member) {
      return sendTeammateUpdate(resolvedDraft, ctx);
    }
    return sendContactUpdate(resolvedDraft, ctx);
  }

  const memberRefs = ctx.members.map((m) => ({
    id: m.user_id,
    full_name: m.full_name,
  }));
  const resolvedContact = resolveByName(
    draft.contact_name,
    ctx.contacts,
    (c) => c.name || ''
  );
  const resolvedProperty = resolveByName(
    draft.property_hint,
    ctx.properties,
    (p) =>
      `${p.property_code || ''} ${p.title || ''} ${p.location || ''} ${p.sublocality || ''}`
  );
  const { contact, property } =
    draft.property_hint && !resolvedProperty
      ? { contact: resolvedContact, property: null }
      : autoLinkContactProperty(
          resolvedContact,
          resolvedProperty,
          ctx.contacts,
          ctx.properties
        );
  const assignee = resolveByName(
    draft.assignee_name,
    memberRefs,
    (m) => m.full_name || ''
  );

  // Both parties to the conversation are attendees. The person being met is
  // often an outside professional with no Engine record, while the person who
  // arranged it usually IS a contact — linking only the former left the event
  // attached to nobody, so nobody got a client reminder.
  const counterparty = resolveByName(
    draft.counterparty_name,
    ctx.contacts,
    (c) => c.name || ''
  );
  const participantNames = (draft.participant_names || []).filter(
    (name) => !/^(?:i|me|myself|user|the user|speaker)$/i.test(name.trim())
  );
  const resolvedParticipants = participantNames.map((name) => ({
    name,
    contact: resolveByName(name, ctx.contacts, (c) => c.name || ''),
  }));
  const attendees = [
    contact,
    counterparty,
    ...resolvedParticipants.map((item) => item.contact),
  ].filter(
    (c, i, all): c is NonNullable<typeof c> =>
      !!c && all.findIndex((o) => o?.id === c.id) === i
  );
  const unresolvedParticipants = resolvedParticipants
    .filter((item) => !item.contact)
    .map((item) => item.name);

  // A lawyer, surveyor or khata agent belongs in the liaisons directory,
  // not in contacts, so a name that fails the contact lookup gets a
  // second chance there before the event is left attached to nobody.
  // Only when contacts came up empty — a person who is genuinely a
  // contact stays one.
  const liaison =
    draft.service_provider_role && !contact
      ? resolveByName(draft.contact_name, ctx.liaisons, (l) => l.name || '')
      : null;
  // Named a professional we have never recorded: the event still saves,
  // but say so, because silently dropping them is what left the meeting
  // with no record of who it was with.
  const unknownProvider =
    draft.service_provider_role && !contact && !liaison
      ? draft.contact_name
      : null;

  const startIso = istLocalToUtcIso(draft.start_time);
  let endIso = istLocalToUtcIso(draft.end_time);
  if (startIso && !endIso) {
    endIso = new Date(
      new Date(startIso).getTime() + (draft.duration_minutes || 60) * 60 * 1000
    ).toISOString();
  }

  const transcript = draft.transcript || ctx.fallbackTranscript;
  const assignedTo = assignee?.id || ctx.userId;

  if (draft.intent === 'schedule' && startIso) {
    const fields = {
      title: draft.title,
      description: draft.notes,
      event_type: draft.event_type,
      start_time: startIso,
      end_time: endIso || startIso,
      location: draft.location,
      contact_id: attendees[0]?.id || null,
      contact_ids: attendees.map((c) => c.id),
      property_id: property?.id || null,
      liaison_id: liaison?.id || null,
      transcript,
    };

    // Same meeting, dictated twice. Restating it corrects the row that is
    // already there rather than putting a second one beside it.
    const duplicate = findDuplicate(
      {
        title: draft.title,
        when: startIso,
        contactId: attendees[0]?.id || null,
        liaisonId: liaison?.id || null,
        transcript,
      },
      await existingAppointment(ctx, startIso, assignedTo)
    );

    if (duplicate) {
      const { error: updateErr } = await ctx.admin
        .from('appointments')
        .update({
          ...fields,
          contact_id: duplicate.contact_id || fields.contact_id,
          assigned_to: assignedTo,
        })
        .eq('id', duplicate.id)
        .eq('account_id', ctx.accountId);
      if (updateErr) {
        console.error('[wa-scheduler] appointment update failed:', updateErr);
        return {
          lines: [
            "⚠️ *Couldn't update that event*",
            `🗓 ${draft.title}`,
            'Please try again or edit it from the Calendar page.',
          ],
          row: null,
        };
      }
      return {
        lines: appointmentCardLines('✏️ *Updated on your calendar*', {
          draft,
          startIso,
          attendees,
          liaison,
          property,
          assignee,
          unknownProvider,
          unresolvedParticipants,
          selfUserId: ctx.userId,
        }),
        row: { type: 'appointment', id: duplicate.id },
      };
    }

    const { data: createdAppt, error } = await ctx.admin
      .from('appointments')
      .insert({
        account_id: ctx.accountId,
        user_id: ctx.userId,
        assigned_to: assignedTo,
        status: 'scheduled',
        source: ctx.source,
        ...fields,
      })
      .select('id')
      .single();
    if (error) {
      console.error('[wa-scheduler] appointment insert failed:', error);
      return {
        lines: [
          "⚠️ *Couldn't save that event*",
          `🗓 ${draft.title}`,
          'Please try again or add it from the Calendar page.',
        ],
        row: null,
      };
    }

    return {
      lines: appointmentCardLines('✅ *Added to your calendar*', {
        draft,
        startIso,
        attendees,
        liaison,
        property,
        assignee,
        unknownProvider,
        unresolvedParticipants,
        selfUserId: ctx.userId,
      }),
      row: createdAppt?.id
        ? { type: 'appointment', id: createdAppt.id as string }
        : null,
    };
  }

  const todoFields = {
    title: draft.title,
    description: draft.notes,
    due_date: startIso,
    priority: draft.priority,
    contact_id: attendees[0]?.id || null,
    property_id: property?.id || null,
  };

  // The same job dictated again — twice out of the car, or the next
  // morning because the agent cannot remember whether it went in.
  const duplicate = findDuplicate(
    { title: draft.title, when: startIso, contactId: attendees[0]?.id || null },
    await existingTodos(ctx, startIso, assignedTo)
  );

  const cardLines = (headline: string): string[] =>
    [
      headline,
      `📝 ${draft.title}`,
      startIso ? `🕐 Due ${whenLabel(startIso)}` : null,
      attendees[0] ? `👤 ${attendees[0].name}` : null,
      draft.priority === 'high' ? '🔴 High priority' : null,
      assignee && assignee.id !== ctx.userId
        ? `➡️ Assigned to ${assignee.full_name}`
        : null,
    ].filter((l): l is string => l !== null);

  if (duplicate) {
    const { error: updateErr } = await ctx.admin
      .from('todos')
      .update({ ...todoFields, assigned_to: assignedTo })
      .eq('id', duplicate.id)
      .eq('account_id', ctx.accountId);
    if (updateErr) {
      console.error('[wa-scheduler] todo update failed:', updateErr);
      return {
        lines: [
          "⚠️ *Couldn't update that task*",
          `📝 ${draft.title}`,
          'Please try again or edit it from the Calendar page.',
        ],
        row: null,
      };
    }
    return {
      lines: cardLines('✏️ *Task updated*'),
      row: { type: 'todo', id: duplicate.id },
    };
  }

  const { data: createdTodo, error } = await ctx.admin
    .from('todos')
    .insert({
      account_id: ctx.accountId,
      user_id: ctx.userId,
      assigned_to: assignedTo,
      completed: false,
      source: ctx.source,
      ...todoFields,
    })
    .select('id')
    .single();
  if (error) {
    console.error('[wa-scheduler] todo insert failed:', error);
    return {
      lines: [
        "⚠️ *Couldn't save that task*",
        `📝 ${draft.title}`,
        'Please try again or add it from the Calendar page.',
      ],
      row: null,
    };
  }
  return {
    lines: cardLines('✅ *Task added to your list*'),
    row: createdTodo?.id
      ? { type: 'todo', id: createdTodo.id as string }
      : null,
  };
}

/**
 * "Send Sharan the update on the Kusumaraju meeting."
 *
 * Writes no calendar row — the update IS the deliverable, and filing it as
 * a to-do on the speaker's own list is what used to lose it. Delivery goes
 * through createNotification so it lands on the bell, on push and on the
 * teammate's own WhatsApp at once, under the account's saved channel
 * preferences.
 *
 * The recipient must be a member of this account: resolution runs against
 * the same profiles rows the caller loaded, so a name that is not on the
 * team resolves to nothing and is reported rather than guessed at.
 */
async function sendTeammateUpdate(
  draft: ParsedEventDraft,
  ctx: DraftFilingContext
): Promise<FiledDraft> {
  const recipient = resolveByName(
    draft.recipient_name,
    ctx.members.map((m) => ({ id: m.user_id, full_name: m.full_name })),
    (m) => m.full_name || ''
  );

  // Resolving to the speaker means the name matched nobody useful — an
  // update pinged back to its own author tells them nothing.
  if (!recipient || recipient.id === ctx.userId) {
    return {
      lines: [
        "⚠️ *Couldn't send that update*",
        draft.recipient_name
          ? `👤 No teammate called *${draft.recipient_name}* — check the spelling, or add them under *Agents*.`
          : '👤 Say who should get it, e.g. "send Sharan the update on the site visit".',
        `💬 ${draft.title}`,
      ],
      row: null,
    };
  }

  const senderName =
    ctx.members.find((m) => m.user_id === ctx.userId)?.full_name || null;
  const body = [draft.title, draft.notes]
    .filter((l): l is string => !!l)
    .join('\n');
  const result = await createNotification({
    accountId: ctx.accountId,
    userId: recipient.id,
    type: 'teammate_update',
    eventKey: 'teammate_update',
    title: senderName ? `Update from ${senderName}` : 'Update from your team',
    body,
    whatsappText: [
      senderName
        ? `📨 *Update from ${senderName}*`
        : '📨 *Update from your team*',
      `💬 ${draft.title}`,
      draft.notes ? `\n${draft.notes}` : null,
    ]
      .filter((l): l is string => l !== null)
      .join('\n'),
  });

  const delivered =
    !!result.inAppId || !!result.whatsapp?.success || result.pushCount > 0;
  if (!delivered) {
    return {
      lines: [
        `⚠️ *Couldn't deliver that update to ${recipient.full_name}*`,
        `💬 ${draft.title}`,
        'Tell them directly for now.',
      ],
      row: null,
    };
  }

  return {
    lines: [
      `📨 *Update sent to ${recipient.full_name}*`,
      `💬 ${draft.title}`,
      // Attempted and refused — a teammate with no number on their profile,
      // or one outside the 24-hour window. They still have it in the app,
      // so this is a nudge rather than a failure.
      result.whatsapp && !result.whatsapp.success
        ? "📵 WhatsApp couldn't reach them — they'll see it in the app."
        : null,
    ].filter((l): l is string => l !== null),
    row: null,
  };
}

async function sendContactUpdate(
  draft: ParsedEventDraft,
  ctx: DraftFilingContext
): Promise<FiledDraft> {
  const notifyName = normalizeNotifyName(
    draft.recipient_name || draft.contact_name
  );
  const contact = resolveByName(notifyName, ctx.contacts, (c) => c.name || '');
  if (!contact) {
    return {
      lines: [
        "⚠️ *Couldn't send that update*",
        notifyName
          ? `👤 No contact called *${notifyName}* — check the spelling, or add them under *Contacts*.`
          : '👤 Say who should get it, e.g. "inform C Kumar about this update".',
        `💬 ${draft.title}`,
      ],
      row: null,
    };
  }

  const senderName =
    ctx.members.find((m) => m.user_id === ctx.userId)?.full_name || null;
  const text = contactUpdateMessage(draft);

  const sentText = await sendWhatsAppMessageAndPersist({
    accountId: ctx.accountId,
    userId: ctx.userId,
    contactId: contact.id,
    conversationId: ctx.conversationId,
    kind: 'text',
    senderType: 'agent',
    text,
    customDbClient: ctx.admin,
  });
  if (sentText.success) {
    return {
      lines: [`📨 *Update sent to ${contact.name}*`, `💬 ${draft.title}`],
      row: null,
    };
  }

  if (!isReengagementError(sentText.error)) {
    return {
      lines: [
        `⚠️ *Couldn't send update to ${contact.name}*`,
        `💬 ${draft.title}`,
        'Tell them directly for now.',
      ],
      row: null,
    };
  }

  const { template, language, fellBack } =
    await loadTemplateForContact<MessageTemplate>(ctx.admin, {
      accountId: ctx.accountId,
      contactId: contact.id,
      names: [CALL_UPDATE_TEMPLATE_NAME],
    });
  if (fellBack) {
    warnLanguageFallback('update message', ctx.accountId, language, template);
  }

  if (!template || !canSendToEveryLead(template)) {
    return {
      lines: [
        template && !canSendToEveryLead(template)
          ? `⚠️ *I couldn't send the update to ${contact.name}*`
          : `⚠️ *The update template for ${contact.name} is unavailable*`,
        template && !canSendToEveryLead(template)
          ? 'Approve a Utility template for updates in WhatsApp Templates, then I can send this outside the chat window.'
          : 'I can send only a one-off WhatsApp message inside the 24-hour window.',
      ],
      row: null,
    };
  }

  const templateParams = truncateParametersToBudget(
    template.body_text,
    [...buildCallUpdateParams(contact.name, senderName, text)].map((value) =>
      sanitizeParamText(value)
    )
  );
  const templateResult = await sendWhatsAppMessageAndPersist({
    accountId: ctx.accountId,
    userId: ctx.userId,
    contactId: contact.id,
    conversationId: ctx.conversationId,
    kind: 'template',
    senderType: 'agent',
    templateName: template.name,
    templateLanguage: template.language || 'en_US',
    templateParams,
    templateRow: template,
    text: resolveTemplateBodyText(template.body_text, templateParams),
    customDbClient: ctx.admin,
  });
  if (!templateResult.success) {
    return {
      lines: [
        `⚠️ *Couldn't send update to ${contact.name}*`,
        `💬 ${draft.title}`,
      ],
      row: null,
    };
  }

  return {
    lines: [
      `✅ *Update sent to ${contact.name}*`,
      `💬 ${draft.title}`,
      '📱 Sent as a WhatsApp business message and tracked in Inbox.',
    ],
    row: null,
  };
}

export interface InboundSchedulingParams {
  message: { type: string; context?: { id?: string | null } | null };
  contentText: string | null;
  contactRecord: { id: string; phone: string; name?: string | null };
  conversation: { id: string };
  accountId: string;
  ownerUserId: string;
  /** The agent this lead's conversation is routed to; the booking is
   *  assigned to them and they get the notification. Falls back to the
   *  account owner when the conversation is unassigned. */
  assignedAgentUserId?: string | null;
  accessToken: string;
  phoneNumberId: string;
}

interface PendingVisitPrompt {
  property: SchedulerProperty | null;
  promptText: string;
  waMessageId: string;
}

async function pendingVisitPrompt(params: {
  admin: ReturnType<typeof supabaseAdmin>;
  accountId: string;
  conversationId: string;
  contactId: string;
  properties: SchedulerProperty[];
}): Promise<PendingVisitPrompt | null> {
  const lookup = {
    accountId: params.accountId,
    conversationId: params.conversationId,
    prompt: VISIT_PROMPT,
    withinHours: 24,
    client: params.admin,
  };
  const propertyTarget = await latestBotTargetForPrompt({
    ...lookup,
    entityType: 'property',
  });
  const target =
    propertyTarget ||
    (await latestBotTargetForPrompt({ ...lookup, entityType: 'contact' }));
  if (!target?.waMessageId) return null;

  const property =
    target.entityType === 'property'
      ? params.properties.find((p) => p.id === target.entityId) || null
      : null;
  if (target.entityType === 'property' && !property) return null;
  if (target.entityType === 'contact' && target.entityId !== params.contactId)
    return null;

  const { data } = await params.admin
    .from('messages')
    .select('content_text')
    .eq('conversation_id', params.conversationId)
    .eq('message_id', target.waMessageId)
    .maybeSingle();
  const promptText = ((data?.content_text as string | null) || '').trim();
  if (!promptText) return null;

  return { property, promptText, waMessageId: target.waMessageId };
}

async function propertyFromRecentConversation(params: {
  admin: ReturnType<typeof supabaseAdmin>;
  conversationId: string;
  properties: SchedulerProperty[];
  quotedMessageId?: string | null;
  singleListingOnly?: boolean;
}): Promise<SchedulerProperty | null> {
  const scannable = params.properties
    .filter((p): p is SchedulerProperty & { title: string } => Boolean(p.title))
    .map((p) => ({
      id: p.id,
      title: p.title,
      property_code: p.property_code,
    }));
  if (params.quotedMessageId) {
    const { data: quoted } = await params.admin
      .from('messages')
      .select('content_text, created_at')
      .eq('conversation_id', params.conversationId)
      .eq('message_id', params.quotedMessageId)
      .maybeSingle();
    const quotedHits = quoted
      ? scanMessagesForProperties(
          [quoted as { content_text: string | null; created_at: string }],
          scannable
        )
      : null;
    const quotedId =
      quotedHits?.size === 1
        ? (quotedHits.keys().next().value as string | undefined)
        : undefined;
    const quotedProperty = params.properties.find((p) => p.id === quotedId);
    if (quotedProperty) return quotedProperty;
  }
  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const { data } = await params.admin
    .from('messages')
    .select('content_text, created_at')
    .eq('conversation_id', params.conversationId)
    .in('sender_type', ['agent', 'bot'])
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(12);
  const found = scanMessagesForProperties(
    (data || []) as Array<{ content_text: string | null; created_at: string }>,
    scannable
  );
  const [newest, ...others] = [...found.entries()];
  if (!newest) return null;
  if (
    params.singleListingOnly &&
    others.some(([, createdAt]) => createdAt === newest[1])
  )
    return null;
  return params.properties.find((p) => p.id === newest[0]) || null;
}

const ARRIVAL_MATCH_WINDOW_MS = 3 * 60 * 60 * 1000;
const SAME_SLOT_WINDOW_MS = 60 * 60 * 1000;

interface StandingVisit {
  id: string;
  title: string;
  startIso: string;
  propertyId: string | null;
}

const WEEKDAY_PREFIXES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

export function statedVisitDay(
  text: string,
  now: Date = new Date()
): { startIso: string; endIso: string } | null {
  const dayMs = 24 * 60 * 60 * 1000;
  const ahead = (days: number) =>
    istDayWindow(new Date(now.getTime() + days * dayMs));
  if (/\bday\s+after\s+tomorrow\b/i.test(text)) return ahead(2);
  if (/\btomorrow\b/i.test(text)) return ahead(1);
  if (/\b(?:today|tonight)\b/i.test(text)) return ahead(0);
  const weekday = text.match(
    /\b(next\s+)?(mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?\b/i
  );
  if (!weekday || weekday[1]) return null;
  const target = WEEKDAY_PREFIXES.indexOf(weekday[2].slice(0, 3).toLowerCase());
  const today = WEEKDAY_PREFIXES.indexOf(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Kolkata',
      weekday: 'short',
    })
      .format(now)
      .toLowerCase()
  );
  if (target < 0 || today < 0) return null;
  return ahead((target - today + 7) % 7);
}

async function standingLeadVisit(params: {
  admin: ReturnType<typeof supabaseAdmin>;
  accountId: string;
  contactId: string;
  propertyId: string | null;
  around: Date | null;
  day?: { startIso: string; endIso: string } | null;
  windowMs?: number;
}): Promise<StandingVisit | 'failed' | null> {
  const from = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const { data, error } = await params.admin
    .from('appointments')
    .select('id, title, start_time, property_id')
    .eq('account_id', params.accountId)
    .eq('contact_id', params.contactId)
    .eq('status', 'scheduled')
    .eq('event_type', 'site_visit')
    .gte('start_time', from)
    .order('start_time', { ascending: true })
    .limit(10);
  if (error) {
    console.error('[wa-scheduler] standing visit lookup failed:', error);
    return 'failed';
  }
  const row = ((data || []) as Array<Record<string, unknown>>).find((r) => {
    const rowProperty = (r.property_id as string | null) ?? null;
    if (params.propertyId && rowProperty && rowProperty !== params.propertyId)
      return false;
    if (params.day) {
      const start = new Date(r.start_time as string).getTime();
      return (
        start >= new Date(params.day.startIso).getTime() &&
        start < new Date(params.day.endIso).getTime()
      );
    }
    if (!params.around) return true;
    return (
      Math.abs(
        new Date(r.start_time as string).getTime() - params.around.getTime()
      ) <= (params.windowMs ?? ARRIVAL_MATCH_WINDOW_MS)
    );
  });
  if (!row) return null;
  return {
    id: row.id as string,
    title: (row.title as string) || 'Site visit',
    startIso: row.start_time as string,
    propertyId: (row.property_id as string | null) ?? null,
  };
}

async function acknowledgeArrival(params: {
  admin: ReturnType<typeof supabaseAdmin>;
  accountId: string;
  agentUserId: string;
  contactRecord: { id: string; phone: string; name?: string | null };
  conversationId: string;
  accessToken: string;
  phoneNumberId: string;
  text: string;
  property: SchedulerProperty | null;
  standing: StandingVisit | null;
  arrival: Date | null;
  lookupFailed?: boolean;
}): Promise<void> {
  const { standing, property, contactRecord } = params;
  const leadName = contactRecord.name || contactRecord.phone;
  const propertyLabel = property?.title || property?.property_code || null;
  const thanks = contactRecord.name
    ? `Thanks ${contactRecord.name}, noted.`
    : 'Thanks, noted.';
  const reply = standing
    ? `${thanks} Your visit${propertyLabel ? ` to *${propertyLabel}*` : ''} is on our calendar for ${whenLabel(standing.startIso)}, and I've told our team you're coming.`
    : `${thanks} I've told our team about your visit${propertyLabel ? ` to *${propertyLabel}*` : ''} now, and they will get in touch with you right away.`;
  try {
    await replyAndLog({
      phoneNumberId: params.phoneNumberId,
      accessToken: params.accessToken,
      toPhone: contactRecord.phone,
      conversationId: params.conversationId,
      text: reply,
    });
  } catch (err) {
    console.error('[wa-scheduler] arrival acknowledgement failed:', err);
  }

  const quoted = params.text.replace(/\s+/g, ' ').slice(0, 300);
  const whenLine = standing
    ? `🕐 ${whenLabel(standing.startIso)}`
    : `🕐 ${
        params.arrival
          ? `Expected ${whenLabel(params.arrival.toISOString())}`
          : 'Arriving now'
      }, ${
        params.lookupFailed
          ? 'the calendar could not be checked'
          : 'no visit on the calendar'
      }`;
  await createNotification({
    accountId: params.accountId,
    userId: params.agentUserId,
    type: 'new_message',
    title: `${leadName} is coming for a visit`,
    body: [standing ? standing.title : propertyLabel, whenLine, `"${quoted}"`]
      .filter((l): l is string => Boolean(l))
      .join('\n'),
    entityType: 'conversation',
    entityId: params.conversationId,
    link: `/inbox?conversation=${params.conversationId}`,
    whatsappText: [
      '🚶 *A lead is coming for a visit*',
      `👤 ${leadName}`,
      propertyLabel ? `🏠 ${propertyLabel}` : null,
      whenLine,
      `💬 "${quoted}"`,
    ]
      .filter((l): l is string => l !== null)
      .join('\n'),
  });

  if (!standing) {
    await params.admin
      .from('conversations')
      .update({ status: 'pending', updated_at: new Date().toISOString() })
      .eq('id', params.conversationId)
      .eq('account_id', params.accountId);
  }
  if (property) {
    try {
      await recordVisitRequestOnJourney({
        db: params.admin,
        accountId: params.accountId,
        userId: params.agentUserId,
        contactId: contactRecord.id,
        propertyId: property.id,
        text: params.text,
      });
    } catch (err) {
      console.error('[wa-scheduler] journey visit capture failed:', err);
    }
  }
}

function visitDetailsPrompt(params: {
  property: SchedulerProperty;
  missing: Array<'date' | 'time'>;
  contextText: string;
}): string {
  const label =
    params.property.title ||
    params.property.property_code ||
    'the selected property';
  const carried = params.contextText.trim();
  if (params.missing.length === 1 && params.missing[0] === 'time') {
    return `🗓 *Visit time needed*\n\nWhat time would suit you for the property visit to *${label}*?\n\n_Date already noted: ${carried}_`;
  }
  if (params.missing.length === 1 && params.missing[0] === 'date') {
    return `🗓 *Visit date needed*\n\nWhich day would suit you for the property visit to *${label}*?\n\n_Time already noted: ${carried}_`;
  }
  return `🗓 *Property visit details*\n\nWhat date and time would suit you for the visit to *${label}*?`;
}

async function askForVisitDetails(params: {
  admin: ReturnType<typeof supabaseAdmin>;
  accountId: string;
  conversationId: string;
  contactPhone: string;
  accessToken: string;
  phoneNumberId: string;
  property: SchedulerProperty;
  missing: Array<'date' | 'time'>;
  contextText: string;
  replaceWamid?: string;
}): Promise<void> {
  const prompt = visitDetailsPrompt({
    property: params.property,
    missing: params.missing,
    contextText: params.contextText,
  });
  const wamid = await replyAndLog({
    phoneNumberId: params.phoneNumberId,
    accessToken: params.accessToken,
    toPhone: params.contactPhone,
    conversationId: params.conversationId,
    text: prompt,
  });
  await recordBotTarget({
    accountId: params.accountId,
    waMessageId: wamid,
    entityType: 'property',
    entityId: params.property.id,
    client: params.admin,
  });
  await clearBotTarget({
    accountId: params.accountId,
    waMessageId: params.replaceWamid,
    client: params.admin,
  });
}

/**
 * Turns a lead's inbound WhatsApp message ("can we visit the JP Nagar
 * flat this Saturday at 3pm?") into an appointment on the agent's
 * calendar, linked to the sender's contact and owned by the account
 * owner. Text-only and keyword-gated so ordinary chatter and forwarded
 * listings never burn AI credits, and only a concrete date/time creates
 * anything — vague messages fall through to normal handling.
 *
 * Returns true when an appointment was created and the lead acknowledged.
 */
export async function tryHandleInboundScheduling(
  params: InboundSchedulingParams
): Promise<boolean> {
  const {
    message,
    contentText,
    contactRecord,
    conversation,
    accountId,
    ownerUserId,
    assignedAgentUserId,
    accessToken,
    phoneNumberId,
  } = params;
  const text = contentText?.trim() || '';
  const agentUserId = assignedAgentUserId || ownerUserId;

  if (!ownerUserId || message.type !== 'text' || !text) {
    return false;
  }

  const visitRequest = isInboundVisitRequest(text);
  const announcement = isVisitAnnouncement(text);
  const arrival =
    announcement &&
    !ON_SITE_CUE.test(text) &&
    missingVisitDetails(
      text
        .replace(RELATIVE_ARRIVAL, ' ')
        .replace(/\b(?:today|tonight)\b/gi, ' ')
    ).length === 2
      ? relativeArrivalTime(text)
      : null;
  const schedulingRequest = looksLikeSchedulingText(text);
  const possibleVisitReply = missingVisitDetails(text).length < 2;
  const changeRequest =
    LEAD_CHANGE_CUE.test(text) && hasScheduleTimeCorrection(text);
  if (
    !visitRequest &&
    !schedulingRequest &&
    !possibleVisitReply &&
    !changeRequest
  )
    return false;
  if (isAvailabilityConditionedRequest(text)) return false;

  const admin = supabaseAdmin();
  const { data: propertyRows } = await admin
    .from('properties')
    .select('id, title, property_code, location, sublocality')
    .eq('account_id', accountId);
  const properties = (propertyRows || []) as SchedulerProperty[];
  const pending = await pendingVisitPrompt({
    admin,
    accountId,
    conversationId: conversation.id,
    contactId: contactRecord.id,
    properties,
  });
  if (
    !pending &&
    (!visitRequest ||
      (!INBOUND_VISIT_REQUEST.test(text) && LEAD_CHANGE_CUE.test(text))) &&
    (!schedulingRequest || LEAD_CHANGE_CUE.test(text)) &&
    (await applyLeadVisitCorrection({
      admin,
      text,
      contactRecord,
      conversationId: conversation.id,
      accountId,
      agentUserId,
      accessToken,
      phoneNumberId,
    }))
  ) {
    return true;
  }
  if (!pending && !visitRequest && !schedulingRequest) return false;

  const selectedProperty =
    pending?.property ||
    (visitRequest
      ? await propertyFromRecentConversation({
          admin,
          conversationId: conversation.id,
          properties,
          quotedMessageId: message.context?.id ?? null,
          singleListingOnly: Boolean(arrival),
        })
      : null);
  const schedulingText = pending
    ? `Schedule a site visit${pending.property ? ` to ${pending.property.title || pending.property.property_code || 'the selected property'}` : ''}. ${pending.promptText}\nLead reply: ${text}`
    : text;
  const missing = arrival ? [] : missingVisitDetails(schedulingText);

  const imminent =
    announcement &&
    !arrival &&
    missingVisitDetails(text).length > 0 &&
    isImminentArrival(text);
  if (announcement && (!pending || imminent || arrival)) {
    const ownMissing = missingVisitDetails(text);
    const statedDay =
      !arrival &&
      !imminent &&
      ownMissing.length === 1 &&
      ownMissing[0] === 'time'
        ? statedVisitDay(text)
        : null;
    const found =
      arrival || imminent || statedDay || ownMissing.length === 2
        ? await standingLeadVisit({
            admin,
            accountId,
            contactId: contactRecord.id,
            propertyId: selectedProperty?.id ?? null,
            around: arrival || (imminent ? new Date() : null),
            day: statedDay,
          })
        : null;
    const standing = found === 'failed' ? null : found;
    if (
      standing ||
      imminent ||
      (arrival && (found === 'failed' || !selectedProperty))
    ) {
      await acknowledgeArrival({
        admin,
        accountId,
        agentUserId,
        contactRecord,
        conversationId: conversation.id,
        accessToken,
        phoneNumberId,
        text,
        property: selectedProperty,
        standing,
        arrival,
        lookupFailed: found === 'failed',
      });
      await clearBotTarget({
        accountId,
        waMessageId: pending?.waMessageId,
        client: admin,
      });
      return true;
    }
  }

  if ((pending || visitRequest) && selectedProperty && missing.length > 0) {
    await askForVisitDetails({
      admin,
      accountId,
      conversationId: conversation.id,
      contactPhone: contactRecord.phone,
      accessToken,
      phoneNumberId,
      property: selectedProperty,
      missing,
      contextText: text,
      replaceWamid: pending?.waMessageId,
    });
    // The words are the buyer's answer on this listing: they go on the
    // journey now, since the check-in handler never sees a message the
    // scheduler consumed.
    try {
      await recordVisitRequestOnJourney({
        db: admin,
        accountId,
        userId: agentUserId,
        contactId: contactRecord.id,
        propertyId: selectedProperty.id,
        text,
      });
    } catch (err) {
      console.error('[wa-scheduler] journey visit capture failed:', err);
    }
    return true;
  }

  if (visitRequest && !selectedProperty && missing.length > 0) {
    await replyAndLog({
      phoneNumberId,
      accessToken,
      toPhone: contactRecord.phone,
      conversationId: conversation.id,
      text: 'Which property would you like to visit? Please share its property code or name.',
    });
    return true;
  }

  if (missing.includes('time') && !LOOSE_CLOCK_TIME.test(schedulingText)) {
    if (pending || missing.includes('date') || !/\bvisit/i.test(text))
      return false;
    const wamid = await replyAndLog({
      phoneNumberId,
      accessToken,
      toPhone: contactRecord.phone,
      conversationId: conversation.id,
      text: `🗓 *Visit time needed*\n\nWhat time would suit you for the visit?\n\n_Request noted: ${text.replace(/\s+/g, ' ').slice(0, 300)}_`,
    });
    await recordBotTarget({
      accountId,
      waMessageId: wamid,
      entityType: 'contact',
      entityId: contactRecord.id,
      client: admin,
    });
    return true;
  }

  let draft: ParsedEventDraft;
  if (arrival) {
    draft = {
      ...coerceEventDraft({}),
      intent: 'schedule',
      title: 'Site visit',
      event_type: 'site_visit',
      start_time: utcIsoToIstLocal(arrival.toISOString()),
    };
  } else {
    if (!(await hardBurn(accountId, 'event_parse'))) {
      return false;
    }
    try {
      draft = await parseEventFromInput({ text: schedulingText });
    } catch (err) {
      console.error('[wa-scheduler] inbound parse failed:', err);
      return false;
    }
  }

  const startIso = istLocalToUtcIso(draft.start_time);
  if (draft.intent !== 'schedule' || !startIso) {
    return false;
  }

  let endIso = istLocalToUtcIso(draft.end_time);
  if (!endIso) {
    endIso = new Date(
      new Date(startIso).getTime() + (draft.duration_minutes || 60) * 60 * 1000
    ).toISOString();
  }

  const property =
    selectedProperty ||
    resolveByName(
      draft.property_hint,
      properties,
      (p) =>
        `${p.property_code || ''} ${p.title || ''} ${p.location || ''} ${p.sublocality || ''}`
    );
  const eventType = pending || visitRequest ? 'site_visit' : draft.event_type;
  const title =
    property && eventType === 'site_visit'
      ? `Site visit — ${property.title || property.property_code || 'Property'}`
      : draft.title;

  if (eventType === 'site_visit' && !arrival && property) {
    const sameSlot = await standingLeadVisit({
      admin,
      accountId,
      contactId: contactRecord.id,
      propertyId: property.id,
      around: new Date(startIso),
      windowMs: SAME_SLOT_WINDOW_MS,
    });
    if (sameSlot && sameSlot !== 'failed') {
      await acknowledgeArrival({
        admin,
        accountId,
        agentUserId,
        contactRecord,
        conversationId: conversation.id,
        accessToken,
        phoneNumberId,
        text,
        property,
        standing: sameSlot,
        arrival: null,
      });
      await clearBotTarget({
        accountId,
        waMessageId: pending?.waMessageId,
        client: admin,
      });
      return true;
    }
  }

  const { data: inserted, error } = await admin
    .from('appointments')
    .insert({
      account_id: accountId,
      user_id: ownerUserId,
      assigned_to: agentUserId,
      title,
      description: draft.notes,
      event_type: eventType,
      start_time: startIso,
      end_time: endIso,
      location: draft.location,
      status: 'scheduled',
      contact_id: contactRecord.id,
      contact_ids: [contactRecord.id],
      property_id: property?.id || null,
      source: 'whatsapp',
      transcript: pending ? `${pending.promptText}\n${text}` : text,
    })
    .select('id')
    .single();
  if (error) {
    console.error('[wa-scheduler] inbound appointment insert failed:', error);
    return false;
  }
  await clearBotTarget({
    accountId,
    waMessageId: pending?.waMessageId,
    client: admin,
  });

  // A visit on the calendar is the branch reaching Site Visit Scheduled.
  // A reply that only supplied the time was already logged when the
  // day arrived, so only a self-contained booking adds its words.
  if (property && eventType === 'site_visit') {
    await recordSiteVisitBooked({
      db: admin,
      accountId,
      userId: agentUserId,
      contactId: contactRecord.id,
      propertyId: property.id,
      text: pending ? '' : text,
    });
  }

  const whenLabel = new Date(startIso).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
  const leadName = contactRecord.name || contactRecord.phone;
  await createNotification({
    accountId,
    userId: agentUserId,
    type: 'appointment_booked',
    eventKey: 'appointment_booked',
    title: arrival
      ? `${leadName} is coming for a visit`
      : `New booking from ${leadName}`,
    body: [
      title,
      `🕐 ${whenLabel}`,
      property ? `🏠 ${property.title}` : null,
      draft.location ? `📌 ${draft.location}` : null,
    ]
      .filter((l): l is string => l !== null)
      .join('\n'),
    entityType: 'appointment',
    entityId: inserted.id as string,
    link: '/calendar',
    whatsappText: [
      arrival
        ? '🚶 *A lead is coming for a visit*'
        : '📅 *New booking from a lead*',
      `👤 ${leadName}`,
      `${EVENT_TYPE_EMOJI[eventType] || '🗓'} ${title}`,
      `🕐 ${whenLabel}`,
      property ? `🏠 ${property.title}` : null,
      draft.location ? `📌 ${draft.location}` : null,
      '',
      '_Confirm or adjust it on your Calendar._',
    ]
      .filter((l): l is string => l !== null)
      .join('\n'),
  });

  const confirmationWamid = await replyAndLog({
    phoneNumberId,
    accessToken,
    toPhone: contactRecord.phone,
    conversationId: conversation.id,
    text: formatInboundConfirmation({
      contactName: contactRecord.name ?? null,
      title,
      eventType,
      startIso,
      propertyTitle: property?.title || null,
      location: draft.location,
    }),
  });
  await recordBotTarget({
    accountId,
    waMessageId: confirmationWamid,
    entityType: 'appointment',
    entityId: inserted.id as string,
    client: admin,
  });
  return true;
}

async function applyLeadVisitCorrection(params: {
  admin: ReturnType<typeof supabaseAdmin>;
  text: string;
  contactRecord: { id: string; phone: string; name?: string | null };
  conversationId: string;
  accountId: string;
  agentUserId: string;
  accessToken: string;
  phoneNumberId: string;
}): Promise<boolean> {
  const { admin, text, contactRecord, conversationId, accountId } = params;
  const instruction = normalizeCompactMeridiemTime(text);
  const namesClockTime = VISIT_TIME_CUE.test(instruction);
  if (
    !hasScheduleTimeCorrection(instruction) ||
    (!namesClockTime && !LEAD_CHANGE_CUE.test(instruction))
  ) {
    return false;
  }

  const target = await latestBotTargetForPrompt({
    accountId,
    conversationId,
    entityType: 'appointment',
    prompt: INBOUND_CONFIRMATION,
    withinHours: 24,
    client: admin,
  });
  if (!target?.waMessageId) return false;

  const { data: row, error } = await admin
    .from('appointments')
    .select(
      'id, title, event_type, start_time, end_time, location, description, transcript, status, assigned_to'
    )
    .eq('id', target.entityId)
    .eq('account_id', accountId)
    .eq('contact_id', contactRecord.id)
    .maybeSingle();
  if (error || !row || row.status !== 'scheduled') return false;

  if (!(await hardBurn(accountId, 'event_parse'))) return false;

  let draft: ParsedEventDraft;
  try {
    draft = await parseEventUpdate({
      current: {
        title: row.title as string,
        event_type: (row.event_type as string) ?? null,
        start_time: utcIsoToIstLocal(row.start_time as string),
        end_time: utcIsoToIstLocal((row.end_time as string) ?? null),
        location: (row.location as string) ?? null,
        agenda: null,
        contact_name: null,
        property_hint: null,
      },
      instruction,
    });
  } catch (err) {
    console.error('[wa-scheduler] lead correction parse failed:', err);
    return false;
  }

  const startIso = istLocalToUtcIso(draft.start_time);
  if (draft.intent !== 'schedule' || !startIso) return false;
  const startMs = new Date(startIso).getTime();
  if (startMs <= Date.now()) return false;

  const previousStartMs = new Date(row.start_time as string).getTime();
  const previousEndMs = row.end_time
    ? new Date(row.end_time as string).getTime()
    : previousStartMs + 60 * 60 * 1000;
  const parsedEnd = istLocalToUtcIso(draft.end_time);
  const parsedEndMs = parsedEnd ? new Date(parsedEnd).getTime() : null;
  const endMs =
    parsedEndMs !== null &&
    parsedEndMs > startMs &&
    (startMs === previousStartMs || parsedEndMs !== previousEndMs)
      ? parsedEndMs
      : startMs + Math.max(previousEndMs - previousStartMs, 15 * 60 * 1000);
  const moved = startMs !== previousStartMs || endMs !== previousEndMs;
  if (!moved && !namesClockTime) return false;

  const leadNote = text.replace(/\s+/g, ' ').trim().slice(0, 300);
  const { error: updErr } = await admin
    .from('appointments')
    .update({
      start_time: new Date(startMs).toISOString(),
      end_time: new Date(endMs).toISOString(),
      description: [row.description as string | null, `Lead: ${leadNote}`]
        .filter(Boolean)
        .join('\n'),
      transcript: [row.transcript as string | null, text]
        .filter(Boolean)
        .join('\n'),
      ...(moved
        ? {
            reminder_morning_sent: false,
            reminder_1h_sent: false,
            agent_reminder_sent: false,
            reschedule_requested_at: null,
            client_confirmed_at: null,
          }
        : {}),
    })
    .eq('id', row.id as string)
    .eq('account_id', accountId);
  if (updErr) {
    console.error('[wa-scheduler] lead correction update failed:', updErr);
    return false;
  }

  const finalStartIso = new Date(startMs).toISOString();
  const leadName = contactRecord.name || contactRecord.phone;
  const title = row.title as string;
  const eventType = (row.event_type as string) || 'other';
  await createNotification({
    accountId,
    userId: (row.assigned_to as string | null) || params.agentUserId,
    type: 'appointment_booked',
    eventKey: 'appointment_booked',
    title: `${leadName} asked to change the time`,
    body: [title, `🕐 ${whenLabel(finalStartIso)}`, `📝 ${leadNote}`].join(
      '\n'
    ),
    entityType: 'appointment',
    entityId: row.id as string,
    link: '/calendar',
    whatsappText: [
      '📅 *A lead asked to change the time*',
      `👤 ${leadName}`,
      `${EVENT_TYPE_EMOJI[eventType] || '🗓'} ${title}`,
      `🕐 ${whenLabel(finalStartIso)}`,
      `📝 ${leadNote}`,
      '',
      '_Confirm or adjust it on your Calendar._',
    ].join('\n'),
  });

  const wamid = await replyAndLog({
    phoneNumberId: params.phoneNumberId,
    accessToken: params.accessToken,
    toPhone: contactRecord.phone,
    conversationId,
    text: formatInboundConfirmation({
      contactName: contactRecord.name ?? null,
      title,
      eventType,
      startIso: finalStartIso,
      propertyTitle: null,
      location: (row.location as string) ?? null,
      updated: true,
      note: leadNote,
    }),
  });
  await recordBotTarget({
    accountId,
    waMessageId: wamid,
    entityType: 'appointment',
    entityId: row.id as string,
    client: admin,
  });
  await clearBotTarget({
    accountId,
    waMessageId: target.waMessageId,
    client: admin,
  });
  return true;
}
