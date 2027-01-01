import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { hasMinOrgRole } from '@/lib/auth/roles';
import { generateJson } from '@/lib/ai/gemini';
import { hasGeminiKey } from '@/lib/ai/gemini-keys';
import { languageLabel } from '@/lib/languages';
import { answerQuestion } from '@/lib/copilot/engine';
import { logCopilotEvent } from '@/lib/copilot/events';
import { readChatRequest } from '@/lib/copilot/request';
import { resolveMessageEntityReferences } from '@/lib/copilot/entity-search';
import { findCopilotContacts } from '@/lib/copilot/contact-search-query';
import {
  findCopilotInterestAudience,
  findCopilotPropertyInterest,
} from '@/lib/copilot/property-interest-query';
import {
  COPILOT_COMMANDS_ENABLED,
  COPILOT_LIVE_ENABLED,
} from '@/lib/copilot/config';
import {
  runCopilotCommand,
  runCopilotCommandReplacing,
} from '@/lib/copilot/command-store';
import {
  isLiveDelegated,
  runLiveTurn,
  type LiveHelperSubject,
} from '@/lib/copilot/live/agent';
import {
  findLiveDelivery,
  findLiveSent,
} from '@/lib/copilot/live/broadcast-history';
import { findLiveListingOffer } from '@/lib/copilot/live/listing-offer';
import {
  findLivePeople,
  findLiveUnreached,
} from '@/lib/copilot/live/people-query';
import { findLiveChats, findLiveRecords } from '@/lib/copilot/live/records';
import {
  mergeEntities,
  readLivePicked,
  readLiveScreen,
} from '@/lib/copilot/live/screen';
import { LIVE_COMMAND_CARD } from '@/lib/copilot/live/command-card';
import { LIVE_NOTE_CARD } from '@/lib/copilot/live/note';
import { LIVE_INVOICE_READ_ONLY } from '@/lib/copilot/live/invoice';
import { planLiveInvoice } from '@/lib/copilot/live/invoice-draft';
import { saveLiveResult } from '@/lib/copilot/live/saved-results';
import { encodeLiveEvent, type LiveEvent } from '@/lib/copilot/live/protocol';

export const maxDuration = 60;

