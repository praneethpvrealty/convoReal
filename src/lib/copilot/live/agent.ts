import {
  alreadySentLine,
  countPeople,
} from '../../broadcasts/audience-warnings';
import { CHUNKS } from '../chunks';
import {
  completeScheduleTime,
  isUpdateCommandType,
  meterNote,
  needsScheduleTime,
  recognizeCommand,
} from '../commands';
import { requestsShare, resolveCopilotAction } from '../actions';
import {
  buildLiveGreeting,
  GREETING_VIEW_ONLY,
  readGreetingRequest,
  readModelGreeting,
  type GreetingRequest,
} from '../greeting-request';
import { OCCASIONS } from '../../greetings/occasions';
import { entityHref, type EntityReference } from '../entities';
import { isListingAudienceShare } from '../intent';
import type { AnswerResult, ChatTurn } from '../engine';
import {
  interestReasonLabel,
  propertyLabel,
  type InterestSignal,
  type PropertyInterestAudience,
  type PropertyInterestQuery,
  type PropertyInterestResult,
} from '../property-interest';
import {
  BROADCAST_MESSAGE_MAX,
  singleLineMessage,
} from '../../broadcasts/carrier-template';
import { cutText } from '../../broadcasts/personal-follow-up';
import { describeLiveEntities, liveEntity, type LiveEntity } from './catalog';
import { liveListLink } from './list-link';
import {
  livePeopleGroups,
  readLiveAudience,
  readLiveListRoles,
  sortLivePeople,
  type LivePeopleQuery,
  type LivePerson,
  type LivePersonSource,
} from './people';
import type {
  LiveDelivery,
  LiveSent,
  LiveSentPerson,
} from './broadcast-history';
import type { LiveListingOffer } from './listing-offer';
import type { LiveUnreached } from './people-query';
import { pointsAtScreen } from './screen';
import { liveBroadcastTitle } from './ticks';
import {
  buildUnreachedResult,
  LIVE_FOLLOW_UP_NO_LINK,
  LIVE_NOBODY_TITLE,
  nobodyUnreachedText,
} from './unreached';
import { readMissingFieldsLead } from '../create-command-drafts';
import {
  LIVE_NOTE_EMPTY,
  LIVE_NOTE_LONG,
  LIVE_NOTE_MAX_CHARS,
  LIVE_NOTE_READ_ONLY,
  LIVE_NOTE_TITLE,
  LIVE_NOTE_WAITING,
  LIVE_NOTE_WHO,
  liveNoteCard,
} from './note';
import {
  LIVE_COMMAND_DROP,
  LIVE_COMMAND_MORE,
  LIVE_COMMAND_NOTE,
  LIVE_COMMAND_TAP,
  liveCommandCard,
  liveCommandAsked,
  liveCommandProposal,
  liveCommandRevised,
  liveCommandSaid,
} from './command-card';
import {
  buildInvoiceResult,
  isLiveInvoice,
  isLiveInvoiceCard,
  LIVE_INVOICE_RATE,
  LIVE_INVOICE_WHO,
  liveInvoiceAsk,
  readGst,
  readPercent,
  readRupees,
  type LiveInvoicePlan,
} from './invoice';
import { splitBengaluruZones } from '../../bengaluru-zones';
import type { LiveRecord, LiveRecordQuery, LiveRecordResult } from './records';
import type {
  LiveEvent,
  LiveInvoice,
  LivePicked,
  LiveResult,
  LiveResultGroup,
  LiveResultItem,
  LiveScreenGroup,
} from './protocol';

export const LIVE_MAX_STEPS = 3;
const MAX_CALLS_PER_STEP = 4;
const MAX_GROUPS = 4;
const MAX_NOTES = 3;
const MAX_ITEMS = 100;
const MAX_MESSAGE_PEOPLE = 10;
const MAX_ABOUT = 5;
const MAX_CHOICES = 8;
const MAX_SHARE_PEOPLE = 20;
const MAX_CARRY_CHARS = 300;
const RECENT_BROADCASTS = 5;
export const LIVE_BROADCAST_LIMIT = 500;
const ROWS_SHOWN_TO_MODEL = 25;

export interface LiveAgentInput {
  message: string;
  pathname: string;
  history: ChatTurn[];
  entities: EntityReference[];
  /** English name of the language the member reads the app in. */
  languageName: string;
  /** The member can look but not create or send. */
  readOnly?: boolean;
  now?: Date;
  signal?: AbortSignal;
  emit: (event: LiveEvent) => void;
  model: (prompt: string, system: string) => Promise<string>;
  records: (
    query: LiveRecordQuery
  ) => Promise<LiveRecordResult | { error: string }>;
  interest: (query: PropertyInterestQuery) => Promise<PropertyInterestResult>;
  /** Everyone behind an interest answer, not only the rows listed. */
  audience: (query: PropertyInterestQuery) => Promise<PropertyInterestAudience>;
  /** What decides whether a message goes to each contact already picked. */
  people: (query: LivePeopleQuery) => Promise<LivePerson[]>;
  /** The people one broadcast did not arrive for, and what it said. */
  unreached: (broadcastId: string) => Promise<LiveUnreached | null>;
  /** Marketing limits and missed broadcasts of the people picked. */
  delivery: (contactIds: string[]) => Promise<Map<string, LiveDelivery>>;
  /** Who past broadcasts mentioning these words went to. */
  sent: (words: string) => Promise<LiveSent>;
  /** The facts and public page a broadcast about a listing ends with. */
  offer: (
    listingId: string,
    toAgents: boolean
  ) => Promise<LiveListingOffer | null>;
  /** The row the member tapped when the last result asked which one. */
  picked?: LivePicked;
  /** The app can show a drafted change as a card and confirm it there. */
  commandCard?: boolean;
  /** The draft waiting on the last card, as the app holds it. */
  draft?: string;
  /** The app can show a drafted note as a card and save it there. */
  noteCard?: boolean;
  /** The id a drafted note is saved under, so a second tap adds nothing. */
  newId?: () => string;
  /** The listing or contact whose own screen the member is on. */
  open?: LivePicked;
  /** The result card open when the member asked, re-read by id. */
  screen?: LiveScreenGroup[];
  /** Works an invoice out from the records, or says what is missing. */
  invoice: (asked: LiveInvoice) => Promise<LiveInvoicePlan | { error: string }>;
  /** Existing WhatsApp chats by contact. Never starts one. */
  chats: (contactIds: string[]) => Promise<Map<string, string>>;
  /** The existing Helper: guides, tours and confirmable instructions. */
  helper: (about?: LiveHelperSubject) => Promise<AnswerResult>;
}

/** The records on screen an instruction was about. */
export interface LiveHelperSubject {
  message: string;
  entities: EntityReference[];
  /** The waiting draft this instruction corrects. */
  replaces?: string;
}

interface Handle {
  id: string;
  label: string;
  rows: LiveRecord[];
  total: number;
  note?: string;
  /** The rows come from a capped set, so the list may miss older records. */
  partial?: string;
  entity?: string;
  seeAll?: { navigateTo: string; label: string };
  /** What the list is, in words the member reads. */
  heading?: string;
  /** The interest read behind the rows, repeated in full for a broadcast. */
  interest?: PropertyInterestQuery;
  /** The listing the interest read was about. */
  listing?: string;
  /** The words a contact search looked for. */
  text?: string;
  /** The listing or project as the member said it. */
  probe?: string;
}

export const LIVE_PARTIAL_NOTE =
  'Only the 100 most recent matches were checked, so this list may be incomplete. Add a detail to narrow it.';

/** Screens that drop their current filters when a link carries `list=all`. */
const RESETTABLE_LISTS = ['/contacts', '/inventory'];

const PAGE_PARAMS: Record<string, readonly string[]> = {
  '/contacts': [
    'tab',
    'search',
    'classification',
    'interest_project',
    'tag',
    'filter',
  ],
  '/inventory': ['search', 'sort', 'tab'],
  '/calendar': ['filter'],
  '/broadcasts': ['tab'],
  '/dashboard': ['tab'],
  '/liaisons': ['tab'],
  '/automations': ['tab'],
  '/settings': ['tab'],
};

const SIGNALS: readonly InterestSignal[] = [
  'any',
  'enquired',
  'viewed',
  'shortlisted',
  'visited',
  'liked',
  'interested',
];

function livePages(): Array<{ route: string; title: string; body: string }> {
  return CHUNKS.filter(
    (chunk) =>
      chunk.kind === 'page' &&
      !!chunk.route &&
      (chunk.audience ?? 'agent') === 'agent'
  ).map((chunk) => ({
    route: chunk.route as string,
    title: chunk.title,
    body: chunk.body,
  }));
}

const MANY_PEOPLE =
  /\b(?:all|every|everyone|everybody|people|contacts|buyers|clients|customers|leads|owners|those|them)\b/i;
const WRITES_A_MESSAGE =
  /\b(?:(?:send|write|draft|prepare)\b.{0,40}\b(?:messages?|notes?|check[- ]?ins?|follow[- ]?ups?|updates?|reminders?)|messages?\s+(?:to\s+)?(?:all|every|everyone|everybody|the|those|them)|reach\s+out\s+to|check\s+in\s+with|follow\s+up\s+with)\b/i;

/** One message to many people: a broadcast, whatever word the member used. */
export function isLiveBroadcast(message: string): boolean {
  return (
    /\bbroadcasts?\b/i.test(message) ||
    (WRITES_A_MESSAGE.test(message) && MANY_PEOPLE.test(message))
  );
}

const OWN_WHATSAPP =
  /\b(?:from|via|through|by|on|use|using|with)\s+(?:the\s+|a\s+)?(?:my|personal|own)\b(?:\s+\w+){0,2}\s+(?:whats\s?app|number|phone)\b|\bfrom\s+my\s+whats\s?app\b|\bpersonally\b/i;
const SENDING =
  /\b(?:(?:re)?send|message|text|forward|share|write|contact|follow(?:ing)?[\s-]?up)\b/i;
