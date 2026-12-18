import { hasGeminiKey } from '@/lib/ai/gemini-keys';
import type { AccountContext } from '@/lib/auth/account';
import { getAccountPlan } from '@/lib/billing/gates';
import { parseEventsFromInput } from '@/lib/calendar/event-parse';
import {
  loadEventDraftDirectory,
  loadEventDraftMembers,
  resolveEventDraft,
} from '@/lib/calendar/resolve-event-draft';
import { supabaseAdmin } from '@/lib/supabase/admin';
import type {
  CopilotActionProposal,
  CopilotCommandCancelResult,
  CopilotCommandDecisionRequest,
  CopilotCommandExecutionResult,
} from './actions';
import {
  actionableEventDrafts,
  buildCommandProposal,
  buildEventCommandDraft,
  readEventCommandPayload,
} from './command-drafts';
import {
  buildCommandMeter,
  COMMAND_CONFIRM_WINDOW_MS,
  commandMonthStart,
  meterExhaustedReply,
  meterNote,
  type CopilotCommandKind,
  type CopilotCommandMeter,
} from './commands';
import type { CopilotPlatform } from './platform';

export interface CommandOutcome {
  reply: string;
  actions: CopilotActionProposal[];
  meter?: CopilotCommandMeter;
}

export class CommandError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
  }
}

const STALE_CLAIM_MS = 2 * 60 * 1000;
const CALENDAR_ROUTE = '/calendar';

interface CommandRow {
  id: string;
  command_type: string;
  status: string;
  via_voice: boolean;
  payload: unknown;
  entity_id: string | null;
  confirmed_at: string | null;
  created_at: string;
  updated_at: string;
}

const ROW_COLUMNS =
  'id, command_type, status, via_voice, payload, entity_id, confirmed_at, created_at, updated_at';

export async function readCommandMeter(
  accountId: string,
  now: Date = new Date()
): Promise<CopilotCommandMeter> {
  const admin = supabaseAdmin();
  const [plan, usage] = await Promise.all([
    getAccountPlan(admin, accountId),
    admin
      .from('copilot_commands')
      .select('id', { count: 'exact', head: true })
      .eq('account_id', accountId)
      .eq('metered', true)
      .gte('created_at', commandMonthStart(now).toISOString()),
  ]);
  if (usage.error) throw new Error(usage.error.message);
  return buildCommandMeter(plan, usage.count ?? 0, now);
}

export async function runCopilotCommand(
  ctx: AccountContext,
  input: {
    kind: CopilotCommandKind;
    message: string;
    platform: CopilotPlatform;
    viaVoice: boolean;
  }
): Promise<CommandOutcome> {
  const meter = await readCommandMeter(ctx.accountId);
  if (meter.remaining <= 0) {
    return { reply: meterExhaustedReply(meter), actions: [], meter };
  }
  if (!(await hasGeminiKey())) {
    return {
      reply:
        'I cannot read instructions on this server yet. You can add this from the Calendar.',
      actions: [],
    };
  }

  const members = await loadEventDraftMembers(ctx.supabase, ctx.accountId);
  let parsed;
  try {
    parsed = await parseEventsFromInput({
      text: input.message,
      memberNames: members
        .map((member) => member.full_name)
        .filter(Boolean) as string[],
    });
  } catch (error) {
    console.error(
      '[copilot/commands] parse failed:',
      error instanceof Error ? error.message : error
    );
    return {
      reply:
        'I could not read that just now. Please try again, or add it from the Calendar.',
      actions: [],
    };
  }

  const admin = supabaseAdmin();
  const groupId = globalThis.crypto.randomUUID();
  const base = {
    account_id: ctx.accountId,
    user_id: ctx.userId,
    group_id: groupId,
    platform: input.platform,
    via_voice: input.viaVoice,
  };
  const drafts = actionableEventDrafts(parsed);
  if (drafts.length === 0) {
    const { error } = await admin.from('copilot_commands').insert({
      ...base,
      command_type: input.kind,
      status: 'empty',
      metered: false,
    });
    if (error) {
      console.warn('[copilot/commands] empty log failed:', error.message);
    }
    return {
      reply:
        'I could not find a visit, meeting, call or to-do in that. Try "Site visit with Ramesh tomorrow at 5 pm". This did not use a command.',
      actions: [],
      meter,
    };
  }

  const directory = await loadEventDraftDirectory(
    ctx.supabase,
    ctx.accountId,
    members
  );
  const built = drafts.map((draft) => ({
    id: globalThis.crypto.randomUUID(),
    draft: buildEventCommandDraft(
      draft,
      resolveEventDraft(draft, directory),
      input.message
    ),
  }));
  const { error } = await admin.from('copilot_commands').insert(
    built.map((item, index) => ({
      ...base,
      id: item.id,
      command_type: item.draft.type,
      status: 'proposed',
      metered: index === 0,
      payload: item.draft.payload,
    }))
  );
  if (error) {
    console.error('[copilot/commands] store failed:', error.message);
    return {
      reply:
        'I understood that but could not prepare it just now. Please try again in a minute.',
      actions: [],
    };
  }

  const updated = {
    ...meter,
    used: meter.used + 1,
    remaining: meter.remaining - 1,
  };
  return {
    reply: `${
      built.length === 1
        ? 'Here is what I understood. Review it before I save it.'
        : `I found ${built.length} things in that. Review each one before I save it.`
    }\n${meterNote(updated)}`,
    actions: built.map((item) => buildCommandProposal(item.id, item.draft)),
    meter: updated,
  };
}

