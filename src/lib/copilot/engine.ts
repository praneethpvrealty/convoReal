import { embedText, generateJson } from '@/lib/ai/gemini';
import { claimsCompletedAction, NOTHING_DONE_REPLY } from './honest-reply';
import type { Audience } from './chunks';
import {
  cannedTourReply,
  isListingAudienceShare,
  matchTourIntent,
} from './intent';
import { buildCopilotSystemPrompt, isAllowedRoute } from './knowledge';
import {
  buildGreetingAnswer,
  GREETING_VIEW_ONLY,
  readGreetingRequest,
} from './greeting-request';
import {
  parseCoverage,
  webUrlFor,
  type CopilotPlatform,
  type MobileCoverage,
} from './platform';
import {
  bumpHit,
  isCacheableQuestion,
  lookupCachedAnswer,
  storeAnswer,
} from './qa-cache';
import { chunkRefs, selectChunks } from './retrieval';
import { getTour, tourSupportsMobile, tourWebEntryRoute } from './tours';
import { logUnmetRequest, sanitizeCapability } from './unmet';
import {
  entityHref,
  entitySymbolForKind,
  propertyCodeFromMessage,
  requestedEntityNavigation,
  type EntityReference,
} from './entities';
import {
  buildCopilotActionProposal,
  resolveCopilotAction,
  type CopilotActionProposal,
} from './actions';
import {
  namesRecordExplicitly,
  SCHEDULE_TIME_REPLY,
  completeScheduleTime,
  needsScheduleTime,
  recognizeCommand,
  type CopilotCommandKind,
  type CopilotCommandMeter,
} from './commands';
import {
  buildContactSearchAnswer,
  contactSearchFromPreferences,
  hasSearchCriteria,
  isContactSearchQuestion,
  parseContactSearchQuery,
  type ContactSearchExecutor,
} from './contact-search';
import {
  buildPropertyInterestAnswer,
  parsePropertyInterestQuestion,
  parsePropertyInterestRetry,
  type PropertyInterestExecutor,
} from './property-interest';
import {
  mentionsContactRecord,
  mentionsPropertyRecord,
  type RecordChoice,
} from './record-reference';
import { DEFAULT_LANGUAGE, type LanguageCode } from '@/lib/languages';
import { hasGeminiKey } from '@/lib/ai/gemini-keys';
import { extractContactPreferences } from '@/lib/ai/preference-extraction';

/**
 * The helper's answer engine, shared by all three surfaces: the staff
 * dashboard (/api/copilot), the owner Portfolio (/api/den/copilot) and
 * the buyer Portfolio (/api/buyer/copilot).
 *
 * Each route does its own authentication — staff resolve an account,
 * portals resolve a Den/Buyer context — and then hands the audience
 * and an account to attribute demand to. Everything downstream (cost
 * control, retrieval, caching, unmet-request logging) is identical,
 * and lives here rather than in three copies that would drift.
 *
 * Cost control is structural, in this order:
 *  1. the deterministic tour matcher answers the most common staff
 *     "how do I X?" questions with ZERO model calls (staff only —
 *     tours spotlight dashboard elements that no portal has),
 *  2. the shared semantic cache answers anything asked before, and
 *  3. only genuinely novel questions reach Gemini.
 * Rate limits are the caller's job — they differ per surface.
 */

export interface ChatTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface AnswerRequest {
  audience: Audience;
  message: string;
  pathname: string;
  history: ChatTurn[];
  /** Account the unmet-request demand is attributed to. Null for a
   *  portal user with no agency link yet — demand is skipped, not
   *  guessed at. */
  accountId: string | null;
  /** Which client is asking. Mobile answers carry a coverage verdict
   *  so the app can offer a tour, a desktop link, or the support
   *  team. Only meaningful for the agent audience. */
  platform?: CopilotPlatform;
  /** Authenticated user's active app-interface language. */
  language?: LanguageCode;
  entities?: EntityReference[];
  canExecuteActions?: boolean;
  /** Account-scoped contact lookup for "which contacts are looking
   *  for X?" questions. Supplied by the staff route only; the answer
   *  is built from live rows and never enters the shared cache. */
  contactSearch?: ContactSearchExecutor;
  /** Account-scoped lookup of who showed interest in a listing, or
   *  which listings a contact showed interest in. Staff route only;
   *  built from live rows and never cached. */
  propertyInterest?: PropertyInterestExecutor;
  /** Turns a recognised instruction into confirmable cards. Supplied by
   *  the staff route only, and only for a client that can render them. */
  commandExecutor?: CopilotCommandExecutor;
}