const NOT_REACHED =
  /\b(?:fail(?:ed|s|ures?)?|undelivered|unreached|missed)\b|\b(?:not|never|(?:did|could|was|were|has|have)\s?n['’]?t)\s+(?:\w+\s+){0,2}?(?:reach(?:ed)?|deliver(?:ed)?|get|got|go|gone|receive[d]?|arrived?)\b/i;

/** What a broadcast could not deliver, sent on from the member's own number. */
export function isLiveFollowUp(message: string): boolean {
  return (
    SENDING.test(message) &&
    OWN_WHATSAPP.test(message) &&
    NOT_REACHED.test(message)
  );
}

export function asksOwnWhatsApp(message: string): boolean {
  return SENDING.test(message) && OWN_WHATSAPP.test(message);
}

const NAMES_A_LISTING =
  /\b(?:propert(?:y|ies)|listings?|villas?|plots?|flats?|apartments?|house|site|brochure|photos?|details|location|floor\s?plan)\b/i;
const NAMES_THE_MESSAGE = /\b(?:messages?|broadcasts?)\b/i;

const REFERS_BACK =
  /\b(?:it|this|that|them|these|those|same|the\s+(?:messages?|broadcasts?|rest|others|ones))\b/i;
const TO_ONE_PERSON =
  /\b(?:it|this|that)\s+to\s+(?!(?:the|them|those|these|all|every\w*|each|people|buyers|agents|owners|who\w*|\d+)\b)\w/i;

/**
 * "Send it from my personal WhatsApp" is about the people a broadcast missed
 * when that broadcast was sent and is on the card, open on screen, or its
 * failures were the last thing asked about.
 */
function isLiveFollowUpHere(input: LiveAgentInput): boolean {
  if (isLiveFollowUp(input.message)) return true;
  if (
    !asksOwnWhatsApp(input.message) ||
    !REFERS_BACK.test(input.message) ||
    TO_ONE_PERSON.test(input.message) ||
    input.entities.some(({ kind }) => kind === 'property' || kind === 'contact')
  ) {
    return false;
  }
  if (
    NAMES_A_LISTING.test(input.message) &&
    !NAMES_THE_MESSAGE.test(input.message)
  ) {
    return false;
  }
  const before =
    input.history.filter(({ role }) => role === 'user').at(-1)?.text ?? '';
  return (
    input.open?.entity === 'broadcasts' ||
    input.picked?.entity === 'broadcasts' ||
    !!input.screen?.some(({ entity }) => entity === 'broadcasts') ||
    isLiveFollowUp(before) ||
    (/\bbroadcasts?\b/i.test(before) && NOT_REACHED.test(before))
  );
}

/** Sending a listing to someone: the app's Share screen does it. */
export function isLiveShare(message: string): boolean {
  return requestsShare(message);
}

export function isLiveDelegated(
  message: string,
  entities: readonly EntityReference[]
): boolean {
  const selected = entities.some(
    (entity) => entity.kind === 'property' || entity.kind === 'event'
  );
  const action = resolveCopilotAction(message, [...entities]);
  return (
    (selected &&
      isListingAudienceShare(
        message,
        entities.some((entity) => entity.kind === 'property')
      )) ||
    recognizeCommand(message, entities) != null ||
    needsScheduleTime(message) ||
    (action != null && (action.kind === 'proposal' || selected))
  );
}

export function buildLivePagePath(
  route: unknown,
  params?: unknown
): string | null {
  if (typeof route !== 'string') return null;
  const page = livePages().find((entry) => entry.route === route.trim());
  if (!page) return null;
  const allowed = PAGE_PARAMS[page.route] ?? [];
  const search = new URLSearchParams();
  if (params && typeof params === 'object' && !Array.isArray(params)) {
    for (const [key, raw] of Object.entries(
      params as Record<string, unknown>
    )) {
      if (!allowed.includes(key)) continue;
      const value =
        typeof raw === 'string' || typeof raw === 'number'
          ? String(raw).trim().slice(0, 80)
          : '';
      if (value) search.set(key, value);
    }
  }
  const query = search.toString();
  return query ? `${page.route}?${query}` : page.route;
}

function pageTitle(route: string): string {
  return livePages().find((page) => page.route === route)?.title ?? 'page';
}

export function buildLiveSystemPrompt(input: {
  pathname: string;
  languageName: string;
  now: Date;
}): string {
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'full',
  }).format(input.now);
  const isoToday = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
  }).format(input.now);
  const pages = livePages()
    .map((page) => {
      const params = PAGE_PARAMS[page.route];
      return `- ${page.route} (${page.title})${params ? ` params: ${params.join(', ')}` : ''}: ${page.body.slice(0, 140)}`;
    })
    .join('\n');
  return [
    'You are the Helper inside ConvoReal, a CRM for real-estate brokers in India. The member spoke or typed a task. You carry it out by reading their records with tools and then showing a result on their screen. You never invent a name, number or record: everything you show comes from tool results.',
    `Today is ${today} (${isoToday}), India time. The member is on ${input.pathname}.`,
    '',
    'RECORD KINDS (tool find_records):',
    describeLiveEntities(),
    '',
    'PAGES (for "open"):',
    pages,
    '',
    'TOOLS',
    '- find_records {"entity": kind, "text"?: words to match across that record\'s names, areas, projects, tags and notes, "filters"?: {name: value}, "sort"?: name, "limit"?: 1-25, "within"?: "s1"}. Number filters accept a value or {"min","max"}; date filters accept {"from","to"} as YYYY-MM-DD. Use text for a project or locality name. Use few, distinctive words: "meridian park", not "buyers of the project meridian park".',
    '- A part of Bengaluru ("North Bangalore", "East Bengaluru", "South-East Bangalore", "ORR", "CBD") goes in text exactly as said, for contacts and listings: the app searches every locality it covers, so never list the localities yourself and never repeat the search without it. Put the kind of property in filters or as one more word: text "North Bangalore" with filters {"type": "commercial"}.',
    '- who_engaged {"listing"?: listing or project name, "contact"?: person name, "row"?: "s1.1", "signal"?: any | enquired | viewed | shortlisted | visited | liked | interested, "days"?: number}. People who enquired about, viewed, visited or are in a deal journey for a listing; or with "contact", the listings that person engaged with. "row" names one exact listing or contact from a list instead of a name. With none of them, activity across all listings in the last "days".',
    '- who_was_sent {"text": listing or project name}. Everyone a past WhatsApp broadcast mentioning those words went to, and whether it arrived. Call it before you say that people were or were not sent, told or messaged about something; without it, say nothing about that.',
    '',
    'THE RECORD OPEN ON SCREEN',
    '- When the member is on one listing\'s or one contact\'s own screen, it comes as o1. "Send this to Chetan", "share it", "who enquired about this" are about o1.1: use "listing": "o1.1", "row": "o1.1" or "about": ["o1.1"] without looking it up.',
    '',
    'THE LIST ON SCREEN',
    '- When the member asks while looking at a result, its lists come first as s1, s2. "The first three", "them", "only the ones from this week" mean those rows, in that order.',
    '- To narrow a list on screen, call find_records with "within": "s1" plus the extra filters. When the list says it shows only the first part of its total, repeat its own search with the extra filters added instead, without "within", so the rest is not missed.',
    '- To message people on screen, reply {"task": "...", "message": {"rows": ["s1.1", "s1.2"], "text"?: "the message, written to the customer, only if the member said what to say"}}. It opens a draft in each chat; the member sends it. Never use "message" to send a listing or its details: that is "share".',
    '- When the member wants any other change to records on screen, reply {"helper": true, "about": ["s1.1"]} naming the rows meant.',
    '',
    'WHAT THE APP ALREADY DOES (always use these; never write your own version)',
    '- "Share / send / forward <listing> (or its details, photos, brochure, link) to <person>": the app has a Share screen that sends the listing with its photos, price and link through an approved WhatsApp template. Find the listing with find_records on properties and each person with find_records on contacts, in the same step, then reply {"task": "...", "share": {"listing": "r1.1", "to": ["r2.1"]}}. It opens that Share screen with the listing and those people already picked. Never write the listing details into a "message" yourself.',
    '- No person named ("share the Indiranagar villa"): reply "share" with only "listing". "Share it with everyone who enquired about it" or "with its audience": add "audience": true and no "to".',
    '- The member says "agent", "buyer", "owner" or "broker" after a name to say who they mean: search the name as text and add filters {"classification": that word}. Do not put the role word in "text".',
    '- One message to many people: "broadcast" below. A reminder, a calendar event, a new record or a change to one: {"helper": true}, which opens the app\'s own confirm card.',
    '',
    'ONE MESSAGE TO MANY PEOPLE (a broadcast)',
    '- "Send / broadcast a message to everyone interested in <listing>", "check in with all the buyers of <project>", "reach out to these people": first get the people with who_engaged or find_records, then reply {"task": "...", "broadcast": {"from": ["r1"], "text": "the message"}}. "from" names whole lists of people; add "rows": ["r2.3"] for single people.',
    `- You write "text" yourself from what the member asked: one short paragraph of at most ${BROADCAST_MESSAGE_MAX} characters, with no greeting, no customer name and no sign-off, because the broadcast adds "Hello <name>, here is an update from <agency>" before it and a line inviting a reply after it. Name the listing or project the message is about. The project that picks the people is often a different one: in "tell the Duo City buyers that the Meridian Park owner agreed", the message is about Meridian Park and never mentions Duo City. State only facts the member gave or the listing's own title says, such as a corner plot, and make the reason to be interested clear. When the message offers one listing, find it with find_records on properties and pass it as "about": the app then adds its price, locality and link after your words, so never write a price or a link yourself. Write it in the language the member asked for, otherwise in English. A request to "pick the right template" means writing this text; there is one broadcast template.`,
    '- Who gets it is the app\'s decision, not yours. Name whole lists in "from" and leave nobody out: the app keeps the role the member asked for (buyers, agents, owners), drops anyone who asked to stop or said not interested, and shows the member every person with the reason, to tick or untick. Do not add a classification filter to find_records for a broadcast. When the role was said earlier and not in this task, add "who": "buyers". When the message is about a listing that is a row, add "about": "r2.1".',
    '- A broadcast reply only prepares it. The member reviews the message and the people and presses Send themselves.',
    '',
    "SENDING ON FROM THE MEMBER'S OWN WHATSAPP",
    `- A festival or occasion card, banner, poster or wishes for clients, in any language ("Create a New Year card for my clients", "Diwali ka card banao"): the app has a Greetings screen that writes it and designs a card with the agency's own banner. Reply at once, without tools, {"task": "...", "greeting": {"occasion": "new_year", "create": true}}. "occasion" is one of ${OCCASIONS.map(({ id }) => id).join(', ')}; leave it out for any other occasion. "create" is true only when the member asked for it to be made. Wishes to one named person are a "message".`,
    '- "Send this from my personal WhatsApp to the people it didn\'t reach", "message the failed ones from my own number": reply {"task": "...", "followUp": {"broadcast": "r1.1", "listing"?: "r2.1", "text"?: "only if the member said what to write"}}. The app lists who did not get that broadcast and why, leaves out agents and anyone who asked to stop, leaves people under WhatsApp\'s marketing limit for the member to tick, and opens the chats one by one. Never use "broadcast", "message" or "share" for this.',
    '- "Send it from my personal WhatsApp" right after a broadcast or a follow-up card means the same thing, even when nothing is said about failures.',
    '- "broadcast" is one row of a broadcasts list: the one the card on screen is about, o1.1 when a broadcast is open on screen, otherwise the one the member named, otherwise the newest one with failed messages. Each row shows what it said. Several could be meant: "choose".',
    '- When what it said offers one listing, find that listing first with find_records on properties (its project or area) and pass it as "listing", so each person gets their own tracked link. Leave "listing" out when none clearly matches.',
    '',
    'A BROKERAGE INVOICE',
    '- "Raise / create / prepare an invoice for <person> for <property> at 1% of 7.25 Cr": the app makes brokerage invoices. In one step find the person with find_records on contacts, and the property with find_records on properties, using its number and area as text ("site number 27 HBR Layout"). Then reply {"task": "...", "invoice": {"contact": "r1.1", "listing"?: "r2.1", "deal"?: "r3.1", "property"?: "Site No. 27, HBR Layout", "value"?: "7.25 Cr", "percent"?: 1, "amount"?: "5 lakh", "discount"?: "500", "gst"?: 18, "side"?: "buyer"}}. The app works out the brokerage, GST and total and shows a draft to confirm. Never work out amounts yourself, never say invoices cannot be made, and never reply "helper" for a request to make one.',
    '- "contact" is who the invoice is billed to. "side" is "buyer" when they are buying ("for his purchase") and "seller" when they are selling. Copy "value", "percent", "amount" and "discount" as the member said them, and leave out what they did not say.',
    '- "gst" only when the member speaks about GST or tax on this invoice: the rate they say ("add 18% GST", "select the GST also, 18 percent" is 18), 18 when they ask for GST without a rate ("with GST", "plus GST", "charge GST"), and 0 when they want none ("without GST", "no GST", "remove the GST"). Leave it out otherwise and the invoice settings decide. You can set it: never say GST is changed somewhere else and never reply "helper" for it. When a later correction is about something else, keep the GST the card already shows: the full rate when it lists GST ("CGST and SGST at 9% each" is 18), 0 when it says no GST as the member asked.',
    '- "listing" only when that very property is in the results. A listing with another number is a different property: 28 is not 27. When the property is not in the inventory, leave "listing" out and put the member\'s own words in "property"; the invoice does not need a listing. When the member says to use another listing in its place, pass that listing and still put the property they named in "property".',
    '- Never answer "choose" with listings that are not the property named. "Choose" only between people with the same name, or listings that all fit the words.',
    '- The property may not be saved and the member may correct you: "it is not in this list, use 28", "make it 2 percent", "add GST". Those continue the same invoice. Take everything already settled from EARLIER IN THIS CONVERSATION and reply "invoice" again.',
    '- "Which invoices are unpaid / outstanding / pending", "invoices raised this month", "the invoice for <person>": these read invoices that already exist. Use find_records on invoices (status "unpaid" covers issued and sent; a person or property goes in text) and reply "final" with the rows. Never reply "invoice" for these: that makes a new draft.',
    '- "Send / email / WhatsApp the invoice to <person>", "issue it", "mark it paid": you do not send, issue or settle an invoice. Find it on invoices and reply "final" with its row, and say it is sent, issued or marked paid from the invoice itself, which the row opens. Never say an invoice was sent, issued or paid.',
    '',
    'NAMES YOU HAVE TO FIND',
    '- When the task names a listing, project or person, look it up with tools. Never ask the member to select it with #, @ or &, and never reply "helper" only because nothing is selected.',
    '- When exactly one record matches and the task is to change it or act on it, reply {"helper": true, "about": ["r1.1"]}. Sharing a listing is "share", above.',
    '',
    'A NOTE ON A CLIENT',
    '- Asking to note, record or keep something about one client ("note that Anand wants possession by March", "add a note for Kiran: budget is now 2 crore", "he is free 10 am to 5 pm, note it"): find the person with find_records on contacts, then reply {"task": "...", "note": {"about": "r1.1", "text": "Wants possession by March."}}. The app drafts the note on that contact and saves it only when the member taps. Never reply "helper" for this, and never say you noted or saved it.',
    '- "text" is what to keep, in the member’s own words and language: drop the request itself ("note that", "add a note for Kiran") and add nothing they did not say. A contact open on screen or listed alone is who "this client", "him" or "her" means.',
    '- When two people fit the name, reply "choose". When no client is named, open or listed, reply {"note": {"text": "..."}} and the app asks who it is about.',
    `- When the last Helper card in EARLIER IN THIS CONVERSATION starts "${LIVE_NOTE_TITLE}" and ends "${LIVE_NOTE_WAITING}", the member may correct that note ("make it April", "also say he prefers east facing"): find the same person again and reply "note" with the whole corrected text. When they only agree or ask to save it ("yes", "save it"), reply at once {"note": {"save": true}}; only the button saves.`,
    '- A note is not a reminder. "Remind me to…" and anything to be done on a day stays {"helper": true}.',
    '',
    'A DRAFT WAITING TO BE CONFIRMED',
    `- When the last Helper card in EARLIER IN THIS CONVERSATION has an "Asked:" line and ends "${LIVE_COMMAND_NOTE}", a calendar event, to-do or new record is waiting on that card, or the Helper asked there for a detail it still needs. When the member now corrects it, adds to it or gives that detail ("make it 11 am", "schedule on Jan 4th", "no, it is with Mr Reddy", "Lochan is joining too", "add that it is a joint venture discussion", "his number is 98450 12345"), reply at once, without tools, {"helper": true, "revise": true}. The app redrafts the card from everything they said and drops the draft it replaces.`,
    '- When they only agree or ask to save it ("yes", "confirm", "save it", "go ahead"), in any language, reply {"helper": true, "confirm": true}. Only the button on the card saves. When they only ask to drop it ("cancel that", "never mind"), reply {"helper": true, "cancel": true}.',
    '- When they ask for something else instead, a new event for another person included, handle that as usual and leave those out.',
    '- When several records could be meant, or none matches the name and you found near matches, reply {"task": "...", "choose": {"from": "r1", "pick"?: [row numbers], "ask": "Which listing did you mean?", "carry": "the whole task as one instruction, naming everything already settled, e.g. Share a Vijaya Bank Layout listing with Chetan Kumar (agent)"}}. The member taps one and the task in "carry" runs again about that row.',
    "- Ask only about what is really unclear. A person's full name that matches one contact, or one contact once the role filter is applied, is settled: do not ask. When both the listing and the person are unclear, ask about the listing first.",
    '- When the member answers your question by saying a name instead of tapping, EARLIER IN THIS CONVERSATION holds the task they are still on: carry on with that task, and keep everything they already settled.',
    '- A name the member spoke may be misheard. If nothing matches, search again with the most distinctive word alone before giving up.',
    '',
    'HOW TO WORK',
    '- "Buyers / leads / who is interested in <project or listing>": call BOTH who_engaged {"listing"} and find_records on contacts with the name as text, in the same step. They answer different things: real activity on the listing, and contacts whose requirement, tags or notes mention it.',
    '- Ask for everything you need in one step when you can. You get at most three steps.',
    '- A question about how to do something in the app, a request to change, create or schedule something, or small talk: reply {"helper": true}. You cannot change records yourself. Sharing a listing, messages to people, greeting cards and a note on a client are the exception: use the "share", "message", "broadcast", "greeting" and "note" replies.',
    '- "Call / phone / ring <person>", "I want to call <person>": find the person with find_records on contacts and reply "final" with that row. Each contact row on the card has a Call button that dials from the member\'s phone and then asks how the call went, so never reply "helper" for this and never say you cannot call. You never see or say a phone number. "Schedule a call…" or a call at a set time is still {"helper": true}.',
    '- "Open / go to / take me to <page>": reply "final" at once with "open" and no groups. No tool call is needed.',
    '- If no tool can answer, reply {"helper": true}.',
    '',
    'REPLY WITH JSON ONLY, one of:',
    '{"task": "3-6 word name of the task", "calls": [{"tool": "...", "args": {...}}]}',
    '{"task": "...", "final": {"title": "short headline with the count, e.g. 16 contacts match Meridian Park", "summary": "one or two sentences to read aloud", "groups": [{"heading": "what this list is", "from": "r1", "pick"?: [row numbers to keep]}], "notes": ["honest caveat, e.g. some matches are only a tag"], "open"?: {"page": "/contacts", "params": {"search": "meridian"}} or {"row": "r1.3"}}}',
    '{"task": "...", "message": {"rows": ["r1.1"], "text"?: "..."}}',
    '{"task": "...", "share": {"listing": "r1.1", "to"?: ["r2.1"], "audience"?: true}}',
    '{"task": "...", "broadcast": {"from": ["r1"], "rows"?: ["r2.1"], "text": "...", "who"?: "buyers", "about"?: "o1.1"}}',
    '{"task": "...", "invoice": {"contact": "r1.1", "listing"?: "r2.1", "property"?: "...", "value"?: "...", "percent"?: 1, "amount"?: "...", "discount"?: "...", "gst"?: 18, "side"?: "buyer"}}',
    '{"task": "...", "note": {"about"?: "r1.1", "text": "...", "save"?: true}}',
    '{"task": "...", "followUp": {"broadcast": "r1.1", "listing"?: "r2.1", "text"?: "..."}}',
    '{"task": "...", "greeting": {"occasion"?: "new_year", "create"?: true}}',
    '{"task": "...", "choose": {"from": "r1", "pick"?: [1, 2], "ask": "...", "carry"?: "..."}}',
    '{"helper": true, "about"?: ["s1.1"], "revise"?: true, "confirm"?: true, "cancel"?: true}',
    '',
    'RULES FOR final',
    '- groups point at tool results by handle (r1, r2...). Omit "pick" to list them all. Use "pick" only to drop rows that do not answer the question.',
    '- Counts in title and summary must equal the totals the tools reported.',
    '- The app shows each record once, in the first list that holds it. When two lists mean different things, say so in notes. When a tool returned nothing, say that plainly.',
    '- "open" is the screen to leave the member on: a page with params that reproduces the list, or one row when the task was to find a single record.',
    `- Write task, title, summary, headings and notes in ${input.languageName}. Keep names of people and listings as they are.`,
  ].join('\n');
}

