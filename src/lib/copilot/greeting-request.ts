import { AI_FEATURE_COSTS } from '../credits/types';
import {
  occasionById,
  occasionFromText,
  type Occasion,
} from '../greetings/occasions';
import { GREETING_NEW } from '../greetings/live-compose';
import { needsScheduleTime, recognizeCommand } from './commands';
import type { EntityReference } from './entities';
import type { LiveResult } from './live/protocol';

/**
 * compose: the member asked for a greeting to be made, and named the occasion.
 * pick: the composer opens on the occasion and waits.
 * saved: they mean one they already have, so the list opens.
 */
export type GreetingStart = 'compose' | 'pick' | 'saved';

export interface GreetingRequest {
  occasion: Occasion | null;
  start: GreetingStart;
}

export const GREETING_SEND_NOTE = 'Nothing is sent until you press Send.';
export const GREETING_VIEW_ONLY =
  'You have view-only access, so you cannot create or send greetings. Ask an account owner or admin to change your role if you need to.';

const MAKES =
  /\b(?:creat(?:e|ing)|mak(?:e|ing)|design(?:ing)?|prepar(?:e|ing)|generat(?:e|ing)|compos(?:e|ing)|draft(?:ing)?|writ(?:e|ing))\b/i;
const WANTS = /\b(?:want|need|would\s+like)\s+(?:an?|some|our|my)\b/i;
const SENDS = /\b(?:send(?:ing)?|share|sharing|broadcast|wish(?:ing)?)\b/i;
const GREETING = /\b(?:greetings?|wish(?:es)?|cards?)\b/i;
const GREETING_CARD =
  /\b(?:greetings?|festive|festival)\s+(?:cards?|images?)\b/i;
const ARTWORK =
  /\b(?:banners?|posters?|creatives?|images?|pictures?|posts?|flyers?|messages?|msgs?|texts?)\b/i;
const MANY =
  /\b(?:all|every(?:one|body)?|people|contacts|buyers|clients|customers|leads|owners|tenants|investors)\b/i;
const ALREADY_MADE =
  /\b(?:the|my|our|this|that|saved)\s+(?:\S+\s+){0,3}?(?:greetings?|cards?|wishes)\b/i;

const ASKS_ABOUT =
  /^\s*(?:how|who|whom|whose|which|what|when|where|why|did|does|has|have|was|were|is|are|show|list|find)\b|\bhow\s+(?:to|many|do|can|should)\b|\b(?:reports?|status|opened|delivered|replied|failed|received|got)\b/i;
const OTHER_WORK =
  /\b(?:business|visiting|id|identity|aadhaar|pan|credit|debit|rate|invitation)\s+cards?\b|\b(?:birth\s?days?|anniversar(?:y|ies)|tasks?|to-?dos?|reminders?|remind|events?|meetings?|automations?|flows?|templates?|captions?|reels?|videos?)\b/i;
const ABOUT_LISTINGS =
  /\b(?:propert(?:y|ies)|listings?|villas?|plots?|flats?|apartments?|houses?|sites?|brochures?|projects?|offers?|discounts?|deals?|sales?|\d\s*bhk)\b/i;

/** "Create a New Year card for my clients": what the Greetings screen does. */
export function readGreetingRequest(
  message: string,
  entities: readonly EntityReference[] = []
): GreetingRequest | null {
  if (
    ASKS_ABOUT.test(message) ||
    OTHER_WORK.test(message) ||
    entities.some(({ kind }) => kind !== 'contact') ||
    recognizeCommand(message, entities) != null ||
    needsScheduleTime(message)
  ) {
    return null;
  }
  const occasion = occasionFromText(message) ?? null;
  const makes = MAKES.test(message) || WANTS.test(message);
  if (!makes && !SENDS.test(message)) return null;
  if (!occasion) {
    return GREETING_CARD.test(message) && !ABOUT_LISTINGS.test(message)
      ? { occasion, start: 'pick' }
      : null;
  }
  const many = MANY.test(message);
  if (!GREETING.test(message)) {
    const artwork =
      ARTWORK.test(message) &&
      !ABOUT_LISTINGS.test(message) &&
      (many || !/\b(?:messages?|msgs?|texts?)\b/i.test(message));
    if (!artwork) return null;
  }
  if (makes) return { occasion, start: 'compose' };
  if (ALREADY_MADE.test(message)) return { occasion, start: 'saved' };
  return many ? { occasion, start: 'pick' } : null;
}

/** The greeting the Live model asked for, checked against the catalog. */
export function readModelGreeting(
  raw: Record<string, unknown>,
  mayCompose: boolean
): GreetingRequest {
  const occasion =
    typeof raw.occasion === 'string'
      ? (occasionById(raw.occasion.trim()) ?? null)
      : null;
  return {
    occasion,
    start: occasion && mayCompose && raw.create === true ? 'compose' : 'pick',
  };
}

export function greetingHref(
  { occasion, start }: GreetingRequest,
  now: Date
): string {
  const params = new URLSearchParams({ tab: 'greetings' });
  if (start !== 'saved') {
    params.set('greeting', occasion?.id ?? GREETING_NEW);
    params.set('copilotAction', `live-${now.getTime().toString(36)}`);
  }
  return `/broadcasts?${params.toString()}`;
}

function greetingName({ occasion }: GreetingRequest): string {
  return occasion ? `${occasion.label} greeting` : 'greeting';
}

const CREDITS = `${AI_FEATURE_COSTS.greetings_generate} credits`;

export function buildLiveGreeting(
  request: GreetingRequest,
  now: Date
): LiveResult {
  const name = greetingName(request);
  const compose = request.start === 'compose';
  return {
    title: request.occasion
      ? `${request.occasion.label} greeting card`
      : 'Greeting card',
    summary: compose
      ? `I opened Greetings and am composing your ${name} now, with a card that carries your agency branding, for ${CREDITS}. Check it and save it, then press Send to choose who gets it.`
      : request.start === 'saved'
        ? `I opened Greetings. Press Send on your ${name} to choose who gets it.`
        : `I opened Greetings${request.occasion ? ` for your ${name}. Press` : '. Pick the occasion, then press'} Compose with AI there to have it written with a card that carries your agency branding, for ${CREDITS}.`,
    groups: [],
    notes: [GREETING_SEND_NOTE],
    share: {
      navigateTo: greetingHref(request, now),
      screen: 'Greetings',
      ...(compose ? { compose: true } : {}),
    },
  };
}

export function buildGreetingAnswer(
  request: GreetingRequest,
  now: Date
): { reply: string; links: { label: string; navigateTo: string }[] } {
  const name = greetingName(request);
  return {
    reply:
      request.start === 'saved'
        ? `Your saved greetings are under Broadcasts → Greetings. Press Send on your ${name} to choose who gets it.`
        : [
            `Yes. Open Greetings below and press Compose with AI: it writes your ${name} and designs a card that carries your agency branding, for ${CREDITS}.`,
            '',
            'Save it, then press Send to choose who gets it. Nothing is sent before that.',
          ].join('\n'),
    links: [
      {
        label:
          request.start === 'saved' ? 'Open Greetings' : `Create the ${name}`,
        navigateTo: greetingHref(request, now),
      },
    ],
  };
}
