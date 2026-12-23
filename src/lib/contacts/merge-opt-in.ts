import type { SupabaseClient } from '@supabase/supabase-js';
import { parseBuyerAlertsCommand } from '@/lib/buyer/alerts';
import { isBareOptOut } from '@/lib/owners/owner-digest';

const BUTTON_ECHO = /^🔘 Button: "(.*)"$/;

interface AlertsCommand {
  command: 'start' | 'stop';
  at: number;
}

async function latestAlertsCommand(
  db: SupabaseClient,
  accountId: string,
  contactId: string
): Promise<AlertsCommand | null> {
  const { data: conversation, error } = await db
    .from('conversations')
    .select('id')
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .maybeSingle();
  if (error) throw new Error(`Opt-in lookup failed: ${error.message}`);
  if (!conversation) return null;

  const { data: messages, error: messagesError } = await db
    .from('messages')
    .select('content_text, created_at')
    .eq('conversation_id', conversation.id)
    .eq('sender_type', 'customer')
    .or(
      'content_text.ilike.%alert%,content_text.ilike.%stop%,content_text.ilike.%unsubscribe%'
    )
    .order('created_at', { ascending: false })
    .limit(200);
  if (messagesError) {
    throw new Error(`Opt-in lookup failed: ${messagesError.message}`);
  }

  for (const message of messages ?? []) {
    const stored = (message.content_text ?? '').trim();
    const text = BUTTON_ECHO.exec(stored)?.[1] ?? stored;
    const command = isBareOptOut(text) ? 'stop' : parseBuyerAlertsCommand(text);
    if (command) return { command, at: Date.parse(message.created_at) };
  }
  return null;
}

/**
 * Whether the person sent START ALERTS on the surviving contact after the
 * refusal recorded on the duplicate. Only their own message counts, and
 * only when the refusal can be dated: from when the duplicate was closed
 * or from a STOP sent on it, whichever is later. Otherwise the refusal
 * stands.
 */
export async function optedBackInAfterRefusal(args: {
  db: SupabaseClient;
  accountId: string;
  source: { id: string; is_dead?: boolean | null; dead_at?: string | null };
  targetId: string;
}): Promise<boolean> {
  const { db, accountId, source, targetId } = args;
  const optIn = await latestAlertsCommand(db, accountId, targetId);
  if (optIn?.command !== 'start') return false;

  const refusals: number[] = [];
  if (source.is_dead && source.dead_at) {
    refusals.push(Date.parse(source.dead_at));
  }
  const last = await latestAlertsCommand(db, accountId, source.id);
  if (last?.command === 'stop') refusals.push(last.at);
  return refusals.length > 0 && optIn.at > Math.max(...refusals);
}