function describeHandle(handle: Handle): string {
  const head = `${handle.id} = ${handle.label}: ${handle.total} total${
    handle.total > handle.rows.length
      ? `, first ${handle.rows.length} shown`
      : ''
  }${handle.note ? ` (${handle.note})` : ''}`;
  if (!handle.rows.length) return head;
  const rows = handle.rows.slice(0, ROWS_SHOWN_TO_MODEL).map((row, index) => {
    const matched = row.matched.length
      ? ` [matched in: ${row.matched.join(', ')}]`
      : '';
    return `  ${index + 1}. ${row.title}${row.subtitle ? ` | ${row.subtitle}` : ''}${matched}`;
  });
  return [head, ...rows].join('\n');
}

function parseModelJson(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function short(value: unknown, max: number): string {
  return typeof value === 'string'
    ? value.replace(/\s+/g, ' ').trim().slice(0, max)
    : '';
}

function sinceDays(
  days: unknown,
  now: Date
): { since: string; label: string } | null {
  const count = typeof days === 'number' ? Math.trunc(days) : Number.NaN;
  if (!Number.isFinite(count) || count < 1) return null;
  const bounded = Math.min(count, 365);
  return {
    since: new Date(now.getTime() - bounded * 86_400_000).toISOString(),
    label: bounded === 1 ? 'in the last day' : `in the last ${bounded} days`,
  };
}

function interestRows(
  direction: 'contacts' | 'properties',
  result: PropertyInterestResult
): LiveRecord[] {
  return result.matches.map((match) => {
    const listing = propertyLabel({
      title: match.propertyTitle,
      code: match.propertyCode,
    });
    return direction === 'contacts'
      ? {
          id: match.contactId,
          title: match.label,
          subtitle: [match.classification, interestReasonLabel(match), listing]
            .filter(Boolean)
            .join(' · '),
          navigateTo: entityHref('contact', match.contactId),
          matched: [],
        }
      : {
          id: match.propertyId,
          title: listing,
          subtitle: interestReasonLabel(match),
          navigateTo: entityHref('property', match.propertyId),
          matched: [],
        };
  });
}

/** Whether the words name a part of Bengaluru, asked for or ruled out, for
 *  a kind of record Live searches by part. No list screen reads one. */
function namesPartOfCity(entity: LiveEntity, text: string): boolean {
  if (entity.key !== 'contacts' && entity.key !== 'properties') return false;
  const { zones, excluded } = splitBengaluruZones(text);
  return zones.length + excluded.length > 0;
}

function seeAllLink(
  entity: LiveEntity,
  text: string,
  filters: Record<string, unknown> | undefined,
  ignored: string[],
  zoned = false
): Handle['seeAll'] {
  const applied = Object.fromEntries(
    Object.entries(filters ?? {}).filter(([name]) => !ignored.includes(name))
  );
  const link = liveListLink(entity, {
    text: zoned ? '' : text,
    filters: applied,
  });
  const path = buildLivePagePath(entity.page, link.params);
  if (!path) return undefined;
  const navigateTo = RESETTABLE_LISTS.includes(entity.page)
    ? `${path}${path.includes('?') ? '&' : '?'}list=all`
    : path;
  const title = pageTitle(entity.page);
  return {
    navigateTo,
    label:
      link.exact && !zoned
        ? `See all in ${title}`
        : `Open ${title} (not every filter carries over)`,
  };
}

export const LIVE_SENT_PARTIAL_NOTE =
  'Only the most recent broadcasts were checked, so someone may have been sent an older one.';

const SENT_WORDS: Record<LiveSentPerson['outcome'], string> = {
  arrived: 'arrived',
  sent: 'sent, not confirmed',
  personal: 'sent from a personal WhatsApp',
  waiting: 'waiting to be sent',
  failed: 'did not arrive',
};

function sentOn(at: string): string {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
  }).format(new Date(at));
}

