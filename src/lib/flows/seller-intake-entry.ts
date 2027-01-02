import type { SupabaseClient } from '@supabase/supabase-js';

export type SellerIntakeEntry =
  | {
      available: true;
      text: string | null;
      flowId: string;
      nodeKey: string;
    }
  | { available: false };

export async function findSellerIntakeIntro(
  db: SupabaseClient,
  accountId: string
): Promise<SellerIntakeEntry> {
  const { data, error } = await db
    .from('flow_nodes')
    .select('config, flow_id, node_key, flows!inner(account_id, status)')
    .eq('node_type', 'start_property_intake')
    .eq('flows.account_id', accountId)
    .eq('flows.status', 'active')
    .limit(1);
  if (error) {
    console.error('[seller-intake-entry] lookup failed:', error.message);
    return { available: false };
  }
  const node = data?.[0];
  if (!node) return { available: false };
  const config = node.config as { intro_text?: string } | null;
  return {
    available: true,
    text: config?.intro_text || null,
    flowId: node.flow_id as string,
    nodeKey: node.node_key as string,
  };
}

export async function hasActiveFlowRun(
  db: SupabaseClient,
  accountId: string,
  contactId: string
): Promise<boolean> {
  const { data } = await db
    .from('flow_runs')
    .select('id')
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .eq('status', 'active')
    .limit(1);
  return (data?.length ?? 0) > 0;
}

export async function isAtSellerMenu(
  db: SupabaseClient,
  accountId: string,
  contactId: string,
  entry: { flowId: string; nodeKey: string }
): Promise<boolean> {
  const { data: run } = await db
    .from('flow_runs')
    .select('current_node_key')
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .eq('flow_id', entry.flowId)
    .eq('status', 'active')
    .limit(1)
    .maybeSingle();
  if (!run?.current_node_key) return false;
  const { data: node } = await db
    .from('flow_nodes')
    .select('config')
    .eq('flow_id', entry.flowId)
    .eq('node_key', run.current_node_key)
    .maybeSingle();
  const { buttons } = (node?.config ?? {}) as {
    buttons?: { next_node_key?: string }[];
  };
  return (buttons ?? []).some(
    (button) => button.next_node_key === entry.nodeKey
  );
}

export async function endFlowRunsForSellerIntake(
  db: SupabaseClient,
  accountId: string,
  contactId: string
): Promise<void> {
  const { error } = await db
    .from('flow_runs')
    .update({
      status: 'handed_off',
      ended_at: new Date().toISOString(),
      end_reason: 'property_intake_started',
    })
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .eq('status', 'active');
  if (error) {
    console.error('[seller-intake-entry] ending runs failed:', error.message);
  }
}
