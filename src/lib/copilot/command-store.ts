import {
  parseContactFromImageOrText,
  parseListingFromImageOrText,
} from '@/lib/ai/gemini';
import { hasGeminiKey } from '@/lib/ai/gemini-keys';
import {
  buildRecordPatch,
  completeRecordPatch,
  parseRecordUpdate,
} from '@/lib/ai/record-edit';
import type { AccountContext } from '@/lib/auth/account';
import { getAccountPlan } from '@/lib/billing/gates';
import { parseEventsFromInput } from '@/lib/calendar/event-parse';
import {
  loadEventDraftDirectory,
  loadEventDraftMembers,
  resolveEventDraft,
} from '@/lib/calendar/resolve-event-draft';
import { createContact } from '@/lib/contacts/create-contact';
import {
  duplicatePhoneMessage,
  findContactByPhone,
} from '@/lib/contacts/phone-duplicate';
import { createProperty } from '@/lib/inventory/create-property';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { DEFAULT_COUNTRY_CODE } from '@/lib/whatsapp/phone-utils';
import type {
  CopilotActionProposal,
  CopilotCommandCancelResult,
  CopilotCommandDecisionRequest,
  CopilotCommandEditRequest,
  CopilotCommandExecutionResult,
  CopilotCommandUndoRequest,
  CopilotCommandUndoResult,
} from './actions';
import {
  actionableEventDrafts,
  buildCommandProposal,
  buildEventCommandDraft,
  changeEventPayload,
  eventCommandDraft,
  readEventCommandPayload,
} from './command-drafts';
import {
  buildCommandMeter,
  COMMAND_CONFIRM_WINDOW_MS,
  commandMonthStart,
  createRecordEntity,
  isCreateRecordCommandType,
  isUpdateCommandType,
  meterExhaustedReply,
  namesRecordExplicitly,
  meterNote,
  MONTHLY_COMMAND_ALLOWANCE,
  type CopilotCommandKind,
  type CopilotCommandMeter,
} from './commands';
import {
  buildCreateCommandProposal,
  contactCreateDraft,
  createCommandType,
  listingCreateDraft,
  missingFieldsReply,
  readCreateCommandPayload,
  type CreateCommandPayload,
  type CreateDraft,
} from './create-command-drafts';
import { entityHref, type EntityReference } from './entities';
import type { CopilotPlatform } from './platform';
import {
  buildRecordCommandProposal,
  pickRecordTarget,
  readRecordCommandPayload,
  recordCommandType,
  screenRecordChanges,
  type RecordCommandPayload,
} from './record-command-drafts';
import {
  mentionsContactRecord,
  mentionsPropertyRecord,
  type RecordChoice,
} from './record-reference';
import { findRecordReference } from './record-reference-search';

export interface CommandOutcome {
  reply: string;
  actions: CopilotActionProposal[];
  meter?: CopilotCommandMeter;
  choices?: RecordChoice[];
  passThrough?: true;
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
  undone_at: string | null;
  created_at: string;
  updated_at: string;
}

const ROW_COLUMNS =
  'id, command_type, status, via_voice, payload, entity_id, confirmed_at, undone_at, created_at, updated_at';

async function releaseReservation(reservationId: string, accountId: string) {
  const { error } = await supabaseAdmin()
    .from('copilot_commands')
    .update({ metered: false })
    .eq('id', reservationId)
    .eq('account_id', accountId);
  if (error) {
    console.warn('[copilot/commands] release failed:', error.message);
  }
}

interface CommandInput {
  kind: CopilotCommandKind;
  message: string;
  platform: CopilotPlatform;
  viaVoice: boolean;
  entities?: EntityReference[];
}

type Reservation =
  | {
      reservationId: string;
      meter: CopilotCommandMeter;
      refunded: CopilotCommandMeter;
    }
  | { outcome: CommandOutcome };

