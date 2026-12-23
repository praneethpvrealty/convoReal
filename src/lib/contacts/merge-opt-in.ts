import type { SupabaseClient } from '@supabase/supabase-js';
import { parseBuyerAlertsCommand } from '@/lib/buyer/alerts';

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
  const { data: conversations, error } = await db
    .from('conversations')
    .select('id')
    .eq('account_id', accountId)
    .eq('contact_id', contactId);
  if (error) throw new Error(`Opt-in lookup failed: ${error.message}`);
  if (!conversations?.length) return null;

  const { data: messages, error: messagesError } = await db
    .from('messages')
    .select('content_text, created_at')
    .in(
      'conversation_id',
      conversations.map((conversation) => conversation.id)
    )
    .eq('sender_type', 'customer')
    .or('content_text.ilike.%alert%')
    .order('created_at', { ascending: false })
    .limit(200);
  if (messagesError) {
    throw new Error(`Opt-in lookup failed: ${messagesError.message}`);
  }

  for (const message of messages ?? []) {
    const text = (message.content_text ?? '').trim();
    const command = parseBuyerAlertsCommand(
      BUTTON_ECHO.exec(text)?.[1] ?? text
    );
    if (command) return { command, at: Date.parse(message.created_at) };
  }
  return null;
}

/**
 * Whether the person sent START ALERTS on the surviving contact after the
 * refusal recorded on the duplicate. Only their own message counts, and
 * only when the refusal can be dated: from when the duplicate was closed,
 * or from its own STOP ALERTS. Otherwise the refusal stands.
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

  if (source.is_dead) {
    return !!source.dead_at && optIn.at > Date.parse(source.dead_at);
  }
  const refusal = await latestAlertsCommand(db, accountId, source.id);
  return refusal?.command === 'stop' && optIn.at > refusal.at;
}