async function runCall(
  input: LiveAgentInput,
  call: { tool?: unknown; args?: unknown },
  id: string,
  now: Date,
  handles: Handle[]
): Promise<Handle> {
  const args =
    call.args && typeof call.args === 'object'
      ? (call.args as Record<string, unknown>)
      : {};
  if (call.tool === 'find_records') {
    const entity = liveEntity(args.entity);
    const text = short(args.text, 80);
    if (!entity) {
      return {
        id,
        label: `find_records ${String(args.entity)}`,
        rows: [],
        total: 0,
        note: 'no such record kind',
      };
    }
    const within =
      args.within == null
        ? null
        : handles.find((handle) => handle.id === args.within);
    if (within === undefined || (within && within.entity !== entity.key)) {
      return {
        id,
        label: `find_records ${entity.key} within=${String(args.within)}`,
        rows: [],
        total: 0,
        note: 'that list is not on screen or holds another kind of record',
      };
    }
    input.emit({
      type: 'status',
      text: text
        ? `Searching ${entity.plural} for “${text}”`
        : `Reading ${entity.plural}`,
    });
    const filters =
      args.filters && typeof args.filters === 'object'
        ? (args.filters as Record<string, unknown>)
        : undefined;
    const found = await input.records({
      entity: entity.key,
      text: text || undefined,
      filters,
      ...(within ? { ids: within.rows.map((row) => row.id) } : {}),
      sort: typeof args.sort === 'string' ? args.sort : undefined,
      limit: typeof args.limit === 'number' ? args.limit : undefined,
    });
    const label = `find_records ${entity.key}${text ? ` text="${text}"` : ''}${
      args.filters
        ? ` filters=${JSON.stringify(args.filters).slice(0, 200)}`
        : ''
    }${within ? ` within=${within.id}` : ''}`;
    if ('error' in found) {
      return { id, label, rows: [], total: 0, note: found.error };
    }
    return {
      id,
      label,
      heading: text
        ? `${capitalize(entity.plural)} matching “${text}”`
        : capitalize(entity.plural),
      rows: found.records,
      total: found.total,
      note:
        [
          found.ignored.length
            ? `ignored unknown filters: ${found.ignored.join(', ')}`
            : '',
          found.partial
            ? 'only the 100 most recent text matches were filtered and sorted, so the count is a minimum'
            : '',
          within && within.total > within.rows.length
            ? `only the ${within.rows.length} rows on screen of ${within.total} were checked, so the count is a minimum`
            : '',
          found.missingUnit
            ? `no listing is saved with the number ${found.missingUnit}`
            : '',
          found.zones?.length
            ? found.partial
              ? `${found.zones.join(' and ')} was searched by the localities it covers, but more rows were found than could be checked, so this is not the whole answer for that part of the city: say so`
              : `${found.zones.join(' and ')} was searched by every locality it covers, so this is the whole answer for that part of the city: do not search it again by other words`
            : '',
        ]
          .filter(Boolean)
          .join('; ') || undefined,
      ...(entity.key === 'contacts' && text ? { text } : {}),
      partial: found.partial
        ? LIVE_PARTIAL_NOTE
        : within && within.total > within.rows.length
          ? `Only the ${within.rows.length} on screen were checked, out of ${within.total}.`
          : undefined,
      entity: entity.key,
      seeAll: within
        ? undefined
        : seeAllLink(
            entity,
            text,
            filters,
            found.ignored,
            !!found.zones?.length || namesPartOfCity(entity, text)
          ),
    };
  }
  if (call.tool === 'who_was_sent') {
    const text = short(args.text, 80);
    input.emit({
      type: 'status',
      text: `Checking past broadcasts for “${text}”`,
    });
    const sent = await input.sent(text);
    return {
      id,
      label: `who_was_sent text="${text}"`,
      heading: `Sent a broadcast mentioning “${text}”`,
      rows: sent.people.map((person) => ({
        id: person.contactId,
        title: person.name,
        subtitle: [
          person.role,
          SENT_WORDS[person.outcome],
          `“${person.broadcast}”`,
          sentOn(person.at),
        ]
          .filter(Boolean)
          .join(' · '),
        navigateTo: entityHref('contact', person.contactId),
        matched: [],
      })),
      total: sent.people.length,
      note:
        [
          sent.broadcasts.length
            ? `broadcasts: ${sent.broadcasts.map(({ name, at }) => `${name} (${sentOn(at)})`).join(', ')}`
            : 'no past broadcast mentions this',
          ...(['arrived', 'sent', 'personal', 'waiting', 'failed'] as const)
            .map((outcome) => ({
              outcome,
              count: sent.people.filter((row) => row.outcome === outcome)
                .length,
            }))
            .filter(({ count }) => count)
            .map(({ outcome, count }) => `${count} ${SENT_WORDS[outcome]}`),
          sent.partial ? 'only the newest were checked' : '',
        ]
          .filter(Boolean)
          .join('; ') || undefined,
      ...(sent.partial ? { partial: LIVE_SENT_PARTIAL_NOTE } : {}),
      entity: 'contacts',
    };
  }
  if (call.tool === 'who_engaged') {
    const exact = resolveRow(handles, args.row);
    const exactKind = exact
      ? handles.find((handle) => handle.rows.includes(exact))?.entity
      : undefined;
    const exactListing = exact && exactKind === 'properties' ? exact : null;
    const exactContact = exact && exactKind === 'contacts' ? exact : null;
    const listing = exactListing?.title ?? short(args.listing, 80);
    const contact = exactContact?.title ?? short(args.contact, 80);
    const window = sinceDays(args.days, now);
    const signal = SIGNALS.includes(args.signal as InterestSignal)
      ? (args.signal as InterestSignal)
      : 'any';
    const direction = contact && !listing ? 'properties' : 'contacts';
    const label = `who_engaged ${
      listing
        ? `listing="${listing}"`
        : contact
          ? `contact="${contact}"`
          : 'all listings'
    }`;
    let contactIds: string[] = exactContact ? [exactContact.id] : [];
    if (direction === 'properties' && !exactContact) {
      const people = await input.records({
        entity: 'contacts',
        text: contact,
        limit: 3,
      });
      contactIds = 'error' in people ? [] : people.records.map((row) => row.id);
      if (!contactIds.length) {
        return {
          id,
          label,
          rows: [],
          total: 0,
          note: 'no contact by that name',
        };
      }
    }
    if (direction === 'contacts' && !listing && !window) {
      return {
        id,
        label,
        rows: [],
        total: 0,
        note: 'name a listing, a contact or a number of days',
      };
    }
    input.emit({
      type: 'status',
      text: listing
        ? `Checking who engaged with “${listing}”`
        : contact
          ? `Checking what ${contact} engaged with`
          : 'Checking recent listing activity',
    });
    const query: PropertyInterestQuery = {
      direction,
      propertyIds: exactListing ? [exactListing.id] : [],
      ownerContactIds: [],
      ownerName: null,
      propertyProbe: exactListing ? null : listing || null,
      contactIds,
      contactName: contact || null,
      signal,
      since: window?.since ?? null,
      sinceLabel: window?.label ?? null,
      across: direction === 'contacts' && !listing,
      loose: true,
      full: true,
    };
    const roles =
      direction === 'contacts' && !isLiveBroadcast(input.message)
        ? readLiveListRoles(input.message)
        : [];
    const result = await input.interest(
      roles.length ? { ...query, roles } : query
    );
    const notes: string[] = roles.length ? [`only ${roles.join(', ')}`] : [];
    if (direction === 'contacts' && listing) {
      notes.push(
        result.properties.length
          ? `across ${result.properties.length} listing${result.properties.length === 1 ? '' : 's'}: ${result.properties
              .slice(0, 6)
              .map((property) => property.code || propertyLabel(property))
              .join(
                ', '
              )}${result.closest ? ' (closest names, not exact)' : ''}`
          : 'no listing by that name'
      );
    }
    const found = result.properties.map((property) => propertyLabel(property));
    return {
      id,
      label,
      heading:
        direction === 'properties'
          ? `Listings ${contact} engaged with`
          : listing
            ? `People who showed interest in ${found.length === 1 ? found[0] : `“${listing}”`}`
            : 'People who showed interest recently',
      rows: interestRows(direction, result),
      total: result.total,
      note: notes.join('; ') || undefined,
      entity: direction,
      ...(direction === 'contacts'
        ? {
            interest: {
              ...query,
              propertyIds: result.properties.map((property) => property.id),
              propertyProbe: null,
            },
            listing: found.length === 1 ? found[0] : listing,
            probe: listing,
          }
        : {}),
    };
  }
  return {
    id,
    label: String(call.tool),
    rows: [],
    total: 0,
    note: 'unknown tool',
  };
}

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function resolveRow(handles: Handle[], ref: unknown): LiveRecord | null {
  const match =
    typeof ref === 'string' ? /^([rso]\d+)\.(\d+)$/.exec(ref.trim()) : null;
  if (!match) return null;
  const handle = handles.find((entry) => entry.id === match[1]);
  return handle?.rows[Number(match[2]) - 1] ?? null;
}