async function reserveCommand(
  ctx: AccountContext,
  input: CommandInput,
  now: Date
): Promise<Reservation> {
  const admin = supabaseAdmin();
  const plan = await getAccountPlan(admin, ctx.accountId);
  const reserved = await admin.rpc('reserve_copilot_command', {
    p_account_id: ctx.accountId,
    p_user_id: ctx.userId,
    p_command_type: input.kind,
    p_platform: input.platform,
    p_via_voice: input.viaVoice,
    p_limit: MONTHLY_COMMAND_ALLOWANCE[plan],
    p_since: commandMonthStart(now).toISOString(),
  });
  if (reserved.error) throw new Error(reserved.error.message);
  const reservation = (
    Array.isArray(reserved.data) ? reserved.data[0] : reserved.data
  ) as { reservation_id: string | null; used: number } | null;
  if (!reservation) throw new Error('Could not read the Helper allowance');
  const meter = buildCommandMeter(plan, reservation.used, now);
  const reservationId = reservation.reservation_id;
  if (!reservationId) {
    return {
      outcome: {
        reply: meterExhaustedReply(meter, input.kind),
        actions: [],
        meter,
      },
    };
  }
  return {
    reservationId,
    meter,
    refunded: buildCommandMeter(plan, reservation.used - 1, now),
  };
}

export async function runCopilotCommand(
  ctx: AccountContext,
  input: CommandInput,
  now: Date = new Date()
): Promise<CommandOutcome> {
  if (!(await hasGeminiKey())) {
    return {
      reply:
        input.kind === 'update'
          ? 'I cannot read instructions on this server yet. You can make this change on the record itself.'
          : input.kind === 'create'
            ? 'I cannot read instructions on this server yet. You can add this from Inventory or Contacts.'
            : 'I cannot read instructions on this server yet. You can add this from the Calendar.',
      actions: [],
    };
  }
  if (input.kind === 'update') return runUpdateCommand(ctx, input, now);
  if (input.kind === 'create') return runCreateCommand(ctx, input, now);

  const reserved = await reserveCommand(ctx, input, now);
  if ('outcome' in reserved) return reserved.outcome;
  const { reservationId, meter, refunded } = reserved;
  const admin = supabaseAdmin();

  let members;
  let parsed;
  try {
    members = await loadEventDraftMembers(ctx.supabase, ctx.accountId);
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
    await releaseReservation(reservationId, ctx.accountId);
    return {
      reply:
        'I could not read that just now. Please try again, or add it from the Calendar.',
      actions: [],
    };
  }

  const drafts = actionableEventDrafts(parsed);
  if (drafts.length === 0) {
    await releaseReservation(reservationId, ctx.accountId);
    return {
      reply:
        'I could not find a visit, meeting, call or to-do in that. Try "Site visit with Ramesh tomorrow at 5 pm". This did not use a command.',
      actions: [],
      meter: refunded,
    };
  }

  const directory = await loadEventDraftDirectory(
    ctx.supabase,
    ctx.accountId,
    members
  );
  const built = drafts.map((draft, index) => ({
    id: index === 0 ? reservationId : globalThis.crypto.randomUUID(),
    draft: buildEventCommandDraft(
      draft,
      resolveEventDraft(draft, directory, { keepUnmatchedNames: true }),
      input.message,
      directory.contacts
    ),
  }));
  const [first, ...rest] = built;
  const claimed = await admin
    .from('copilot_commands')
    .update({
      command_type: first.draft.type,
      status: 'proposed',
      payload: first.draft.payload,
    })
    .eq('id', reservationId)
    .eq('account_id', ctx.accountId);
  const extra =
    !claimed.error && rest.length
      ? await admin.from('copilot_commands').insert(
          rest.map((item) => ({
            id: item.id,
            account_id: ctx.accountId,
            user_id: ctx.userId,
            group_id: reservationId,
            platform: input.platform,
            via_voice: input.viaVoice,
            command_type: item.draft.type,
            status: 'proposed',
            metered: false,
            payload: item.draft.payload,
          }))
        )
      : { error: null };
  const error = claimed.error ?? extra.error;
  if (error) {
    console.error('[copilot/commands] store failed:', error.message);
    await admin
      .from('copilot_commands')
      .update({ status: 'empty', metered: false })
      .eq('id', reservationId)
      .eq('account_id', ctx.accountId);
    return {
      reply:
        'I understood that but could not prepare it just now. Please try again in a minute.',
      actions: [],
    };
  }

  return {
    reply: `${
      built.length === 1
        ? 'Here is what I understood. Review it before I save it.'
        : `I found ${built.length} things in that. Review each one before I save it.`
    }\n${meterNote(meter)}`,
    actions: built.map((item) => buildCommandProposal(item.id, item.draft)),
    meter,
  };
}