export type CopilotCommandExecutor = (
  kind: CopilotCommandKind,
  message: string,
  entities: EntityReference[]
) => Promise<{
  reply: string;
  actions: CopilotActionProposal[];
  meter?: CopilotCommandMeter;
  choices?: RecordChoice[];
  passThrough?: true;
}>;

export interface AnswerResult {
  reply: string;
  tourId?: string;
  navigateTo?: string;
  unsupported?: true;
  cached?: true;
  cacheId?: string;
  /** Mobile only — how much of the answer works where the user is. */
  coverage?: MobileCoverage;
  /** Desktop link for coverage 'web_only' answers. */
  webUrl?: string;
  action?: CopilotActionProposal;
  actions?: CopilotActionProposal[];
  commandMeter?: CopilotCommandMeter;
  links?: CopilotNavigationLink[];
  choices?: RecordChoice[];
}

export interface CopilotNavigationLink {
  label: string;
  subtitle?: string;
  navigateTo?: string;
  appUrl?: string;
}

const NO_AI_REPLY: Record<Audience, string> = {
  agent:
    'I can walk you through things step by step — tap one of the guides below! (AI answers are not set up on this server yet.)',
  owner:
    'I can’t answer questions on this server yet — your agent is the fastest way to get help with your property.',
  buyer:
    'I can’t answer questions on this server yet — the agent handling a property is the fastest way to get help.',
};

