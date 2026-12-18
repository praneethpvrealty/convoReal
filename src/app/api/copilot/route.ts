import { NextRequest, NextResponse } from 'next/server';
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { answerQuestion } from '@/lib/copilot/engine';
import { logCopilotEvent } from '@/lib/copilot/events';
import { readChatRequest } from '@/lib/copilot/request';
import { resolveMessageEntityReferences } from '@/lib/copilot/entity-search';
import { findCopilotContacts } from '@/lib/copilot/contact-search-query';
import { findCopilotPropertyInterest } from '@/lib/copilot/property-interest-query';
import { hasMinOrgRole } from '@/lib/auth/roles';
import { COPILOT_COMMANDS_ENABLED } from '@/lib/copilot/config';
import { runCopilotCommand } from '@/lib/copilot/command-store';

/**
 * POST /api/copilot — in-app helper chat for agency staff.
 *
 * Auth and rate limits live here; the answer itself comes from the
 * shared engine (src/lib/copilot/engine.ts), which the two Portfolio
 * routes use as well.
 *
 * Free for every subscriber (no credit burn — retention feature, the
 * operator pays for Gemini), so cost control is structural: the
 * engine's tour matcher and semantic cache absorb most questions, and
 * two rate limits bound what's left (per-user burst + per-account
 * daily backstop). Commands ("site visit with Ramesh tomorrow 5 pm")
 * are metered separately against a monthly allowance per plan
 * (src/lib/copilot/command-store.ts) and never burn credits either.
 */
export async function POST(req: NextRequest) {
  try {
    const ctx = await getCurrentAccount();

    const userLimit = await checkRateLimit(
      `copilot:u:${ctx.userId}`,
      RATE_LIMITS.copilotChat
    );
    if (!userLimit.success) return rateLimitResponse(userLimit);
    const accountLimit = await checkRateLimit(
      `copilot:a:${ctx.accountId}`,
      RATE_LIMITS.copilotChatDaily
    );
    if (!accountLimit.success) return rateLimitResponse(accountLimit);

    const parsed = readChatRequest(await req.json().catch(() => ({})));
    if ('error' in parsed) {
      return NextResponse.json({ error: parsed.error }, { status: 400 });
    }

    const entities = await resolveMessageEntityReferences(
      ctx,
      parsed.message,
      parsed.entities
    );
    const result = await answerQuestion({
      audience: 'agent',
      accountId: ctx.accountId,
      ...parsed,
      language: ctx.activeUiLanguage,
      entities,
      canExecuteActions:
        !ctx.isReadOnly && hasMinOrgRole(ctx.orgRole, 'org_agent'),
      contactSearch: (query) => findCopilotContacts(ctx, query),
      propertyInterest: (query) => findCopilotPropertyInterest(ctx, query),
      commandExecutor:
        COPILOT_COMMANDS_ENABLED && parsed.commands
          ? (kind, message, commandEntities) =>
              runCopilotCommand(ctx, {
                kind,
                message,
                platform: parsed.platform,
                viaVoice: parsed.viaVoice,
                entities: commandEntities,
              })
          : undefined,
    });
    logCopilotEvent({
      accountId: ctx.accountId,
      userId: ctx.userId,
      platform: parsed.platform,
      event: 'chat',
      tourId: result.tourId,
      coverage: result.coverage,
      cached: result.cached,
    });
    return NextResponse.json(result);
  } catch (err) {
    return toErrorResponse(err);
  }
}