async function loadCommand(
  ctx: AccountContext,
  request: CopilotCommandDecisionRequest
): Promise<CommandRow> {
  const { data, error } = await supabaseAdmin()
    .from('copilot_commands')
    .select(ROW_COLUMNS)
    .eq('id', request.actionId)
    .eq('account_id', ctx.accountId)
    .eq('user_id', ctx.userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const row = data as CommandRow | null;
  if (!row || row.command_type !== request.type) {
    throw new CommandError('This card is no longer available.', 404);
  }
  return row;
}

function executionResult(
  request: CopilotCommandDecisionRequest,
  entityId: string,
  executedAt: string,
  replayed: boolean
): CopilotCommandExecutionResult {
  return {
    actionId: request.actionId,
    type: request.type,
    entityId,
    status: 'created',
    outcome: 'applied',
    replayed,
    executedAt,
    navigateTo: CALENDAR_ROUTE,
  };
}

export async function cancelCopilotCommand(
  ctx: AccountContext,
  request: CopilotCommandDecisionRequest
): Promise<CopilotCommandCancelResult> {
  const row = await loadCommand(ctx, request);
  if (row.status === 'confirmed' || row.status === 'confirming') {
    throw new CommandError('This was already saved.', 409);
  }
  if (row.status === 'proposed') {
    const { error } = await supabaseAdmin()
      .from('copilot_commands')
      .update({ status: 'cancelled' })
      .eq('id', row.id)
      .eq('account_id', ctx.accountId)
      .eq('status', 'proposed');
    if (error) throw new Error(error.message);
  }
  return {
    actionId: request.actionId,
    type: request.type,
    status: 'cancelled',
  };
}

async function claimCommand(
  ctx: AccountContext,
  row: CommandRow
): Promise<string | null> {
  const admin = supabaseAdmin();
  const entityId = row.entity_id ?? globalThis.crypto.randomUUID();
  let claim = admin
    .from('copilot_commands')
    .update({ status: 'confirming', entity_id: entityId })
    .eq('id', row.id)
    .eq('account_id', ctx.accountId)
    .eq('status', row.status);
  if (row.status === 'confirming') {
    claim = claim.eq('updated_at', row.updated_at);
  }
  const { data, error } = await claim.select('id');
  if (error) throw new Error(error.message);
  return data && data.length > 0 ? entityId : null;
}

export async function confirmCopilotCommand(
  ctx: AccountContext,
  request: CopilotCommandDecisionRequest,
  now: Date = new Date()
): Promise<CopilotCommandExecutionResult> {
  const row = await loadCommand(ctx, request);
  if (row.status === 'confirmed' && row.entity_id) {
    return executionResult(
      request,
      row.entity_id,
      row.confirmed_at ?? row.updated_at,
      true
    );
  }
  if (row.status === 'cancelled' || row.status === 'empty') {
    throw new CommandError(
      'This card was cancelled. Ask again to redo it.',
      409
    );
  }
  if (
    now.getTime() - new Date(row.created_at).getTime() >
    COMMAND_CONFIRM_WINDOW_MS
  ) {
    throw new CommandError('This card has expired. Ask again to redo it.', 410);
  }
  if (
    row.status === 'confirming' &&
    now.getTime() - new Date(row.updated_at).getTime() < STALE_CLAIM_MS
  ) {
    throw new CommandError('This is already being saved.', 409);
  }
  const payload = readEventCommandPayload(row.payload);
  if (!payload) {
    throw new CommandError('This card can no longer be saved.', 409);
  }

  const entityId = await claimCommand(ctx, row);
  if (!entityId) {
    throw new CommandError('This is already being saved.', 409);
  }

  const table = payload.kind === 'appointment' ? 'appointments' : 'todos';
  const entityType = payload.kind === 'appointment' ? 'appointment' : 'todo';
  const admin = supabaseAdmin();
  const release = () =>
    admin
      .from('copilot_commands')
      .update({ status: 'proposed' })
      .eq('id', row.id)
      .eq('account_id', ctx.accountId)
      .eq('status', 'confirming');

  const { data: existing, error: existingError } = await ctx.supabase
    .from(table)
    .select('id')
    .eq('id', entityId)
    .eq('account_id', ctx.accountId)
    .maybeSingle();
  if (existingError) {
    await release();
    throw new Error(existingError.message);
  }

  if (!existing) {
    const source = row.via_voice ? 'voice' : 'web';
    const common = {
      id: entityId,
      account_id: ctx.accountId,
      user_id: ctx.userId,
      assigned_to: payload.assigned_to || ctx.userId,
      title: payload.title,
      description: payload.notes,
      contact_id: payload.contact_id,
      property_id: payload.property_id,
      source,
    };
    const { error } =
      payload.kind === 'appointment'
        ? await ctx.supabase.from('appointments').insert({
            ...common,
            event_type: payload.event_type,
            start_time: payload.start_time,
            end_time: payload.end_time || payload.start_time,
            location: payload.location,
            status: 'scheduled',
            contact_ids: payload.contact_id ? [payload.contact_id] : [],
            transcript: payload.transcript,
          })
        : await ctx.supabase.from('todos').insert({
            ...common,
            due_date: payload.start_time,
            priority: payload.priority,
            completed: false,
          });
    if (error) {
      await release();
      console.error('[copilot/commands] save failed:', error.code);
      throw new CommandError(
        'Could not save this. Please try again, or add it from the Calendar.',
        error.code === '42501' ? 403 : 500
      );
    }
  }

  const confirmedAt = now.toISOString();
  const { error: confirmError } = await admin
    .from('copilot_commands')
    .update({
      status: 'confirmed',
      entity_type: entityType,
      confirmed_at: confirmedAt,
    })
    .eq('id', row.id)
    .eq('account_id', ctx.accountId);
  if (confirmError) {
    console.error(
      '[copilot/commands] confirm mark failed:',
      confirmError.message
    );
  }
  return executionResult(request, entityId, confirmedAt, false);
}