/** Gemini JSON mode still occasionally wraps output in ``` fences. */
function parseModelJson(raw: string): {
  reply?: unknown;
  tourId?: unknown;
  navigateTo?: unknown;
  unsupported?: unknown;
  coverage?: unknown;
} | null {
  const cleaned = raw.replace(/```(?:json)?/gi, '').trim();
  try {
    const parsed = JSON.parse(cleaned);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

const CONTACT_SEARCH_CRITERIA_REPLY =
  'Tell me what to look for — an area, a property type, a BHK or a budget. For example: "buyers looking for 3 BHK in HSR Layout under 2 Cr".';
const CONTACT_SEARCH_FAILED_REPLY =
  'I could not search your contacts just now. Open Contacts and use the Area and type filters to find them.';
const PROPERTY_INTEREST_FAILED_REPLY =
  'I could not look that up just now. Open the property and use Share → Listing audience to see who enquired or viewed it.';

async function answerPropertyInterest(
  query: NonNullable<ReturnType<typeof parsePropertyInterestQuestion>>,
  search: PropertyInterestExecutor,
  mobile: boolean
): Promise<AnswerResult | null> {
  const coverage = mobile ? { coverage: 'full' as const } : {};
  try {
    const result = await search(query);
    if (query.loose && !result.properties.length) return null;
    const { reply, links } = buildPropertyInterestAnswer(query, result);
    return { reply, links, ...coverage };
  } catch (err) {
    console.warn(
      '[Copilot] property interest lookup failed:',
      err instanceof Error ? err.message : err
    );
    return {
      reply: PROPERTY_INTEREST_FAILED_REPLY,
      links: [{ label: 'Open Inventory', navigateTo: '/inventory' }],
      ...coverage,
    };
  }
}

async function answerContactSearch(
  message: string,
  search: ContactSearchExecutor,
  mobile: boolean
): Promise<AnswerResult> {
  const coverage = mobile ? { coverage: 'full' as const } : {};
  let query = parseContactSearchQuery(message);
  if (!hasSearchCriteria(query) && (await hasGeminiKey())) {
    try {
      query = contactSearchFromPreferences(
        await extractContactPreferences(message)
      );
    } catch (err) {
      console.warn(
        '[Copilot] contact search extraction failed:',
        err instanceof Error ? err.message : err
      );
    }
  }
  if (!hasSearchCriteria(query)) {
    return { reply: CONTACT_SEARCH_CRITERIA_REPLY, ...coverage };
  }
  try {
    const { reply, links } = buildContactSearchAnswer(
      query,
      await search(query)
    );
    return { reply, links, ...coverage };
  } catch (err) {
    console.warn(
      '[Copilot] contact search failed:',
      err instanceof Error ? err.message : err
    );
    return {
      reply: CONTACT_SEARCH_FAILED_REPLY,
      links: [{ label: 'Open Contacts', navigateTo: '/contacts' }],
      ...coverage,
    };
  }
}

export async function answerQuestion(
  req: AnswerRequest
): Promise<AnswerResult> {
  const { audience, message, pathname, history, accountId } = req;
  const platform: CopilotPlatform =
    audience === 'agent' ? (req.platform ?? 'web') : 'web';
  const language = req.language ?? DEFAULT_LANGUAGE;
  const mobile = platform === 'mobile';

  if (audience === 'agent') {
    if (
      isListingAudienceShare(
        message,
        req.entities?.some((entity) => entity.kind === 'property')
      )
    ) {
      if (req.canExecuteActions === false) {
        return {
          reply:
            'You have view-only access, so you cannot share a property with a listing audience. Ask an account owner or admin to change your role if you need to send property details.',
          ...(mobile ? { coverage: 'full' as const } : {}),
        };
      }
      const properties = (req.entities ?? []).filter(
        (entity) => entity.kind === 'property'
      );
      const property = properties.length === 1 ? properties[0] : null;
      const propertyReference = property
        ? (propertyCodeFromMessage(message) ?? property.label)
        : null;
      const navigateTo = property
        ? `/inventory?sharePropertyId=${encodeURIComponent(property.id)}&shareAudience=1`
        : '/inventory';
      const propertyTarget = propertyReference ?? 'the new property';
      return {
        reply: [
          property
            ? `${propertyTarget} is ready for audience sharing.`
            : "You can share a new property with an existing listing's audience.",
          '',
          'Where to do it:',
          '• Web: Inventory → Share → Select Contacts & Share → Listing audience',
          `• Mobile app: Properties → ${propertyTarget} → Matching Contacts → Listing audience`,
          '',
          'Choose the existing listing. ConvoReal selects reachable contacts who enquired about it or viewed its showcase. Review the recipients and message before confirming. Nothing is sent automatically.',
        ].join('\n'),
        links: mobile
          ? [{ label: 'Open in mobile app', navigateTo }]
          : [
              { label: 'Open on web', navigateTo },
              {
                label: 'Open in mobile app',
                appUrl: property
                  ? `convoreal:///property/${encodeURIComponent(property.id)}?audience=1`
                  : 'convoreal:///properties',
              },
            ],
        ...(mobile ? { coverage: 'full' as const } : {}),
      };
    }
    const greeting = readGreetingRequest(message, req.entities);
    if (greeting) {
      return {
        ...(req.canExecuteActions === false
          ? { reply: GREETING_VIEW_ONLY }
          : buildGreetingAnswer(greeting, new Date())),
        ...(mobile ? { coverage: 'full' as const } : {}),
      };
    }
    const requestedAction = resolveCopilotAction(message, req.entities ?? []);
    if (requestedAction?.kind === 'guidance') {
      return {
        reply: requestedAction.reply,
        ...(mobile ? { coverage: 'full' as const } : {}),
      };
    }
    if (requestedAction?.kind === 'proposal') {
      if (!req.canExecuteActions) {
        return {
          reply:
            'You have view-only access. An agent, coordinator, leader, or manager can confirm this action.',
          ...(mobile ? { coverage: 'full' as const } : {}),
        };
      }
      const action = buildCopilotActionProposal(
        requestedAction,
        globalThis.crypto.randomUUID()
      );
      return {
        reply:
          action.type === 'complete_event'
            ? 'I found the calendar event. Review the change before I apply it.'
            : 'I found the property. Review the handoff before I open sharing.',
        action,
        ...(mobile ? { coverage: 'full' as const } : {}),
      };
    }
    const timedInstruction = req.commandExecutor
      ? completeScheduleTime(message, history)
      : null;
    const commandMessage = timedInstruction ?? message;
    const commandKind = !req.commandExecutor
      ? null
      : timedInstruction
        ? 'schedule'
        : recognizeCommand(message, req.entities ?? []);
    if (!commandKind && req.commandExecutor && needsScheduleTime(message)) {
      return {
        reply: req.canExecuteActions
          ? SCHEDULE_TIME_REPLY
          : 'You have view-only access. An agent, coordinator, leader, or manager can add this.',
        ...(mobile ? { coverage: 'full' as const } : {}),
      };
    }
    const refuseViewOnly =
      commandKind === 'schedule' ||
      commandKind === 'create' ||
      namesRecordExplicitly(message, req.entities ?? []) ||
      mentionsPropertyRecord(message) ||
      mentionsContactRecord(message);
    if (
      commandKind &&
      req.commandExecutor &&
      (req.canExecuteActions || refuseViewOnly)
    ) {
      if (!req.canExecuteActions) {
        return {
          reply:
            commandKind === 'update'
              ? 'You have view-only access. An agent, coordinator, leader, or manager can change this.'
              : 'You have view-only access. An agent, coordinator, leader, or manager can add this.',
          ...(mobile ? { coverage: 'full' as const } : {}),
        };
      }
      const outcome = await req.commandExecutor(
        commandKind,
        commandMessage,
        req.entities ?? []
      );
      if (!outcome.passThrough) {
        return {
          reply: outcome.reply,
          ...(outcome.actions.length ? { actions: outcome.actions } : {}),
          ...(outcome.meter ? { commandMeter: outcome.meter } : {}),
          ...(outcome.choices?.length ? { choices: outcome.choices } : {}),
          ...(mobile ? { coverage: 'full' as const } : {}),
        };
      }
    }
    const interest = req.propertyInterest
      ? (parsePropertyInterestQuestion(message, req.entities ?? []) ??
        parsePropertyInterestRetry(
          message,
          history
            .filter((turn) => turn.role === 'user')
            .map((turn) => turn.text)
        ))
      : null;
    if (interest && req.propertyInterest) {
      const answered = await answerPropertyInterest(
        interest,
        req.propertyInterest,
        mobile
      );
      if (answered) return answered;
    }
    if (req.contactSearch && isContactSearchQuestion(message)) {
      return answerContactSearch(message, req.contactSearch, mobile);
    }
  }

  const navigationEntity = requestedEntityNavigation(
    message,
    req.entities ?? []
  );
  if (navigationEntity) {
    return {
      reply: `Opening ${entitySymbolForKind(navigationEntity.kind)}${navigationEntity.label}.`,
      navigateTo: entityHref(navigationEntity.kind, navigationEntity.id),
      ...(mobile ? { coverage: 'full' as const } : {}),
    };
  }

  const logUnmet = (capability: string | undefined | null) => {
    const clean = sanitizeCapability(capability);
    if (!clean || !accountId) return false;
    logUnmetRequest({
      accountId,
      capability: clean,
      question: message,
      pathname,
      audience,
    });
    return true;
  };

  // Deterministic short-circuit — zero Gemini calls for tour asks.
  // Staff only: a tour drives the dashboard UI, which portals lack.
  // On mobile a matched tour either runs natively (the app offers to
  // start it) or is a desktop-only task — answered as web_only with a
  // link, still without a model call.
  if (audience === 'agent') {
    const tourId = matchTourIntent(message);
    if (tourId) {
      const tour = getTour(tourId)!;
      if (!mobile) {
        return { reply: cannedTourReply(tour.title), tourId };
      }
      if (tourSupportsMobile(tourId)) {
        return {
          reply: cannedTourReply(tour.title),
          tourId,
          coverage: 'full',
        };
      }
      return {
        reply: `${tour.title} is done on the desktop web dashboard — open ConvoReal on your computer and I can walk you through it there.`,
        coverage: 'web_only',
        webUrl: webUrlFor(tourWebEntryRoute(tour)),
      };
    }
  }

  // Helper still works on deployments without a Gemini key.
  if (!(await hasGeminiKey())) {
    return { reply: NO_AI_REPLY[audience] };
  }

  // One embed per request, reused three ways: cache lookup, chunk
  // retrieval, and (on a miss) storeAnswer. Best-effort — without it
  // the cache is skipped and retrieval scores lexically.
  let embedding: number[] | null = null;
  try {
    embedding = await embedText(message);
  } catch (err) {
    console.warn(
      '[Copilot] embed failed:',
      err instanceof Error ? err.message : err
    );
  }

  // Self-learning cache: a similar generic question answered before
  // (for ANY user of this audience) is served from the learned store —
  // deterministic validation only, no Gemini call. Best-effort: every
  // cache failure falls through to the normal path below.
  const cacheable = isCacheableQuestion(message, history.length);
  if (cacheable && embedding) {
    const entry = await lookupCachedAnswer(
      embedding,
      audience,
      platform,
      language
    );
    if (entry && !claimsCompletedAction(entry.reply)) {
      bumpHit(entry.id);
      // A cached "we don't do that" still counts as demand —
      // otherwise only the first user to ask is ever visible.
      const logged = logUnmet(entry.unsupportedCapability);
      const coverage = mobile
        ? (entry.coverage ?? (logged ? ('none' as const) : ('full' as const)))
        : undefined;
      return {
        reply: entry.reply,
        ...(entry.tourId ? { tourId: entry.tourId } : {}),
        ...(entry.navigateTo ? { navigateTo: entry.navigateTo } : {}),
        ...(logged ? { unsupported: true as const } : {}),
        ...(coverage ? { coverage } : {}),
        ...(coverage === 'web_only'
          ? { webUrl: webUrlFor(entry.navigateTo) }
          : {}),
        cached: true as const,
        cacheId: entry.id,
      };
    }
  }

  const transcript = history
    .map((t) => `${t.role === 'user' ? 'User' : 'Helper'}: ${t.text}`)
    .join('\n');
  const prompt = transcript
    ? `${transcript}\nUser: ${message}`
    : `User: ${message}`;

  // Retrieval: current page's chunk + top-K for the question, the only
  // knowledge the model gets. Recorded on the cache row so a chunk
  // edit retires exactly the answers built on it.
  const chunks = selectChunks({ pathname, message, embedding, audience });

  const raw = await generateJson(
    prompt,
    buildCopilotSystemPrompt(pathname, chunks, audience, platform, language),
    { tier: 'lite', feature: 'copilot' }
  );
  const parsed = parseModelJson(raw);

  const written =
    parsed && typeof parsed.reply === 'string' && parsed.reply.trim()
      ? parsed.reply.slice(0, 1000)
      : raw.slice(0, 1000);
  const invented = claimsCompletedAction(written);
  const reply = invented ? NOTHING_DONE_REPLY : written;

  // Sanitize model-suggested actions against real registries — the
  // client must never receive a tour id or route we don't own, and
  // the app must never receive a tour it cannot run.
  const safeTourId =
    audience === 'agent' &&
    parsed &&
    typeof parsed.tourId === 'string' &&
    getTour(parsed.tourId) &&
    (!mobile || tourSupportsMobile(parsed.tourId))
      ? parsed.tourId
      : undefined;
  const safeNavigate =
    parsed &&
    typeof parsed.navigateTo === 'string' &&
    isAllowedRoute(parsed.navigateTo, audience)
      ? parsed.navigateTo
      : undefined;

  // Unmet demand: the user asked for something the product can't do.
  const capability = parsed ? sanitizeCapability(parsed.unsupported) : null;
  const logged = logUnmet(capability?.capability);

  // Mobile coverage verdict. When the model forgot the field, derive
  // a default: an unsupported ask is 'none' (the app offers the
  // support team), anything else 'full'.
  const coverage: MobileCoverage | undefined = mobile
    ? (parseCoverage(parsed?.coverage) ?? (capability ? 'none' : 'full'))
    : undefined;

  // Learn this answer: only clean, parseable replies to cacheable
  // questions enter the shared store (reuses the lookup embedding —
  // no second embed call).
  let cacheId: string | null = null;
  if (
    cacheable &&
    !invented &&
    embedding &&
    parsed &&
    typeof parsed.reply === 'string' &&
    parsed.reply.trim()
  ) {
    cacheId = await storeAnswer({
      question: message,
      embedding,
      reply,
      tourId: safeTourId,
      navigateTo: safeNavigate,
      unsupportedCapability: capability?.capability,
      sourceChunks: chunkRefs(chunks),
      audience,
      platform,
      language,
      coverage,
    });
  }

  return {
    reply,
    ...(safeTourId ? { tourId: safeTourId } : {}),
    ...(safeNavigate ? { navigateTo: safeNavigate } : {}),
    ...(logged ? { unsupported: true as const } : {}),
    ...(coverage ? { coverage } : {}),
    ...(coverage === 'web_only' ? { webUrl: webUrlFor(safeNavigate) } : {}),
    ...(cacheId ? { cacheId } : {}),
  };
}