function resultItem(row: LiveRecord, entity?: string): LiveResultItem {
  return {
    label: row.title,
    ...(row.subtitle ? { subtitle: row.subtitle } : {}),
    navigateTo: row.navigateTo,
    ...(entity ? { ref: { entity, id: row.id } } : {}),
  };
}

async function loadScreen(input: LiveAgentInput): Promise<Handle[]> {
  const groups = input.screen ?? [];
  return Promise.all(
    groups.map(async (group, index) => {
      const found = await input.records({
        entity: group.entity,
        ids: group.ids,
      });
      const rows = 'error' in found ? [] : found.records;
      return {
        id: `s${index + 1}`,
        label: `on screen: ${group.heading ?? group.entity}${
          group.source ? ` (from ${group.source})` : ''
        }`,
        rows,
        total: Math.max(group.total ?? 0, rows.length),
        entity: group.entity,
      };
    })
  );
}

function resolveRefs(
  handles: Handle[],
  refs: unknown,
  max: number
): Array<{ row: LiveRecord; entity?: string }> {
  if (!Array.isArray(refs)) return [];
  const seen = new Set<string>();
  const found: Array<{ row: LiveRecord; entity?: string }> = [];
  for (const ref of refs) {
    const row = resolveRow(handles, ref);
    if (!row || seen.has(row.id) || found.length >= max) continue;
    seen.add(row.id);
    const handle = handles.find((entry) => entry.rows.includes(row));
    found.push({ row, entity: handle?.entity });
  }
  return found;
}

const REFERENCE_KIND: Record<string, EntityReference['kind']> = {
  contacts: 'contact',
  properties: 'property',
  events: 'event',
};

/** Records a task can be about: a broadcast too, for a follow-up. */
function isLiveSubject(entity: string | undefined): entity is string {
  return !!entity && (entity === 'broadcasts' || !!REFERENCE_KIND[entity]);
}

export const LIVE_OWN_WHATSAPP_NOTE =
  'Nothing has been sent. Tap a name, then WhatsApp on their contact page, to write to them from your own number.';

/** The business inbox sends from the business number, so it is never opened
 *  for a message the member wants to send from their own. */
function buildOwnWhatsAppResult(
  people: Array<{ row: LiveRecord; entity?: string }>,
  text: string
): LiveResult {
  if (!people.length) {
    return {
      title: 'Who should I open?',
      text: 'Tell me the name of the person, or open the broadcast and ask me to send it from your personal WhatsApp to the people it did not reach.',
      groups: [],
      notes: [],
    };
  }
  return {
    title: `Message ${people.length} ${people.length === 1 ? 'person' : 'people'} from your WhatsApp`,
    ...(text ? { summary: `Draft to copy: “${text}”` } : {}),
    groups: [
      {
        items: people.map(({ row, entity }) => ({
          ...resultItem(row, entity),
          subtitle: 'Opens the contact',
        })),
      },
    ],
    notes: [LIVE_OWN_WHATSAPP_NOTE],
  };
}

async function buildMessageResult(
  input: LiveAgentInput,
  message: Record<string, unknown>,
  handles: Handle[]
): Promise<LiveResult | null> {
  const asked = Array.isArray(message.rows) ? message.rows.length : 0;
  const picked = resolveRefs(handles, message.rows, MAX_MESSAGE_PEOPLE);
  const text = short(message.text, 500);
  if (asksOwnWhatsApp(input.message)) {
    return buildOwnWhatsAppResult(
      picked.filter(({ entity }) => entity === 'contacts'),
      text
    );
  }
  const people = picked.filter(
    ({ entity }) => entity === 'contacts' || entity === 'conversations'
  );
  if (!people.length) return null;
  const chats = await input.chats(
    people.flatMap(({ row, entity }) => (entity === 'contacts' ? [row.id] : []))
  );
  let without = 0;
  const items = people.map(({ row, entity }): LiveResultItem => {
    const chat = entity === 'conversations' ? row.id : chats.get(row.id);
    if (!chat) without += 1;
    return {
      ...resultItem(row, entity),
      subtitle: chat ? 'Open the chat' : 'No chat yet. Opens the contact',
      navigateTo: chat
        ? `/inbox?c=${encodeURIComponent(chat)}${
            text ? `&draft=${encodeURIComponent(text)}` : ''
          }`
        : row.navigateTo,
    };
  });
  return {
    title: `Message ${items.length} ${items.length === 1 ? 'person' : 'people'}`,
    ...(text ? { summary: `Draft: “${text}”` } : {}),
    groups: [{ items }],
    notes: [
      'Nothing has been sent. Tap a name, check the message and press send in the chat.',
      ...(without
        ? [
            `${without} of them ${without === 1 ? 'has' : 'have'} no WhatsApp chat yet.`,
          ]
        : []),
      ...(asked > MAX_MESSAGE_PEOPLE
        ? [
            `Only the first ${MAX_MESSAGE_PEOPLE} are listed. Use a broadcast to reach more people.`,
          ]
        : []),
    ],
  };
}

export const LIVE_BROADCAST_NOTE =
  'Nothing has been sent. Open the broadcast, check the message and the people, then press Send.';

function defaultBroadcastText(listing: string): string {
  return `We wanted to check whether you are still considering ${listing || 'the property we discussed'}. Is it still of interest to you?`;
}

export const LIVE_BROADCAST_NO_LINK =
  'No price or link is added, because this listing has no public page these people can open.';
export const LIVE_BROADCAST_BUSINESS_NOTE =
  'A broadcast goes from your business number. If it does not reach someone, ask me to send it to them from your personal WhatsApp.';

/** The words, then the listing's own facts and page, within the limit. */
export function withListingOffer(
  text: string,
  offer: LiveListingOffer | null
): string {
  const tail = offer
    ? ` ${[offer.facts, `Photos and full details: ${offer.url}`].filter(Boolean).join('. ')}`
    : '';
  return tail.length < BROADCAST_MESSAGE_MAX / 2
    ? `${cutText(text, BROADCAST_MESSAGE_MAX - tail.length).trimEnd()}${tail}`
    : cutText(text, BROADCAST_MESSAGE_MAX);
}

interface PersonPick {
  sources: Map<string, LivePersonSource>;
  ranks: Map<string, number>;
}

/** Real activity counts most, then a journey that ended, then found words. */
const PICK_RANK = { strong: 4, dropped: 3, words: 2, listed: 1, shared: 0 };

function addPerson(
  pick: PersonPick,
  id: string,
  kind: keyof typeof PICK_RANK,
  source: LivePersonSource
): void {
  if ((pick.ranks.get(id) ?? -1) >= PICK_RANK[kind]) return;
  pick.ranks.set(id, PICK_RANK[kind]);
  pick.sources.set(id, source);
}

/** Adds the people behind one list; false when it held more than it gave. */
async function addPeopleFrom(
  input: LiveAgentInput,
  handle: Handle,
  pick: PersonPick,
  only?: ReadonlySet<string>
): Promise<{ whole: boolean; engaged: boolean }> {
  const wanted = (id: string) => !only || only.has(id);
  if (handle.interest) {
    const audience = await input.audience(handle.interest);
    for (const match of audience.matches) {
      if (!wanted(match.contactId)) continue;
      const dropped = match.journeyStatus === 'dropped';
      addPerson(
        pick,
        match.contactId,
        match.sharedOnly ? 'shared' : dropped ? 'dropped' : 'strong',
        {
          reason: [
            interestReasonLabel(match),
            propertyLabel({
              title: match.propertyTitle,
              code: match.propertyCode,
            }),
          ]
            .filter(Boolean)
            .join(' · '),
          strength: match.sharedOnly || dropped ? 'weak' : 'strong',
        }
      );
    }
    return {
      whole: audience.total <= audience.matches.length,
      engaged: audience.matches.some((match) => !match.sharedOnly),
    };
  }
  for (const row of handle.rows) {
    if (!wanted(row.id)) continue;
    if (handle.text) {
      addPerson(pick, row.id, 'words', {
        reason: row.matched.length
          ? `Matched words in ${row.matched.join(', ')}`
          : row.subtitle,
        strength: 'words',
        text: handle.text,
      });
    } else {
      addPerson(pick, row.id, 'listed', {
        reason: row.subtitle,
        strength: 'strong',
      });
    }
  }
  return { whole: true, engaged: false };
}

