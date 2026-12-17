import { after, NextResponse } from 'next/server';
import { requireWriteRole, toErrorResponse } from '@/lib/auth/account';
import {
  botPauseUpdate,
  isBotPausedRow,
  type BotPauseRow,
} from '@/lib/conversations/bot-pause';
import {
  pauseStartedAt,
  replayHeldInbound,
} from '@/lib/whatsapp/inbound/held-replay';

export const maxDuration = 300;

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireWriteRole('agent');
    const { id } = await params;
    const body = (await request.json().catch(() => null)) as {
      paused?: unknown;
    } | null;
    if (typeof body?.paused !== 'boolean') {
      return NextResponse.json(
        { error: 'paused must be true or false.' },
        { status: 400 }
      );
    }
    const paused = body.paused;

    const { data: current, error: readError } = await ctx.supabase
      .from('conversations')
      .select('id, bot_paused_at, bot_paused_until')
      .eq('id', id)
      .eq('account_id', ctx.accountId)
      .maybeSingle();
    if (readError) throw readError;
    if (!current) {
      return NextResponse.json(
        { error: 'That conversation is no longer there.' },
        { status: 404 }
      );
    }
    const before = current as BotPauseRow;
    const update = botPauseUpdate(paused);

    const { data: written, error: writeError } = await ctx.supabase
      .from('conversations')
      .update(update)
      .eq('id', id)
      .eq('account_id', ctx.accountId)
      .filter(
        'bot_paused_at',
        before.bot_paused_at ? 'eq' : 'is',
        before.bot_paused_at ?? null
      )
      .filter(
        'bot_paused_until',
        before.bot_paused_until ? 'eq' : 'is',
        before.bot_paused_until ?? null
      )
      .select('id');
    if (writeError) throw writeError;
    if (!written?.length) {
      return NextResponse.json(
        {
          error:
            'The bot setting for this chat changed meanwhile. Refresh and try again.',
        },
        { status: 409 }
      );
    }

    if (!paused && isBotPausedRow(before)) {
      const pausedSince = pauseStartedAt(before);
      if (pausedSince) {
        after(async () => {
          try {
            await replayHeldInbound(ctx.accountId, id, pausedSince);
          } catch (err) {
            console.error(
              `[conversations/bot] answering held messages on ${id} failed:`,
              err
            );
          }
        });
      }
    }

    return NextResponse.json({ data: update });
  } catch (err) {
    return toErrorResponse(err);
  }
}