const RECORD_NOUN: Record<RecordCommandPayload['entity'], string> = {
  property: 'listing',
  contact: 'contact',
};

function recordTable(entity: RecordCommandPayload['entity']) {
  return entity === 'contact' ? 'contacts' : 'properties';
}

export function recordChoicesReply(
  choices: RecordChoice[],
  total: number = choices.length
): string {
  const kinds = new Set(choices.map((choice) => choice.kind));
  const noun =
    kinds.size > 1 ? 'records' : kinds.has('contact') ? 'contacts' : 'listings';
  if (choices.length === 1 && total === 1) {
    const [only] = choices;
    return `The closest ${only.kind === 'contact' ? 'contact' : 'listing'} I found does not quite match what you said. Tap it if it is the one, or say its code. This did not use a command.`;
  }
  const shown =
    total > choices.length
      ? `${total} of your ${noun} match that; here are ${choices.length}. Say a little more, like the type, BHK or stage, or tap one`
      : `More than one of your ${noun} matches that. Tap the one you mean`;
  return `${shown}. A tag on a listing works as its nickname, so a unique tag finds it straight away. This did not use a command.`;
}

async function resolveUpdateEntities(
  ctx: AccountContext,
  input: CommandInput
): Promise<{ entities: EntityReference[] } | { outcome: CommandOutcome }> {
  const entities = input.entities ?? [];
  if (namesRecordExplicitly(input.message, entities)) return { entities };
  const match = await findRecordReference(ctx, input.message);
  if (match.kind === 'match') return { entities: [match.entity] };
  if (match.kind === 'choices') {
    return {
      outcome: {
        reply: recordChoicesReply(match.choices, match.total),
        actions: [],
        choices: match.choices,
      },
    };
  }
  if (
    !mentionsPropertyRecord(input.message) &&
    !mentionsContactRecord(input.message)
  ) {
    return { outcome: { reply: '', actions: [], passThrough: true } };
  }
  return {
    outcome: {
      reply:
        'I could not find a listing or contact that matches that. Say the listing code, like PROP-1018, or type # for a listing or @ for a contact and pick it. Tags on a listing work as its nickname.',
      actions: [],
    },
  };
}