async function buildBroadcastResult(
  input: LiveAgentInput,
  raw: Record<string, unknown>,
  handles: Handle[],
  task: string
): Promise<LiveResult | null> {
  const from = (
    Array.isArray(raw.from) ? raw.from : raw.from == null ? [] : [raw.from]
  )
    .slice(0, MAX_GROUPS)
    .flatMap((ref) => {
      const handle = handles.find((entry) => entry.id === ref);
      return handle?.entity === 'contacts' ? [handle] : [];
    });
  const single = new Map<Handle, Set<string>>();
  for (const { row, entity } of resolveRefs(handles, raw.rows, MAX_ITEMS)) {
    const handle = handles.find((entry) => entry.rows.includes(row));
    if (entity !== 'contacts' || !handle || from.includes(handle)) continue;
    single.set(handle, (single.get(handle) ?? new Set()).add(row.id));
  }
  const pick: PersonPick = { sources: new Map(), ranks: new Map() };
  const notes: string[] = [];
  const about = resolveRefs(handles, [raw.about], 1).find(
    ({ entity }) => entity === 'properties'
  );
  const propertyIds = new Set<string>(about ? [about.row.id] : []);
  let listing = '';
  let beyond = false;
  let engaged = false;
  for (const handle of [...from, ...single.keys()]) {
    const found = await addPeopleFrom(input, handle, pick, single.get(handle));
    engaged ||= found.engaged;
    beyond ||= !found.whole && !single.has(handle);
    listing ||= handle.listing ?? '';
    for (const id of handle.interest?.propertyIds ?? []) propertyIds.add(id);
    if (
      !handle.interest &&
      !single.has(handle) &&
      handle.total > handle.rows.length
    ) {
      notes.push(
        `Only the first ${handle.rows.length} of ${handle.total} from “${handle.heading ?? 'the list'}” are included. To reach all of them, tag them and choose the tag in New Broadcast.`
      );
    }
  }
  if (!pick.sources.size) return null;
  const contactIds = [...pick.sources.keys()];
  const probe = [...from, ...single.keys()]
    .map((handle) => handle.probe ?? handle.text ?? '')
    .find(Boolean);
  const [people, delivery, earlier] = await Promise.all([
    input.people({
      contactIds,
      propertyIds: [...propertyIds],
      phrases: [
        ...new Set(
          [...pick.sources.values()].flatMap(({ text }) => (text ? [text] : []))
        ),
      ],
    }),
    input.delivery(contactIds),
    probe ? input.sent(probe) : null,
  ]);
  for (const [id, { limit }] of delivery) {
    const source = pick.sources.get(id);
    if (!source || !limit) continue;
    pick.sources.set(id, {
      ...source,
      reason: [limit.reason, source.reason].filter(Boolean).join(' · '),
      warning: limit.warning,
    });
  }
  const sorted = sortLivePeople({
    people,
    sources: pick.sources,
    audience:
      readLiveAudience(input.message) ??
      readLiveAudience(`to ${short(raw.who, 40)}`),
    message: input.message,
    engaged,
  });
  if (sorted.ticked.length > LIVE_BROADCAST_LIMIT) beyond = true;
  sorted.ticked = sorted.ticked.slice(0, LIVE_BROADCAST_LIMIT);
  sorted.unticked = sorted.unticked.slice(
    0,
    LIVE_BROADCAST_LIMIT - sorted.ticked.length
  );
  sorted.limited = sorted.limited.slice(
    0,
    LIVE_BROADCAST_LIMIT - sorted.ticked.length - sorted.unticked.length
  );
  if (
    !sorted.ticked.length &&
    !sorted.unticked.length &&
    !sorted.limited.length
  ) {
    return sorted.left.length
      ? {
          title: LIVE_NOBODY_TITLE,
          summary: sorted.leftOut,
          groups: livePeopleGroups(sorted),
          notes: [],
        }
      : null;
  }
  if (beyond) {
    notes.push(
      `Only the ${LIVE_BROADCAST_LIMIT} most recent are included. To reach everyone, tag them and choose the tag in New Broadcast.`
    );
  }
  const ids = new Set(
    [...sorted.ticked, ...sorted.unticked, ...sorted.limited].flatMap(
      ({ ref }) => (ref ? [ref.id] : [])
    )
  );
  const offer = about
    ? await input.offer(
        about.row.id,
        people.some(({ id, role }) => role === 'Agent' && ids.has(id))
      )
    : null;
  if (about && !offer) notes.unshift(LIVE_BROADCAST_NO_LINK);
  const message = withListingOffer(
    singleLineMessage(typeof raw.text === 'string' ? raw.text : '') ||
      defaultBroadcastText(listing),
    offer
  );
  const missed = sorted.ticked.filter(
    ({ ref }) => ref && delivery.get(ref.id)?.missedLast
  ).length;
  const before = (earlier?.people ?? []).filter(({ contactId }) =>
    ids.has(contactId)
  );
  const arrived = before.filter(
    ({ outcome }) => outcome !== 'failed' && outcome !== 'waiting'
  ).length;
  const warnings = [
    asksOwnWhatsApp(input.message) ? LIVE_BROADCAST_BUSINESS_NOTE : '',
    sorted.limited.length
      ? `${countPeople(sorted.limited.length)} under WhatsApp’s marketing limit ${sorted.limited.length === 1 ? 'is' : 'are'} not ticked, because this would fail for them.`
      : '',
    missed
      ? `${countPeople(missed)} ticked did not get the last broadcast, so this one may not reach them either.`
      : '',
    before.length
      ? alreadySentLine({
          about: probe ?? '',
          people: before.length,
          arrived,
        })
      : '',
  ].filter(Boolean);
  return {
    title: liveBroadcastTitle(sorted.ticked.length),
    summary: [...warnings, sorted.leftOut, `Draft: “${message}”`]
      .filter(Boolean)
      .join(' '),
    groups: livePeopleGroups(sorted),
    notes: [LIVE_BROADCAST_NOTE, ...notes].slice(0, MAX_NOTES + 1),
    broadcast: {
      name: short(task, 60) || 'Helper broadcast',
      message,
      contactIds: sorted.ticked.flatMap((item) =>
        item.ref ? [item.ref.id] : []
      ),
    },
  };
}

async function buildFollowUpResult(
  input: LiveAgentInput,
  raw: Record<string, unknown>,
  handles: Handle[]
): Promise<LiveResult | null> {
  const target = resolveRefs(handles, [raw.broadcast], 1).find(
    ({ entity }) => entity === 'broadcasts'
  );
  const missed = target ? await input.unreached(target.row.id) : null;
  if (!target || !missed) return null;
  const about: LivePicked = { entity: 'broadcasts', id: missed.id };
  if (!missed.people.length) {
    return {
      title: LIVE_NOBODY_TITLE,
      text: nobodyUnreachedText(missed),
      groups: [{ items: [resultItem(target.row, 'broadcasts')] }],
      notes: [],
      about,
    };
  }
  const message =
    short(raw.text, BROADCAST_MESSAGE_MAX) || (missed.message ?? '');
  if (!message) {
    return {
      title: 'What should the message say?',
      text: `“${missed.name}” said something different to each person, so I cannot repeat it. Tell me what to write and I will prepare the chats.`,
      groups: [{ items: [resultItem(target.row, 'broadcasts')] }],
      notes: [],
      about,
    };
  }
  const listing = resolveRefs(handles, [raw.listing], 1).find(
    ({ entity }) => entity === 'properties'
  )?.row;
  const people = await input.people({
    contactIds: missed.people.map(({ contactId }) => contactId),
    propertyIds: listing ? [listing.id] : [],
    phrases: [],
  });
  const asked = readLiveAudience(input.message);
  const toAgents = people.every((person) => person.role === 'Agent');
  return buildUnreachedResult({
    missed,
    people,
    message,
    listing: listing && { id: listing.id, title: listing.title },
    audience: asked?.only
      ? asked
      : toAgents
        ? null
        : { not: [...new Set(['Agent', ...(asked?.not ?? [])])] },
    asked: input.message,
    noLinkNote: LIVE_FOLLOW_UP_NO_LINK,
    retryHref: target.row.navigateTo,
  });
}

function buildChoiceResult(
  input: LiveAgentInput,
  raw: Record<string, unknown>,
  handles: Handle[]
): LiveResult | null {
  const handle = handles.find((entry) => entry.id === raw.from);
  if (!handle || !isLiveSubject(handle.entity)) return null;
  const picked = Array.isArray(raw.pick)
    ? raw.pick.flatMap((index) =>
        Number.isInteger(index) && handle.rows[Number(index) - 1]
          ? [handle.rows[Number(index) - 1]]
          : []
      )
    : [];
  const rows = [...new Set(picked.length ? picked : handle.rows)].slice(
    0,
    MAX_CHOICES
  );
  if (!rows.length) return null;
  return {
    title: short(raw.ask, 120) || 'Which one did you mean?',
    groups: [{ items: rows.map((row) => resultItem(row, handle.entity)) }],
    notes: [LIVE_CHOICE_NOTE],
    pick: { task: short(raw.carry, MAX_CARRY_CHARS) || input.message },
  };
}

export const LIVE_SHARE_NOTE =
  'Nothing is sent until you press Send on the Share screen.';

function buildShareResult(
  input: LiveAgentInput,
  raw: Record<string, unknown>,
  handles: Handle[]
): LiveResult | null {
  const listing = resolveRefs(handles, [raw.listing], 1).find(
    ({ entity }) => entity === 'properties'
  );
  if (!listing) return null;
  const people = resolveRefs(handles, raw.to, MAX_SHARE_PEOPLE).filter(
    ({ entity }) => entity === 'contacts'
  );
  const audience = raw.audience === true && !people.length;
  const params = new URLSearchParams({ sharePropertyId: listing.row.id });
  if (people.length) {
    params.set('shareContactIds', people.map(({ row }) => row.id).join(','));
  }
  if (audience) params.set('shareAudience', '1');
  params.set(
    'copilotAction',
    `live-${(input.now ?? new Date()).getTime().toString(36)}`
  );
  const names =
    people.length > 2
      ? `${people.length} people`
      : people.map(({ row }) => row.title).join(' and ');
  const who = names || (audience ? 'the people who enquired' : '');
  return {
    title: who
      ? `Share ${listing.row.title} with ${who}`
      : `Share ${listing.row.title}`,
    summary: people.length
      ? `I opened Share for ${listing.row.title} with ${names} picked. Check it and press Send there.`
      : audience
        ? `I opened Share for ${listing.row.title} on its audience. Pick who gets it and press Send there.`
        : `I opened Share for ${listing.row.title}. Pick who gets it and press Send there.`,
    groups: [
      { heading: 'Listing', items: [resultItem(listing.row, 'properties')] },
      ...(people.length
        ? [
            {
              heading: 'Who gets it',
              items: people.map(({ row }) => resultItem(row, 'contacts')),
            },
          ]
        : []),
    ],
    notes: [LIVE_SHARE_NOTE],
    share: { navigateTo: `/inventory?${params.toString()}` },
  };
}

const randomId = () => crypto.randomUUID();

function buildNoteReply(
  input: LiveAgentInput,
  raw: Record<string, unknown>,
  handles: Handle[]
): LiveResult {
  if (input.readOnly) return liveInvoiceAsk(LIVE_NOTE_READ_ONLY);
  const text = short(raw.text, LIVE_NOTE_MAX_CHARS + 1);
  if (!text) return liveInvoiceAsk(LIVE_NOTE_EMPTY);
  if (text.length > LIVE_NOTE_MAX_CHARS) return liveInvoiceAsk(LIVE_NOTE_LONG);
  const contact = resolveRefs(handles, [raw.about], 1).find(
    (found) => found.entity === 'contacts'
  )?.row;
  if (!contact) return liveInvoiceAsk(LIVE_NOTE_WHO);
  return liveNoteCard(contact, text, (input.newId ?? randomId)());
}

async function buildInvoiceReply(
  input: LiveAgentInput,
  raw: Record<string, unknown>,
  handles: Handle[]
): Promise<LiveResult> {
  const pick = (ref: unknown, entity: string) =>
    resolveRefs(handles, [ref], 1).find((found) => found.entity === entity)?.row
      .id;
  const contactId = pick(raw.contact, 'contacts');
  if (!contactId) return liveInvoiceAsk(LIVE_INVOICE_WHO);
  const propertyId = pick(raw.listing, 'properties');
  const dealId = pick(raw.deal, 'deals');
  const property = short(raw.property, 160);
  const value = readRupees(raw.value);
  const amount = readRupees(raw.amount);
  const percent = readPercent(raw.percent);
  const discount = readRupees(raw.discount);
  const gst = readGst(raw.gst);
  const plan = await input.invoice({
    contactId,
    ...(propertyId ? { propertyId } : {}),
    ...(dealId ? { dealId } : {}),
    ...(property ? { property } : {}),
    ...(value ? { value } : {}),
    ...(amount ? { amount } : percent ? { percent } : {}),
    ...(discount ? { discount } : {}),
    ...(gst != null ? { gst } : {}),
    ...(raw.side === 'buyer' || raw.side === 'seller'
      ? { side: raw.side }
      : {}),
  });
  return 'error' in plan
    ? liveInvoiceAsk(plan.error)
    : buildInvoiceResult(plan);
}

