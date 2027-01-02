import { NextResponse } from 'next/server';
import {
  ForbiddenError,
  getCurrentAccount,
  requireOrgRole,
  toErrorResponse,
} from '@/lib/auth/account';
import {
  readCopilotActionExecutionRequest,
  readCopilotCommandDecisionRequest,
  readCopilotCommandEditRequest,
  type CopilotActionExecutionResult,
} from '@/lib/copilot/actions';
import {
  cancelCopilotCommand,
  CommandError,
  confirmCopilotCommand,
  editCopilotCommand,
} from '@/lib/copilot/command-store';
import {
  COPILOT_COMMANDS_ENABLED,
  COPILOT_LIVE_ENABLED,
} from '@/lib/copilot/config';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';

interface RpcResult {
  action_id?: unknown;
  entity_id?: unknown;
  status?: unknown;
  outcome?: unknown;
  replayed?: unknown;
  executed_at?: unknown;
}

function normalizeResult(raw: unknown): CopilotActionExecutionResult | null {
  if (!raw || typeof raw !== 'object') return null;
  const result = raw as RpcResult;
  if (
    typeof result.action_id !== 'string' ||
    typeof result.entity_id !== 'string' ||
    result.status !== 'completed' ||
    (result.outcome !== 'applied' && result.outcome !== 'already_completed') ||
    typeof result.replayed !== 'boolean' ||
    typeof result.executed_at !== 'string'
  ) {
    return null;
  }
  return {
    actionId: result.action_id,
    type: 'complete_event',
    entityId: result.entity_id,
    status: result.status,
    outcome: result.outcome,
    replayed: result.replayed,
    executedAt: result.executed_at,
  };
}

export async function GET() {
  try {
    await getCurrentAccount();
    return NextResponse.json({
      data: {
        commandsEnabled: COPILOT_COMMANDS_ENABLED,
        liveEnabled: COPILOT_LIVE_ENABLED,
      },
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}

async function actingMember() {
  const ctx = await requireOrgRole('org_agent');
  if (ctx.isReadOnly) {
    throw new ForbiddenError(
      'Read-only members cannot execute Copilot actions.'
    );
  }
  return ctx;
}

/** Changes a calendar card before it is confirmed. Saves no record. */
export async function PATCH(request: Request) {
  try {
    const ctx = await actingMember();
    const limit = await checkRateLimit(
      `copilot:card-edit:${ctx.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);
    if (!COPILOT_COMMANDS_ENABLED) {
      return NextResponse.json(
        { error: 'Helper commands are switched off.' },
        { status: 503 }
      );
    }
    const parsed = readCopilotCommandEditRequest(
      await request.json().catch(() => null)
    );
    if ('error' in parsed) {
      return NextResponse.json({ error: parsed.error }, { status: 400 });
    }
    return NextResponse.json({ data: await editCopilotCommand(ctx, parsed) });
  } catch (error) {
    if (error instanceof CommandError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status }
      );
    }
    return toErrorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await actingMember();
    const limit = await checkRateLimit(
      `copilot:action:${ctx.userId}`,
      RATE_LIMITS.copilotAction
    );
    if (!limit.success) return rateLimitResponse(limit);

    const body = await request.json().catch(() => null);
    const command = readCopilotCommandDecisionRequest(body);
    if (command) {
      if ('error' in command) {
        return NextResponse.json({ error: command.error }, { status: 400 });
      }
      if (!COPILOT_COMMANDS_ENABLED) {
        return NextResponse.json(
          { error: 'Helper commands are switched off.' },
          { status: 503 }
        );
      }
      try {
        const data =
          command.decision === 'cancel'
            ? await cancelCopilotCommand(ctx, command)
            : await confirmCopilotCommand(ctx, command);
        return NextResponse.json({ data });
      } catch (error) {
        if (error instanceof CommandError) {
          return NextResponse.json(
            { error: error.message },
            { status: error.status }
          );
        }
        throw error;
      }
    }

    const parsed = readCopilotActionExecutionRequest(body);
    if ('error' in parsed) {
      return NextResponse.json({ error: parsed.error }, { status: 400 });
    }

    const { data, error } = await ctx.supabase.rpc(
      'complete_copilot_appointment',
      {
        p_appointment_id: parsed.entityId,
        p_idempotency_key: parsed.actionId,
        p_platform: parsed.platform,
      }
    );
    if (error) {
      if (error.code === 'P0002') {
        return NextResponse.json(
          { error: 'Calendar event not found' },
          { status: 404 }
        );
      }
      if (
        error.message === 'Cancelled calendar events cannot be completed' ||
        error.message === 'Idempotency key was already used for another action'
      ) {
        return NextResponse.json({ error: error.message }, { status: 409 });
      }
      console.error('[copilot/actions] RPC failed:', error.code);
      return NextResponse.json(
        { error: 'Could not complete the calendar event' },
        { status: 500 }
      );
    }

    const result = normalizeResult(data);
    if (
      !result ||
      result.actionId !== parsed.actionId ||
      result.entityId !== parsed.entityId
    ) {
      return NextResponse.json(
        { error: 'Could not verify the calendar update' },
        { status: 500 }
      );
    }
    return NextResponse.json({ data: result });
  } catch (error) {
    return toErrorResponse(error);
  }
}
