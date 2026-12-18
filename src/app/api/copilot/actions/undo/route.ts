import { NextResponse } from 'next/server';
import {
  ForbiddenError,
  requireOrgRole,
  toErrorResponse,
} from '@/lib/auth/account';
import { readCopilotCommandUndoRequest } from '@/lib/copilot/actions';
import { CommandError, undoCopilotCommand } from '@/lib/copilot/command-store';
import { COPILOT_COMMANDS_ENABLED } from '@/lib/copilot/config';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';

export async function POST(request: Request) {
  try {
    const ctx = await requireOrgRole('org_agent');
    if (ctx.isReadOnly) {
      throw new ForbiddenError(
        'Read-only members cannot undo Copilot actions.'
      );
    }
    const limit = await checkRateLimit(
      `copilot:action:${ctx.userId}`,
      RATE_LIMITS.copilotAction
    );
    if (!limit.success) return rateLimitResponse(limit);

    const parsed = readCopilotCommandUndoRequest(
      await request.json().catch(() => null)
    );
    if ('error' in parsed) {
      return NextResponse.json({ error: parsed.error }, { status: 400 });
    }
    if (!COPILOT_COMMANDS_ENABLED) {
      return NextResponse.json(
        { error: 'Helper commands are switched off.' },
        { status: 503 }
      );
    }
    try {
      const data = await undoCopilotCommand(ctx, parsed);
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
  } catch (error) {
    return toErrorResponse(error);
  }
}