const SELECT_SIGN: Array<{ sign: RegExp; entity: string; ask: string }> = [
  {
    sign: /\b(?:with|type)\s+#(?=[\s,.]|$)/i,
    entity: 'properties',
    ask: 'Which listing did you mean?',
  },
  {
    sign: /\b(?:with|type)\s+@(?=[\s,.]|$)/i,
    entity: 'contacts',
    ask: 'Which contact did you mean?',
  },
  {
    sign: /\b(?:with|type)\s+&(?=[\s,.]|$)/i,
    entity: 'events',
    ask: 'Which calendar event did you mean?',
  },
];

export const LIVE_CHOICE_NOTE =
  'Tap one and I will carry on with it, or say its name again.';

export const LIVE_CHOICE_RECENT =
  'I could not find that one. Is it one of the latest here?';

/** The Helper asked for a # / @ / & selection, which Live cannot take. */
async function chooseInstead(
  input: LiveAgentInput,
  reply: string
): Promise<LiveResult | null> {
  const asked = SELECT_SIGN.find(({ sign }) => sign.test(reply));
  if (!asked) return null;
  const named = await input.records({
    entity: asked.entity,
    text: input.message,
    limit: MAX_CHOICES,
  });
  const recent =
    'error' in named || !named.records.length
      ? await input.records({ entity: asked.entity, limit: MAX_CHOICES })
      : named;
  if ('error' in recent || !recent.records.length) return null;
  return {
    title:
      recent === named && !named.missingUnit ? asked.ask : LIVE_CHOICE_RECENT,
    groups: [
      {
        items: recent.records.map((row) => resultItem(row, asked.entity)),
      },
    ],
    notes: [LIVE_CHOICE_NOTE],
    pick: { task: input.message },
  };
}

export const LIVE_ANSWER_TITLE = 'Here is the answer';

/** An answer of words and links only, which the Live card can show itself. */
function isPlainAnswer(answer: AnswerResult): boolean {
  return (
    !!answer.reply &&
    !answer.tourId &&
    !answer.action &&
    !answer.actions?.length &&
    !answer.choices?.length &&
    !answer.commandMeter &&
    !answer.unsupported &&
    (answer.coverage == null || answer.coverage === 'full')
  );
}

function answerResult(input: LiveAgentInput, answer: AnswerResult): LiveResult {
  const items: LiveResultItem[] = [
    ...(answer.links ?? []).flatMap((link) =>
      link.navigateTo
        ? [
            {
              label: link.label,
              ...(link.subtitle ? { subtitle: link.subtitle } : {}),
              navigateTo: link.navigateTo,
            },
          ]
        : []
    ),
    ...(answer.navigateTo
      ? [
          {
            label: `Open ${pageTitle(answer.navigateTo.split('?')[0])}`,
            navigateTo: answer.navigateTo,
          },
        ]
      : []),
  ].slice(0, MAX_CHOICES);
  return {
    title: LIVE_ANSWER_TITLE,
    text: answer.reply,
    groups: items.length ? [{ items }] : [],
    notes: [],
  };
}

export function buildLiveResult(
  final: Record<string, unknown>,
  handles: Handle[]
): { result: LiveResult; open: { navigateTo: string; label: string } | null } {
  const groups: LiveResultGroup[] = [];
  const partial = new Set<string>();
  const shown = new Map<string, LiveResultItem>();
  const rawGroups = Array.isArray(final.groups) ? final.groups : [];
  for (const raw of rawGroups.slice(0, MAX_GROUPS)) {
    if (!raw || typeof raw !== 'object') continue;
    const group = raw as Record<string, unknown>;
    const handle = handles.find((entry) => entry.id === group.from);
    if (!handle) continue;
    const picked = Array.isArray(group.pick)
      ? [
          ...new Set(
            group.pick.filter(
              (index): index is number =>
                Number.isInteger(index) &&
                index >= 1 &&
                index <= handle.rows.length
            )
          ),
        ].map((index) => handle.rows[index - 1])
      : null;
    const heading = short(group.heading, 80);
    const listed = (picked ?? handle.rows).slice(0, MAX_ITEMS);
    const rows = listed.filter((row) => {
      const key = `${handle.entity}:${row.id}`;
      const first = shown.get(key);
      if (!first) return true;
      if (heading && !first.subtitle?.includes(heading)) {
        first.subtitle = [first.subtitle, `Also: ${heading}`]
          .filter(Boolean)
          .join(' · ');
      }
      return false;
    });
    if (!rows.length) continue;
    const items = rows.map((row) => {
      const item = resultItem(row, handle.entity);
      if (handle.entity) shown.set(`${handle.entity}:${row.id}`, item);
      return item;
    });
    const total =
      (picked ? picked.length : handle.total) - (listed.length - rows.length);
    if (handle.partial) partial.add(handle.partial);
    groups.push({
      ...(heading ? { heading } : {}),
      items,
      source: handle.label,
      ...(total > items.length
        ? { total, ...(handle.seeAll ? { seeAll: handle.seeAll } : {}) }
        : {}),
    });
  }
  const notes = [
    ...(Array.isArray(final.notes) ? final.notes : [])
      .map((note) => short(note, 200))
      .filter(Boolean)
      .slice(0, MAX_NOTES),
    ...partial,
  ];
  const openRaw =
    final.open && typeof final.open === 'object'
      ? (final.open as Record<string, unknown>)
      : null;
  let open: { navigateTo: string; label: string } | null = null;
  if (openRaw) {
    const row = resolveRow(handles, openRaw.row);
    const path = row ? null : buildLivePagePath(openRaw.page, openRaw.params);
    if (row) open = { navigateTo: row.navigateTo, label: row.title };
    else if (path && typeof openRaw.page === 'string') {
      open = { navigateTo: path, label: pageTitle(openRaw.page.trim()) };
    }
  }
  const summary = short(final.summary, 320);
  return {
    result: {
      title: short(final.title, 120) || 'Here is what I found',
      ...(summary ? { summary } : {}),
      groups,
      notes,
    },
    open,
  };
}

const COMMAND_ALLOWANCE_LOW = 5;

/** What the member said for the draft still waiting on the last card. Words
 *  that got no card since do not hide it. */
export function pendingCommandSaid(
  history: LiveAgentInput['history']
): string | null {
  const last = history.filter(({ role }) => role === 'assistant').at(-1);
  if (!last || history.indexOf(last) < 1) return null;
  return liveCommandSaid(last.text);
}

async function delegate(
  input: LiveAgentInput,
  about: Array<{ row: LiveRecord; entity?: string }> = [],
  revised?: string
): Promise<void> {
  const names = about.map(({ row }) => row.title).join(', ');
  const message = revised ?? input.message;
  const subject =
    names || revised
      ? {
          message: names
            ? `${message.replace(/[.\s]+$/, '')} (${names})`
            : message,
          entities: about.flatMap(({ row, entity }) => {
            const kind = entity ? REFERENCE_KIND[entity] : undefined;
            return kind ? [{ kind, id: row.id, label: row.title }] : [];
          }),
          ...(revised && input.draft ? { replaces: input.draft } : {}),
        }
      : undefined;
  const asked =
    subject?.message ??
    completeScheduleTime(input.message, input.history) ??
    message;
  const answer = await input.helper(subject);
  const proposal =
    input.commandCard && !answer.choices?.length
      ? liveCommandProposal(answer)
      : null;
  if (proposal) {
    const meter = answer.commandMeter;
    input.emit({
      type: 'result',
      result: liveCommandCard(proposal, answer.reply, {
        ...(meter && meter.remaining <= COMMAND_ALLOWANCE_LOW
          ? { note: meterNote(meter) }
          : {}),
        ...(isUpdateCommandType(proposal.type)
          ? {}
          : { said: liveCommandAsked(asked) }),
      }),
    });
  } else if (isPlainAnswer(answer)) {
    const needed = input.commandCard
      ? readMissingFieldsLead(answer.reply)
      : null;
    const choice =
      input.picked || needed ? null : await chooseInstead(input, answer.reply);
    input.emit({
      type: 'result',
      result: needed
        ? {
            title: LIVE_ANSWER_TITLE,
            text: `${needed} ${LIVE_COMMAND_MORE}`,
            groups: [],
            notes: [],
            pending: liveCommandAsked(asked),
          }
        : (choice ?? answerResult(input, answer)),
    });
  } else {
    input.emit({ type: 'answer', answer });
  }
  input.emit({ type: 'done' });
}

async function loadPicked(input: LiveAgentInput): Promise<Handle | null> {
  const picked = input.picked;
  if (!picked || !isLiveSubject(picked.entity)) return null;
  const found = await input.records({
    entity: picked.entity,
    ids: [picked.id],
  });
  if ('error' in found || !found.records.length) return null;
  return {
    id: 's1',
    label: 'chosen by the member for this task',
    heading: 'Chosen for this task',
    rows: found.records.slice(0, 1),
    total: 1,
    entity: picked.entity,
  };
}

async function loadMeant(
  input: LiveAgentInput,
  listed: Handle[],
  selected: LivePicked | null
): Promise<Handle | null> {
  const meant = selected ?? input.open;
  if (!meant || !isLiveSubject(meant.entity)) return null;
  if (listed.some((handle) => handle.rows.some((row) => row.id === meant.id))) {
    return null;
  }
  const found = await input.records({ entity: meant.entity, ids: [meant.id] });
  if ('error' in found || !found.records.length) return null;
  return {
    id: 'o1',
    label: selected
      ? 'selected by the member for this task'
      : "open on the member's screen right now",
    heading: selected ? 'Selected' : 'Open on screen',
    rows: found.records.slice(0, 1),
    total: 1,
    entity: meant.entity,
  };
}

function replyGreeting(input: LiveAgentInput, request: GreetingRequest): void {
  const result: LiveResult = input.readOnly
    ? {
        title: 'Greetings',
        text: GREETING_VIEW_ONLY,
        groups: [],
        notes: [],
      }
    : buildLiveGreeting(request, input.now ?? new Date());
  input.emit({ type: 'task', title: result.title });
  input.emit({ type: 'result', result });
  input.emit({ type: 'done' });
}