const DRAFT_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(req: NextRequest) {
  try {
    const ctx = await getCurrentAccount();
    if (!COPILOT_LIVE_ENABLED) {
      return NextResponse.json(
        { error: 'Helper Live is switched off.' },
        { status: 404 }
      );
    }

    const userLimit = await checkRateLimit(
      `copilot-live:u:${ctx.userId}`,
      RATE_LIMITS.copilotLive
    );
    if (!userLimit.success) return rateLimitResponse(userLimit);
    const accountLimit = await checkRateLimit(
      `copilot-live:a:${ctx.accountId}`,
      RATE_LIMITS.copilotLiveDaily
    );
    if (!accountLimit.success) return rateLimitResponse(accountLimit);

    const body = await req.json().catch(() => ({}));
    const parsed = readChatRequest(body);
    if ('error' in parsed) {
      return NextResponse.json({ error: parsed.error }, { status: 400 });
    }

    const entities = await resolveMessageEntityReferences(
      ctx,
      parsed.message,
      parsed.entities
    );
    const screen = readLiveScreen(
      (body as { screen?: unknown } | null)?.screen
    );
    const picked = readLivePicked(
      (body as { picked?: unknown } | null)?.picked
    );
    const onScreen = readLivePicked((body as { open?: unknown } | null)?.open);
    const cards = (body as { cards?: unknown } | null)?.cards;
    const showsCommandCard =
      Array.isArray(cards) && cards.includes(LIVE_COMMAND_CARD);
    const draft = (body as { draft?: unknown } | null)?.draft;
    const waitingDraft =
      typeof draft === 'string' && DRAFT_ID.test(draft) ? draft : null;
    const canExecuteActions =
      !ctx.isReadOnly && hasMinOrgRole(ctx.orgRole, 'org_agent');
    const helper = (about?: LiveHelperSubject) =>
      answerQuestion({
        audience: 'agent',
        accountId: ctx.accountId,
        ...parsed,
        message: about?.message ?? parsed.message,
        language: ctx.activeUiLanguage,
        entities: about ? mergeEntities(entities, about.entities) : entities,
        canExecuteActions,
        contactSearch: (query) => findCopilotContacts(ctx, query),
        propertyInterest: (query) => findCopilotPropertyInterest(ctx, query),
        commandExecutor:
          COPILOT_COMMANDS_ENABLED && parsed.commands
            ? (kind, message, commandEntities) => {
                const input = {
                  kind,
                  message,
                  platform: parsed.platform,
                  viaVoice: parsed.viaVoice,
                  entities: commandEntities,
                };
                return about?.replaces
                  ? runCopilotCommandReplacing(ctx, input, about.replaces)
                  : runCopilotCommand(ctx, input);
              }
            : undefined,
      });
    const agentReady =
      !!picked ||
      isLiveDelegated(parsed.message, entities) ||
      (await hasGeminiKey());

    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        let open = true;
        let queue = Promise.resolve();
        const send = (event: LiveEvent) => {
          if (!open) return;
          try {
            controller.enqueue(encoder.encode(encodeLiveEvent(event)));
          } catch {
            open = false;
          }
        };
        /** Saved before it is shown, so Clear history never misses one. */
        const sendResult = async (
          event: Extract<LiveEvent, { type: 'result' }>
        ) => {
          if (!open || req.signal.aborted) return;
          const kept = { id: randomUUID(), at: new Date().toISOString() };
          try {
            await saveLiveResult(ctx, {
              ...kept,
              task: parsed.message,
              result: event.result,
            });
          } catch (err) {
            console.error('[copilot-live] result not saved', err);
          }
          send({ ...event, ...kept });
        };
        const emit = (event: LiveEvent) => {
          queue = queue.then(() =>
            event.type === 'result' ? sendResult(event) : send(event)
          );
        };
        try {
          if (!agentReady) {
            emit({ type: 'answer', answer: await helper() });
            emit({ type: 'done' });
          } else {
            await runLiveTurn({
              message: parsed.message,
              pathname: parsed.pathname,
              history: parsed.history,
              entities,
              screen,
              ...(picked ? { picked } : {}),
              ...(onScreen ? { open: onScreen } : {}),
              commandCard: showsCommandCard,
              noteCard: Array.isArray(cards) && cards.includes(LIVE_NOTE_CARD),
              ...(waitingDraft ? { draft: waitingDraft } : {}),
              chats: (contactIds) => findLiveChats(ctx, contactIds),
              languageName: languageLabel(ctx.activeUiLanguage),
              readOnly: !canExecuteActions,
              signal: req.signal,
              emit,
              model: (prompt, system) =>
                generateJson(prompt, system, {
                  tier: 'standard',
                  feature: 'copilot_live',
                  signal: req.signal,
                  maxOutputTokens: 4000,
                  thinking: 'low',
                }),
              records: (query) => findLiveRecords(ctx, query),
              interest: (query) => findCopilotPropertyInterest(ctx, query),
              audience: (query) => findCopilotInterestAudience(ctx, query),
              people: (query) => findLivePeople(ctx, query),
              unreached: (broadcastId) => findLiveUnreached(ctx, broadcastId),
              delivery: (contactIds) => findLiveDelivery(ctx, contactIds),
              sent: (words) => findLiveSent(ctx, words),
              invoice: async (asked) =>
                canExecuteActions
                  ? planLiveInvoice(ctx, asked)
                  : { error: LIVE_INVOICE_READ_ONLY },
              offer: (listingId, toAgents) =>
                findLiveListingOffer(ctx, listingId, toAgents),
              helper,
            });
          }
        } catch (err) {
          console.error('[copilot-live] turn failed', err);
          emit({
            type: 'error',
            message: 'That did not work. Please try again.',
          });
          emit({ type: 'done' });
        } finally {
          await queue;
          open = false;
          try {
            controller.close();
          } catch {}
        }
      },
    });

    logCopilotEvent({
      accountId: ctx.accountId,
      userId: ctx.userId,
      platform: parsed.platform,
      event: 'chat',
    });
    return new Response(stream, {
      headers: {
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Accel-Buffering': 'no',
      },
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