async function runUpdateCommand(
  ctx: AccountContext,
  input: CommandInput,
  now: Date
): Promise<CommandOutcome> {
  const resolved = await resolveUpdateEntities(ctx, input);
  if ('outcome' in resolved) return resolved.outcome;
  const target = pickRecordTarget(resolved.entities);
  if (target.kind === 'guidance') return { reply: target.reply, actions: [] };

  const { data, error } = await ctx.supabase
    .from(recordTable(target.entity))
    .select('*')
    .eq('id', target.id)
    .eq('account_id', ctx.accountId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const row = data as Record<string, unknown> | null;
  if (!row || typeof row.updated_at !== 'string') {
    return {
      reply: `I could not find that ${RECORD_NOUN[target.entity]}. It may have been deleted.`,
      actions: [],
    };
  }

  const reserved = await reserveCommand(ctx, input, now);
  if ('outcome' in reserved) return reserved.outcome;
  const { reservationId, meter, refunded } = reserved;
  const admin = supabaseAdmin();

  let changes: Record<string, unknown>;
  try {
    const proposed = await parseRecordUpdate({
      entityType: target.entity,
      current: row,
      instruction: input.message,
    });
    changes = screenRecordChanges(
      target.entity,
      buildRecordPatch(target.entity, row, proposed)
    );
  } catch (parseError) {
    console.error(
      '[copilot/commands] update parse failed:',
      parseError instanceof Error ? parseError.message : parseError
    );
    await releaseReservation(reservationId, ctx.accountId);
    return {
      reply: `I could not read that just now. Please try again, or edit the ${RECORD_NOUN[target.entity]} directly.`,
      actions: [],
    };
  }

  const { patch, write } = completeRecordPatch(target.entity, row, changes);
  if (Object.keys(patch).length === 0) {
    await releaseReservation(reservationId, ctx.accountId);
    return {
      reply:
        target.entity === 'contact'
          ? 'I could not find a change to make. I can change a contact\'s name, email, classification, notes, budget and areas wanted, for example "Set @Suresh as a Buyer" or "Suresh\'s budget is now 2 crore". This did not use a command.'
          : 'I could not find a change to make. Say the field and the new value, for example "Change #PROP-1018 price to 1.75 crore". This did not use a command.',
      actions: [],
      meter: refunded,
    };
  }

  const payload: RecordCommandPayload = {
    entity: target.entity,
    entity_id: target.id,
    label: target.label,
    write,
    before: Object.fromEntries(
      Object.keys(write).map((field) => [field, row[field] ?? null])
    ),
    before_updated_at: row.updated_at,
    after_updated_at: null,
    transcript: input.message,
  };
  const { error: storeError } = await admin
    .from('copilot_commands')
    .update({
      command_type: recordCommandType(target.entity),
      status: 'proposed',
      payload,
      entity_type: target.entity,
      entity_id: target.id,
    })
    .eq('id', reservationId)
    .eq('account_id', ctx.accountId);
  if (storeError) {
    console.error('[copilot/commands] store failed:', storeError.message);
    await admin
      .from('copilot_commands')
      .update({ status: 'empty', metered: false })
      .eq('id', reservationId)
      .eq('account_id', ctx.accountId);
    return {
      reply:
        'I understood that but could not prepare it just now. Please try again in a minute.',
      actions: [],
    };
  }

  return {
    reply: `Here is the change I understood. Review it before I save it.\n${meterNote(meter)}`,
    actions: [buildRecordCommandProposal(reservationId, payload)],
    meter,
  };
}

async function draftCreate(message: string): Promise<CreateDraft> {
  if (createRecordEntity(message) === 'contact') {
    const parsed = await parseContactFromImageOrText(message);
    return contactCreateDraft(
      parsed.contacts?.[0],
      message,
      DEFAULT_COUNTRY_CODE
    );
  }
  return listingCreateDraft(
    await parseListingFromImageOrText(message),
    message
  );
}

async function runCreateCommand(
  ctx: AccountContext,
  input: CommandInput,
  now: Date
): Promise<CommandOutcome> {
  const reserved = await reserveCommand(ctx, input, now);
  if ('outcome' in reserved) return reserved.outcome;
  const { reservationId, meter, refunded } = reserved;
  const admin = supabaseAdmin();

  let draft: CreateDraft;
  try {
    draft = await draftCreate(input.message);
  } catch (parseError) {
    console.error(
      '[copilot/commands] create parse failed:',
      parseError instanceof Error ? parseError.message : parseError
    );
    await releaseReservation(reservationId, ctx.accountId);
    return {
      reply:
        'I could not read that just now. Please try again, or add it from Inventory or Contacts.',
      actions: [],
    };
  }
  if (draft.kind === 'missing') {
    await releaseReservation(reservationId, ctx.accountId);
    return {
      reply: missingFieldsReply(draft.entity, draft.missing),
      actions: [],
      meter: refunded,
    };
  }

  const payload: CreateCommandPayload = draft.payload;
  if (payload.entity === 'contact' && typeof payload.body.phone === 'string') {
    let owner;
    try {
      owner = await findContactByPhone(
        ctx.supabase,
        ctx.accountId,
        payload.body.phone
      );
    } catch (lookupError) {
      console.error(
        '[copilot/commands] duplicate lookup failed:',
        lookupError instanceof Error ? lookupError.message : lookupError
      );
      await releaseReservation(reservationId, ctx.accountId);
      return {
        reply:
          'I could not check that number just now. Please try again, or add it from Contacts.',
        actions: [],
      };
    }
    if (owner) {
      await releaseReservation(reservationId, ctx.accountId);
      return {
        reply: `${duplicatePhoneMessage(owner)} This did not use a command.`,
        actions: [],
        meter: refunded,
      };
    }
  }

  const { error: storeError } = await admin
    .from('copilot_commands')
    .update({
      command_type: createCommandType(payload.entity),
      status: 'proposed',
      payload,
    })
    .eq('id', reservationId)
    .eq('account_id', ctx.accountId);
  if (storeError) {
    console.error('[copilot/commands] store failed:', storeError.message);
    await admin
      .from('copilot_commands')
      .update({ status: 'empty', metered: false })
      .eq('id', reservationId)
      .eq('account_id', ctx.accountId);
    return {
      reply:
        'I understood that but could not prepare it just now. Please try again in a minute.',
      actions: [],
    };
  }

  return {
    reply: `Here is what I understood. Review it before I save it.\n${meterNote(meter)}`,
    actions: [buildCreateCommandProposal(reservationId, payload)],
    meter,
  };
}

async function loadCommand(
  ctx: AccountContext,
  request: Pick<CopilotCommandDecisionRequest, 'actionId' | 'type'>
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
  const update = isUpdateCommandType(request.type);
  const record = update || isCreateRecordCommandType(request.type);
  const contact =
    request.type === 'update_contact' || request.type === 'create_contact';
  return {
    actionId: request.actionId,
    type: request.type,
    entityId,
    status: update ? 'updated' : 'created',
    outcome: 'applied',
    replayed,
    executedAt,
    navigateTo: record
      ? entityHref(contact ? 'contact' : 'property', entityId)
      : CALENDAR_ROUTE,
    undoable: update,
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

/** A live contact of this workspace that the member may see. */
async function findLinkableContact(
  ctx: AccountContext,
  contactId: string
): Promise<{ id: string; name: string | null } | null> {
  const { data, error } = await ctx.supabase
    .from('contacts')
    .select('id, name')
    .eq('id', contactId)
    .eq('account_id', ctx.accountId)
    .eq('is_merged', false)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data as { id: string; name: string | null } | null;
}

/** Changes a calendar card before it is saved. The card stays the stored
 *  proposal: confirming still writes only what is held here. */
export async function editCopilotCommand(
  ctx: AccountContext,
  request: CopilotCommandEditRequest,
  now: Date = new Date()
): Promise<CopilotActionProposal> {
  const row = await loadCommand(ctx, request);
  const payload = readEventCommandPayload(row.payload);
  if (row.status !== 'proposed' || !payload) {
    throw new CommandError('This card can no longer be changed.', 409);
  }
  if (
    now.getTime() - new Date(row.created_at).getTime() >
    COMMAND_CONFIRM_WINDOW_MS
  ) {
    throw new CommandError('This card has expired. Ask again to redo it.', 410);
  }

  let contact: { id: string; name: string } | null = null;
  if (request.changes.contactId) {
    const found = await findLinkableContact(ctx, request.changes.contactId);
    if (!found) throw new CommandError('That contact was not found.', 404);
    contact = { id: found.id, name: found.name?.trim() || 'Unnamed contact' };
  }
  const changed = changeEventPayload(payload, request.changes, contact);
  if (!changed) throw new CommandError('Pick a date first.', 400);

  const { data, error } = await supabaseAdmin()
    .from('copilot_commands')
    .update({ payload: changed })
    .eq('id', row.id)
    .eq('account_id', ctx.accountId)
    .eq('status', 'proposed')
    .eq('updated_at', row.updated_at)
    .select('id');
  if (error) throw new Error(error.message);
  if (!data?.length) {
    throw new CommandError('This card just changed. Please try again.', 409);
  }
  return buildCommandProposal(row.id, eventCommandDraft(changed, now));
}

/** Runs an instruction that corrects a draft still waiting. The replaced
 *  draft gives its command back before the new one is counted and is
 *  cancelled once the new draft exists, so a chain of corrections costs one
 *  command. A draft that was not cancelled, because no new draft came out or
 *  the member saved it meanwhile, is counted again. */
export async function runCopilotCommandReplacing(
  ctx: AccountContext,
  input: CommandInput,
  replacedId: string,
  now: Date = new Date()
): Promise<CommandOutcome> {
  const replaced = (patch: { metered: boolean } | { status: 'cancelled' }) =>
    supabaseAdmin()
      .from('copilot_commands')
      .update(patch)
      .eq('id', replacedId)
      .eq('account_id', ctx.accountId)
      .eq('user_id', ctx.userId);
  const { data, error } = await replaced({ metered: false })
    .eq('status', 'proposed')
    .eq('metered', true)
    .select('id');
  if (error) throw new Error(error.message);
  const held = (data ?? []).length > 0;
  let outcome: CommandOutcome | null = null;
  try {
    outcome = await runCopilotCommand(ctx, input, now);
    return outcome;
  } finally {
    if (held) {
      const cancelled = outcome?.actions.length
        ? await replaced({ status: 'cancelled' })
            .eq('status', 'proposed')
            .select('id')
        : null;
      if (!cancelled?.data?.length) {
        const restored = await replaced({ metered: true });
        const failure = cancelled?.error ?? restored.error;
        if (failure) {
          console.warn('[copilot/commands] replace failed:', failure.message);
        }
      }
    }
  }
}

async function claimCommand(
  ctx: AccountContext,
  row: CommandRow
): Promise<string | null> {
  const admin = supabaseAdmin();
  const entityId = row.entity_id ?? globalThis.crypto.randomUUID();
  const { data, error } = await admin
    .from('copilot_commands')
    .update({ status: 'confirming', entity_id: entityId })
    .eq('id', row.id)
    .eq('account_id', ctx.accountId)
    .eq('status', row.status)
    .eq('updated_at', row.updated_at)
    .select('id');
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
    const replay = executionResult(
      request,
      row.entity_id,
      row.confirmed_at ?? row.updated_at,
      true
    );
    return { ...replay, undoable: replay.undoable && !row.undone_at };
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
  if (isUpdateCommandType(row.command_type)) {
    return confirmUpdateCommand(ctx, request, row, now);
  }
  if (isCreateRecordCommandType(row.command_type)) {
    return confirmCreateCommand(ctx, request, row, now);
  }
  const payload = readEventCommandPayload(row.payload);
  if (!payload) {
    throw new CommandError('This card can no longer be saved.', 409);
  }

  // The contact may have been merged, deleted or reassigned since the card was
  // made. A card picked up again after a crash may already be saved as it was.
  if (
    row.status === 'proposed' &&
    payload.contact_id &&
    !(await findLinkableContact(ctx, payload.contact_id))
  ) {
    throw new CommandError(
      'That contact is no longer available. Change the person on the card, then try again.',
      409
    );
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

async function confirmCreateCommand(
  ctx: AccountContext,
  request: CopilotCommandDecisionRequest,
  row: CommandRow,
  now: Date
): Promise<CopilotCommandExecutionResult> {
  const payload = readCreateCommandPayload(row.payload);
  if (!payload || createCommandType(payload.entity) !== row.command_type) {
    throw new CommandError('This card can no longer be saved.', 409);
  }
  const entityId = await claimCommand(ctx, row);
  if (!entityId) {
    throw new CommandError('This is already being saved.', 409);
  }

  const admin = supabaseAdmin();
  const release = () =>
    admin
      .from('copilot_commands')
      .update({ status: 'proposed' })
      .eq('id', row.id)
      .eq('account_id', ctx.accountId)
      .eq('status', 'confirming');

  const { data: existing, error: existingError } = await ctx.supabase
    .from(recordTable(payload.entity))
    .select('id')
    .eq('id', entityId)
    .eq('account_id', ctx.accountId)
    .maybeSingle();
  if (existingError) {
    await release();
    throw new Error(existingError.message);
  }

  if (!existing) {
    let response: Response;
    try {
      response =
        payload.entity === 'contact'
          ? await createContact(ctx, payload.body, { id: entityId })
          : await createProperty(ctx, payload.body, { id: entityId });
    } catch (saveError) {
      await release();
      throw saveError;
    }
    if (!response.ok) {
      await release();
      const body = (await response.json().catch(() => null)) as {
        error?: unknown;
      } | null;
      throw new CommandError(
        typeof body?.error === 'string'
          ? body.error
          : `Could not save this. Please try again, or add the ${RECORD_NOUN[payload.entity]} directly.`,
        response.status >= 400 ? response.status : 500
      );
    }
  }

  const confirmedAt = now.toISOString();
  const { error: confirmError } = await admin
    .from('copilot_commands')
    .update({
      status: 'confirmed',
      entity_type: payload.entity,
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

async function explainRefusedWrite(
  ctx: AccountContext,
  payload: RecordCommandPayload,
  expectedUpdatedAt: string,
  changedMessage: string
): Promise<CommandError> {
  const noun = RECORD_NOUN[payload.entity];
  const { data } = await ctx.supabase
    .from(recordTable(payload.entity))
    .select('updated_at')
    .eq('id', payload.entity_id)
    .eq('account_id', ctx.accountId)
    .maybeSingle();
  const current = data as { updated_at?: string } | null;
  if (!current) {
    return new CommandError(`This ${noun} no longer exists.`, 404);
  }
  if (current.updated_at === expectedUpdatedAt) {
    return new CommandError(
      `You cannot edit this ${noun}. Ask the member it is assigned to, or a manager.`,
      403
    );
  }
  return new CommandError(changedMessage, 409);
}

async function confirmUpdateCommand(
  ctx: AccountContext,
  request: CopilotCommandDecisionRequest,
  row: CommandRow,
  now: Date
): Promise<CopilotCommandExecutionResult> {
  const payload = readRecordCommandPayload(row.payload);
  if (!payload || row.entity_id !== payload.entity_id) {
    throw new CommandError('This card can no longer be saved.', 409);
  }
  const claimed = await claimCommand(ctx, row);
  if (!claimed) {
    throw new CommandError('This is already being saved.', 409);
  }

  const admin = supabaseAdmin();
  const release = () =>
    admin
      .from('copilot_commands')
      .update({ status: 'proposed' })
      .eq('id', row.id)
      .eq('account_id', ctx.accountId)
      .eq('status', 'confirming');

  const { data, error } = await ctx.supabase
    .from(recordTable(payload.entity))
    .update(payload.write)
    .eq('id', payload.entity_id)
    .eq('account_id', ctx.accountId)
    .eq('updated_at', payload.before_updated_at)
    .select('updated_at');
  if (error) {
    await release();
    console.error('[copilot/commands] update failed:', error.code);
    throw new CommandError(
      `Could not save this. Please try again, or edit the ${RECORD_NOUN[payload.entity]} directly.`,
      error.code === '42501' ? 403 : 500
    );
  }
  const updated = (data ?? []) as { updated_at: string }[];
  if (updated.length === 0) {
    await release();
    throw await explainRefusedWrite(
      ctx,
      payload,
      payload.before_updated_at,
      `This ${RECORD_NOUN[payload.entity]} changed after I read it. Ask again so I start from its latest values.`
    );
  }

  const confirmedAt = now.toISOString();
  const { error: confirmError } = await admin
    .from('copilot_commands')
    .update({
      status: 'confirmed',
      confirmed_at: confirmedAt,
      payload: { ...payload, after_updated_at: updated[0].updated_at },
    })
    .eq('id', row.id)
    .eq('account_id', ctx.accountId);
  if (confirmError) {
    console.error(
      '[copilot/commands] confirm mark failed:',
      confirmError.message
    );
  }
  return {
    ...executionResult(request, payload.entity_id, confirmedAt, false),
    undoable: !confirmError,
  };
}

async function holdsValues(
  ctx: AccountContext,
  payload: RecordCommandPayload,
  values: Record<string, unknown>
): Promise<boolean> {
  const { data, error } = await ctx.supabase
    .from(recordTable(payload.entity))
    .select('*')
    .eq('id', payload.entity_id)
    .eq('account_id', ctx.accountId)
    .maybeSingle();
  if (error || !data) return false;
  const current = data as Record<string, unknown>;
  return Object.entries(values).every(
    ([field, value]) =>
      JSON.stringify(current[field] ?? null) === JSON.stringify(value ?? null)
  );
}

async function markUndone(
  ctx: AccountContext,
  commandId: string,
  undoneAt: string
): Promise<void> {
  const { error } = await supabaseAdmin()
    .from('copilot_commands')
    .update({ undone_at: undoneAt })
    .eq('id', commandId)
    .eq('account_id', ctx.accountId)
    .is('undone_at', null);
  if (error) {
    console.error('[copilot/commands] undo mark failed:', error.message);
  }
}

export async function undoCopilotCommand(
  ctx: AccountContext,
  request: CopilotCommandUndoRequest,
  now: Date = new Date()
): Promise<CopilotCommandUndoResult> {
  const row = await loadCommand(ctx, request);
  const payload = readRecordCommandPayload(row.payload);
  if (
    !isUpdateCommandType(row.command_type) ||
    row.status !== 'confirmed' ||
    !payload?.after_updated_at ||
    row.entity_id !== payload.entity_id
  ) {
    throw new CommandError('Only a saved change can be undone.', 409);
  }
  const result: CopilotCommandUndoResult = {
    actionId: request.actionId,
    type: request.type,
    entityId: payload.entity_id,
    status: 'undone',
    replayed: false,
    undoneAt: row.undone_at ?? now.toISOString(),
    navigateTo: entityHref(payload.entity, payload.entity_id),
  };
  if (row.undone_at) return { ...result, replayed: true };
  if (
    now.getTime() - new Date(row.confirmed_at ?? row.updated_at).getTime() >
    COMMAND_CONFIRM_WINDOW_MS
  ) {
    throw new CommandError(
      `Undo is available for 24 hours. Edit the ${RECORD_NOUN[payload.entity]} directly instead.`,
      410
    );
  }

  const { data, error } = await ctx.supabase
    .from(recordTable(payload.entity))
    .update(payload.before)
    .eq('id', payload.entity_id)
    .eq('account_id', ctx.accountId)
    .eq('updated_at', payload.after_updated_at)
    .select('updated_at');
  if (error) {
    console.error('[copilot/commands] undo failed:', error.code);
    throw new CommandError(
      'Could not undo this. Please try again.',
      error.code === '42501' ? 403 : 500
    );
  }
  if (!data || data.length === 0) {
    const settled = await loadCommand(ctx, request);
    if (settled.undone_at) {
      return { ...result, undoneAt: settled.undone_at, replayed: true };
    }
    if (await holdsValues(ctx, payload, payload.before)) {
      await markUndone(ctx, row.id, result.undoneAt);
      return { ...result, replayed: true };
    }
    throw await explainRefusedWrite(
      ctx,
      payload,
      payload.after_updated_at,
      `This ${RECORD_NOUN[payload.entity]} was edited after your change, so I left it as it is. Open it to change it by hand.`
    );
  }

  await markUndone(ctx, row.id, result.undoneAt);
  return result;
}