export async function runLiveTurn(input: LiveAgentInput): Promise<void> {
  const greeting =
    input.picked || isLiveFollowUp(input.message)
      ? null
      : readGreetingRequest(input.message, input.entities);
  if (greeting) {
    replyGreeting(input, greeting);
    return;
  }
  const chosen = await loadPicked(input);
  const followUp = isLiveFollowUpHere(input);
  const broadcast =
    !followUp &&
    isLiveBroadcast(input.message) &&
    recognizeCommand(input.message, input.entities) == null &&
    !needsScheduleTime(input.message);
  const share =
    !followUp &&
    !broadcast &&
    isLiveShare(input.message) &&
    recognizeCommand(input.message, input.entities) == null &&
    !needsScheduleTime(input.message);
  const earlier = input.history.filter(({ role }) => role === 'user').slice(-2);
  const command = recognizeCommand(input.message, input.entities);
  const invoice =
    !followUp &&
    !broadcast &&
    !share &&
    isLiveInvoice(input.message) &&
    (command == null || command === 'update') &&
    !needsScheduleTime(input.message);
  const carriesInvoice =
    !invoice &&
    !followUp &&
    !broadcast &&
    !share &&
    (earlier.some(({ text }) => isLiveInvoice(text)) ||
      isLiveInvoiceCard(
        input.history.filter(({ role }) => role === 'assistant').at(-1)?.text ??
          ''
      ));
  const correctsInvoice = carriesInvoice && command === 'update';
  const pending =
    chosen || followUp || broadcast || share || invoice
      ? null
      : pendingCommandSaid(input.history);
  const kind = REFERENCE_KIND[chosen?.entity ?? ''];
  if (chosen && kind && !broadcast && !share && !followUp && !invoice) {
    const row = chosen.rows[0];
    const entities = [
      ...input.entities,
      { kind, id: row.id, label: row.title },
    ];
    if (isLiveDelegated(input.message, entities)) {
      await delegate(input, [{ row, entity: chosen.entity }]);
      return;
    }
  }
  const aboutScreen =
    !chosen && !!input.screen?.length && pointsAtScreen(input.message);
  if (
    !chosen &&
    !aboutScreen &&
    !broadcast &&
    !share &&
    !followUp &&
    !invoice &&
    !correctsInvoice &&
    !pending &&
    (isLiveDelegated(input.message, input.entities) ||
      completeScheduleTime(input.message, input.history) != null)
  ) {
    await delegate(input);
    return;
  }
  const now = input.now ?? new Date();
  const system = buildLiveSystemPrompt({
    pathname: input.pathname,
    languageName: input.languageName,
    now,
  });
  const history = input.history
    .slice(-4)
    .map(
      (turn) => `${turn.role === 'user' ? 'Member' : 'Helper'}: ${turn.text}`
    )
    .join('\n');
  const listed: Handle[] = chosen ? [chosen] : await loadScreen(input);
  const listing = share
    ? input.entities.find((entity) => entity.kind === 'property')
    : undefined;
  const selected = listing ? { entity: 'properties', id: listing.id } : null;
  const opened = await loadMeant(input, listed, selected);
  const handles: Handle[] = opened ? [...listed, opened] : listed;
  const screenCount = handles.length;
  let taskSent = false;
  if (followUp && !handles.some(({ entity }) => entity === 'broadcasts')) {
    handles.push(
      await runCall(
        input,
        {
          tool: 'find_records',
          args: {
            entity: 'broadcasts',
            sort: 'newest',
            limit: RECENT_BROADCASTS,
          },
        },
        'r1',
        now,
        handles
      )
    );
  }

  for (let step = 0; step <= LIVE_MAX_STEPS; step += 1) {
    if (input.signal?.aborted) return;
    const last = step === LIVE_MAX_STEPS;
    const prompt = [
      history ? `EARLIER IN THIS CONVERSATION\n${history}\n` : '',
      `TASK: ${input.message}`,
      followUp
        ? 'This is a personal WhatsApp follow-up on a broadcast. Finish with "followUp".'
        : asksOwnWhatsApp(input.message)
          ? 'The member wants to send this from their own WhatsApp. For people, use contacts rows, never conversations.'
          : invoice
            ? 'This looks like a request to prepare a brokerage invoice. Finish with "invoice", or "choose" when two people fit the name. When no person is named, reply {"invoice": {}} and the app asks who it is for. Only when the member is asking a question about invoices, not asking for one, reply {"helper": true}.'
            : carriesInvoice
              ? 'The member was just preparing an invoice. If this corrects, answers or completes that, carry on with it and finish with "invoice". Otherwise do the new task.'
              : '',
      chosen
        ? `\nCHOSEN BY THE MEMBER FOR THIS TASK\n${describeHandle(chosen)}\nThe task is about s1.1. Use it with "row": "s1.1" or "about": ["s1.1"]. Do not look it up by name and do not reply "choose".`
        : listed.length
          ? `\nLIST ON SCREEN\n${listed.map(describeHandle).join('\n')}`
          : '',
      opened
        ? selected
          ? `\nSELECTED BY THE MEMBER\n${describeHandle(opened)}\nThe listing in the task is o1.1. Use o1.1 directly. Do not search for it and do not ask which one.`
          : `\nOPEN ON THE MEMBER'S SCREEN\n${describeHandle(opened)}\n"This", "it", "this listing", "this property", "this contact" or "this broadcast" mean o1.1, and so does its name when the member says it. Use o1.1 directly. Do not search for it and do not ask which one.`
        : '',
      handles.length > screenCount
        ? `\nTOOL RESULTS SO FAR\n${handles.slice(screenCount).map(describeHandle).join('\n')}`
        : '',
      last
        ? '\nYou have used all your steps. Reply with "final" now, using the results above.'
        : handles.length > screenCount
          ? '\nReply with "final" if these results answer the task, otherwise with more "calls".'
          : '',
    ].join('\n');

    let parsed: Record<string, unknown> | null;
    try {
      parsed = parseModelJson(await input.model(prompt, system));
    } catch {
      parsed = null;
    }
    if (input.signal?.aborted) return;
    if (!parsed || parsed.helper === true) {
      const unread = !parsed && (invoice || handles.length > screenCount);
      if (followUp || unread) {
        break;
      }
      if (pending && (parsed?.confirm === true || parsed?.cancel === true)) {
        input.emit({
          type: 'error',
          message:
            parsed.confirm === true ? LIVE_COMMAND_TAP : LIVE_COMMAND_DROP,
        });
        input.emit({ type: 'done' });
        return;
      }
      if (pending && parsed?.revise === true) {
        await delegate(input, [], liveCommandRevised(pending, input.message));
        return;
      }
      const about = resolveRefs(handles, parsed?.about, MAX_ABOUT);
      const subject = chosen ?? (share ? opened : null);
      await delegate(
        input,
        about.length || !subject
          ? about
          : [{ row: subject.rows[0], entity: subject.entity }]
      );
      return;
    }
    const task = short(parsed.task, 60);
    if (task && !taskSent) {
      input.emit({ type: 'task', title: task });
      taskSent = true;
    }

    if (parsed.message && typeof parsed.message === 'object') {
      const result = await buildMessageResult(
        input,
        parsed.message as Record<string, unknown>,
        handles
      );
      if (!result) {
        await delegate(input);
        return;
      }
      input.emit({ type: 'result', result });
      input.emit({ type: 'done' });
      return;
    }

    if (parsed.share && typeof parsed.share === 'object') {
      const result = buildShareResult(
        input,
        parsed.share as Record<string, unknown>,
        handles
      );
      if (!result) break;
      input.emit({ type: 'result', result });
      input.emit({ type: 'done' });
      return;
    }

    if (parsed.greeting && typeof parsed.greeting === 'object') {
      replyGreeting(
        input,
        readModelGreeting(
          parsed.greeting as Record<string, unknown>,
          handles.length === screenCount
        )
      );
      return;
    }

    if (parsed.followUp && typeof parsed.followUp === 'object') {
      const result = await buildFollowUpResult(
        input,
        parsed.followUp as Record<string, unknown>,
        handles
      );
      if (!result) break;
      input.emit({ type: 'result', result });
      input.emit({ type: 'done' });
      return;
    }

    if (parsed.note && typeof parsed.note === 'object') {
      const note = parsed.note as Record<string, unknown>;
      if (!input.noteCard) {
        await delegate(input, resolveRefs(handles, [note.about], 1));
        return;
      }
      input.emit(
        note.save === true
          ? { type: 'error', message: LIVE_NOTE_WAITING }
          : { type: 'result', result: buildNoteReply(input, note, handles) }
      );
      input.emit({ type: 'done' });
      return;
    }

    if (parsed.invoice && typeof parsed.invoice === 'object') {
      input.emit({
        type: 'result',
        result: await buildInvoiceReply(
          input,
          parsed.invoice as Record<string, unknown>,
          handles
        ),
      });
      input.emit({ type: 'done' });
      return;
    }

    if (parsed.broadcast && typeof parsed.broadcast === 'object') {
      const result = await buildBroadcastResult(
        input,
        parsed.broadcast as Record<string, unknown>,
        handles,
        task
      );
      if (!result) break;
      input.emit({ type: 'result', result });
      input.emit({ type: 'done' });
      return;
    }

    if (parsed.choose && typeof parsed.choose === 'object' && !chosen) {
      const result = buildChoiceResult(
        input,
        parsed.choose as Record<string, unknown>,
        handles
      );
      if (!result) break;
      input.emit({ type: 'result', result });
      input.emit({ type: 'done' });
      return;
    }

    if (parsed.final && typeof parsed.final === 'object') {
      const { result, open } = buildLiveResult(
        parsed.final as Record<string, unknown>,
        handles
      );
      if (!handles.length && !result.groups.length && !open) {
        await delegate(input);
        return;
      }
      if (open) {
        input.emit({ type: 'navigate', ...open });
      }
      input.emit({ type: 'result', result });
      input.emit({ type: 'done' });
      return;
    }

    const calls = (Array.isArray(parsed.calls) ? parsed.calls : [])
      .filter(
        (call): call is { tool?: unknown; args?: unknown } =>
          !!call && typeof call === 'object'
      )
      .slice(0, MAX_CALLS_PER_STEP);
    if (!calls.length || last) break;
    for (const call of calls) {
      if (input.signal?.aborted) return;
      handles.push(
        await runCall(
          input,
          call,
          `r${handles.length - screenCount + 1}`,
          now,
          handles
        )
      );
    }
  }

  const sent = followUp
    ? handles.find(
        (handle) => handle.entity === 'broadcasts' && handle.rows.length
      )
    : undefined;
  const next = !sent
    ? null
    : sent.rows.length === 1
      ? await buildFollowUpResult(input, { broadcast: `${sent.id}.1` }, handles)
      : buildChoiceResult(
          input,
          { from: sent.id, ask: 'Which broadcast did you mean?' },
          handles
        );
  if (next) {
    input.emit({ type: 'result', result: next });
    input.emit({ type: 'done' });
    return;
  }
  const found = handles
    .slice(screenCount)
    .filter((handle) => handle.rows.length);
  if (invoice) {
    input.emit({
      type: 'result',
      result: liveInvoiceAsk(
        found.some(({ entity }) => entity === 'contacts')
          ? LIVE_INVOICE_RATE
          : LIVE_INVOICE_WHO
      ),
    });
    input.emit({ type: 'done' });
    return;
  }
  if (!found.length) {
    await delegate(input);
    return;
  }
  const people = broadcast
    ? found.filter((handle) => handle.entity === 'contacts')
    : [];
  const prepared = people.length
    ? await buildBroadcastResult(
        input,
        { from: people.map((handle) => handle.id) },
        handles,
        ''
      )
    : null;
  if (prepared) {
    input.emit({ type: 'result', result: prepared });
    input.emit({ type: 'done' });
    return;
  }
  input.emit({
    type: 'result',
    result: buildLiveResult(
      {
        title: 'Here is what I found',
        groups: found.map((handle) => ({
          from: handle.id,
          heading: handle.heading ?? handle.label,
        })),
      },
      found
    ).result,
  });
  input.emit({ type: 'done' });
}
