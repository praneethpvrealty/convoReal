import type { SupabaseClient } from '@supabase/supabase-js';

export type SellerIntakeEntry =
  | {
      available: true;
      text: string | null;
      flowId: string;
      nodeKeys: string[];
    }
  | { available: false };

export async function findSellerIntakeIntro(
  db: SupabaseClient,
  accountId: string,
  contactId?: string
): Promise<SellerIntakeEntry> {
  const [{ data, error }, currentFlowId] = await Promise.all([
    db
      .from('flow_nodes')
      .select('config, flow_id, node_key, flows!inner(account_id, status)')
      .eq('node_type', 'start_property_intake')
      .eq('flows.account_id', accountId)
      .eq('flows.status', 'active')
      .order('created_at', { ascending: true })
      .order('id', { ascending: true }),
    contactId ? activeRunFlowId(db, accountId, contactId) : null,
  ]);
  if (error) {
    console.error('[seller-intake-entry] lookup failed:', error.message);
    return { available: false };
  }
  const nodes = data ?? [];
  const node = nodes.find((n) => n.flow_id === currentFlowId) ?? nodes[0];
  if (!node) return { available: false };
  const config = node.config as { intro_text?: string } | null;
  return {
    available: true,
    text: config?.intro_text || null,
    flowId: node.flow_id as string,
    nodeKeys: nodes
      .filter((n) => n.flow_id === node.flow_id)
      .map((n) => n.node_key as string),
  };
}

async function activeRunFlowId(
  db: SupabaseClient,
  accountId: string,
  contactId: string
): Promise<string | null> {
  const { data } = await db
    .from('flow_runs')
    .select('flow_id')
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .eq('status', 'active')
    .limit(1);
  return (data?.[0]?.flow_id as string | undefined) ?? null;
}

export async function hasActiveFlowRun(
  db: SupabaseClient,
  accountId: string,
  contactId: string
): Promise<boolean> {
  return (await activeRunFlowId(db, accountId, contactId)) !== null;
}

export async function isAtSellerMenu(
  db: SupabaseClient,
  accountId: string,
  contactId: string,
  entry: { flowId: string; nodeKeys: string[] }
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
    ({ next_node_key: next }) => !!next && entry.nodeKeys.includes(next)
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
