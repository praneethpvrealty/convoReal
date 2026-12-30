import type { AccountContext } from '@/lib/auth/account';
import {
  DEFAULT_PIPELINE_NAME,
  SPEC_DEFAULT_STAGES,
} from '@/lib/pipelines/default-stages';
import { supabaseAdmin } from '@/lib/supabase/admin';

/**
 * The account's first pipeline, created when it has none.
 *
 * Creating a board is an admin write under RLS, but an agent opening the
 * account's first deal should not be blocked on it. The seed runs
 * service-role, pinned to the caller's own account, and creates exactly the
 * default board the pipelines page would.
 */
export async function resolveDefaultPipeline(
  ctx: Pick<AccountContext, 'supabase' | 'accountId' | 'userId'>
): Promise<{ id: string } | { error: string }> {
  const { data: pipelines } = await ctx.supabase
    .from('pipelines')
    .select('id')
    .eq('account_id', ctx.accountId)
    .order('created_at')
    .limit(1);
  const existing = pipelines?.[0]?.id as string | undefined;
  if (existing) return { id: existing };

  const admin = supabaseAdmin();
  const { data: pipeline, error: pipelineError } = await admin
    .from('pipelines')
    .insert({
      user_id: ctx.userId,
      account_id: ctx.accountId,
      name: DEFAULT_PIPELINE_NAME,
    })
    .select('id')
    .single();
  if (pipelineError || !pipeline) {
    return { error: 'Could not create a pipeline for this deal' };
  }
  const { error: stagesError } = await admin.from('pipeline_stages').insert(
    SPEC_DEFAULT_STAGES.map((s) => ({
      pipeline_id: pipeline.id,
      name: s.name,
      color: s.color,
      position: s.position,
      stage_type: s.stage_type,
    }))
  );
  if (stagesError) {
    return { error: 'Could not create the pipeline stages for this deal' };
  }
  return { id: pipeline.id as string };
}
