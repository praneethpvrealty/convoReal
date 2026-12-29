import {
  isCommandType,
  isUpdateCommandType,
  type CopilotCommandField,
  type CopilotCommandType,
  type CopilotEventCard,
  type CopilotEventCardChanges,
  type CopilotUpdateCommandType,
} from './commands';
import type { EntityReference } from './entities';

export type CopilotActionType = 'complete_event' | 'share_property';
export type CopilotActionPlatform = 'web' | 'mobile';
export const COPILOT_APPOINTMENT_COMPLETED_EVENT =
  'copilot:appointment-completed';
export const COPILOT_COMMAND_SAVED_EVENT = 'copilot:command-saved';

interface CopilotActionBase {
  id: string;
  title: string;
  description: string;
  confirmLabel: string;
}

export type CopilotActionProposal =
  | (CopilotActionBase & {
      type: 'complete_event';
      entity: EntityReference & { kind: 'event' };
    })
  | (CopilotActionBase & {
      type: 'share_property';
      entity: EntityReference & { kind: 'property' };
      navigateTo: string;
    })
  | (CopilotActionBase & {
      type: CopilotCommandType;
      fields: CopilotCommandField[];
      event?: CopilotEventCard;
    });

export type CopilotActionResolution =
  | {
      kind: 'proposal';
      type: CopilotActionType;
      entity: EntityReference;
    }
  | { kind: 'guidance'; reply: string };

export interface CopilotActionExecutionRequest {
  actionId: string;
  type: 'complete_event';
  entityId: string;
  platform: CopilotActionPlatform;
}

export interface CopilotActionExecutionResult {
  actionId: string;
  type: 'complete_event';
  entityId: string;
  status: 'completed';
  outcome: 'applied' | 'already_completed';
  replayed: boolean;
  executedAt: string;
}

export interface CopilotCommandDecisionRequest {
  actionId: string;
  type: CopilotCommandType;
  platform: CopilotActionPlatform;
  decision: 'confirm' | 'cancel';
}

export interface CopilotCommandEditRequest {
  actionId: string;
  type: 'create_event' | 'create_task';
  platform: CopilotActionPlatform;
  changes: CopilotEventCardChanges;
}

export interface CopilotCommandExecutionResult {
  actionId: string;
  type: CopilotCommandType;
  entityId: string;
  status: 'created' | 'updated';
  outcome: 'applied';
  replayed: boolean;
  executedAt: string;
  navigateTo: string;
  undoable: boolean;
}

export interface CopilotCommandUndoRequest {
  actionId: string;
  type: CopilotUpdateCommandType;
  platform: CopilotActionPlatform;
}

export interface CopilotCommandUndoResult {
  actionId: string;
  type: CopilotUpdateCommandType;
  entityId: string;
  status: 'undone';
  replayed: boolean;
  undoneAt: string;
  navigateTo: string;
}

export interface CopilotCommandCancelResult {
  actionId: string;
  type: CopilotCommandType;
  status: 'cancelled';
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

function isInstructionalQuestion(message: string): boolean {
  return /\b(?:how\s+(?:do|can|should)\s+i|how\s+to|show\s+me\s+how)\b/i.test(
    message
  );
}

function requestsCompletion(message: string): boolean {
  if (isInstructionalQuestion(message)) return false;
  return (
    /^\s*(?:\d+\s*[.)-]\s*)?(?:please\s+)?(?:mark|set)\b[\s\S]{0,240}\b(?:complete|completed|done|finished)\b/i.test(
      message
    ) ||
    /^\s*(?:\d+\s*[.)-]\s*)?(?:please\s+)?(?:complete|finish)\b/i.test(
      message
    ) ||
    /\b(?:can|could|would)\s+you\s+(?:please\s+)?(?:complete|finish)\b/i.test(
      message
    ) ||
    /\b(?:can|could|would)\s+you\s+(?:please\s+)?(?:mark|set)\b[\s\S]{0,240}\b(?:complete|completed|done|finished)\b/i.test(
      message
    ) ||
    /\bi\s+(?:want|need|would\s+like)\s+to\s+(?:complete|finish)\b/i.test(
      message
    ) ||
    /\bi\s+(?:want|need|would\s+like)\s+to\s+(?:mark|set)\b[\s\S]{0,240}\b(?:complete|completed|done|finished)\b/i.test(
      message
    )
  );
}

function namesExistingEventTarget(message: string): boolean {
  const unsupportedSuffix =
    '(?!\\s+(?:reminder|setup|settings|configuration)\\b)';
  const target =
    '(?:(?:the|this|that|my)\\s+)?(?:calendar\\s+)?(?:event|appointment|visit)s?\\b';
  return (
    new RegExp(
      `\\b(?:complete|finish)\\s+${target}${unsupportedSuffix}`,
      'i'
    ).test(message) ||
    new RegExp(
      `\\b(?:mark|set)\\s+${target}${unsupportedSuffix}[\\s\\S]{0,120}\\b(?:complete|completed|done|finished)\\b`,
      'i'
    ).test(message)
  );
}

function referencesSelectedEventTarget(message: string): boolean {
  return (
    /\b(?:complete|finish)\s+(?:the\s+)?&/i.test(message) ||
    /\b(?:mark|set)\s+(?:the\s+)?&[\s\S]{0,240}\b(?:complete|completed|done|finished)\b/i.test(
      message
    )
  );
}

export function requestsShare(message: string): boolean {
  const directShare =
    /^\s*(?:\d+\s*[.)-]\s*)?(?:please\s+)?(?:open\s*(?:\/|and)\s*)?(?:share|send|forward)\b/i.test(
      message
    );
  return (
    !isInstructionalQuestion(message) &&
    (directShare ||
      /\b(?:can|could|would)\s+you\s+(?:please\s+)?(?:share|send|forward)\b/i.test(
        message
      ) ||
      /\bi\s+(?:want|need|would\s+like)\s+to\s+(?:share|send|forward)\b/i.test(
        message
      ))
  );
}

function oneEntity(
  entities: EntityReference[],
  kind: EntityReference['kind'],
  missingReply: string,
  multipleReply: string
): CopilotActionResolution {
  const matches = entities.filter((entity) => entity.kind === kind);
  if (matches.length === 0) return { kind: 'guidance', reply: missingReply };
  if (matches.length > 1) return { kind: 'guidance', reply: multipleReply };
  return {
    kind: 'proposal',
    type: kind === 'event' ? 'complete_event' : 'share_property',
    entity: matches[0],
  };
}

export function resolveCopilotAction(
  message: string,
  entities: EntityReference[]
): CopilotActionResolution | null {
  const requestedCompletion = requestsCompletion(message);
  const hasSelectedProperty = entities.some(
    (entity) => entity.kind === 'property'
  );
  const hasSelectedEvent = entities.some((entity) => entity.kind === 'event');
  const namesProperty = /\b(?:property|properties|listing|listings)\b/i.test(
    message
  );
  const complete =
    requestedCompletion &&
    (referencesSelectedEventTarget(message) ||
      namesExistingEventTarget(message));
  const share =
    requestsShare(message) &&
    (hasSelectedProperty || (namesProperty && !hasSelectedEvent));
  if (!complete && !share) return null;
  if (complete && share) {
    return {
      kind: 'guidance',
      reply:
        'I can prepare one confirmed action at a time. First complete the calendar event, then ask me to share the property.',
    };
  }
  if (complete) {
    return oneEntity(
      entities,
      'event',
      'Select one calendar event with &, then ask me to mark it completed.',
      'Choose one calendar event at a time so I do not complete the wrong one.'
    );
  }
  return oneEntity(
    entities,
    'property',
    'Select one property with #, then ask me to share it.',
    'Choose one property at a time so I open the right share flow.'
  );
}

export function buildCopilotActionProposal(
  resolution: Extract<CopilotActionResolution, { kind: 'proposal' }>,
  actionId: string
): CopilotActionProposal {
  if (resolution.type === 'complete_event') {
    return {
      id: actionId,
      type: 'complete_event',
      entity: { ...resolution.entity, kind: 'event' },
      title: `Mark &${resolution.entity.label} completed?`,
      description:
        'This changes the calendar status and stops pending reminders for this event.',
      confirmLabel: 'Mark completed',
    };
  }
  return {
    id: actionId,
    type: 'share_property',
    entity: { ...resolution.entity, kind: 'property' },
    title: `Share #${resolution.entity.label}?`,
    description:
      'I will open the share flow. No message is sent until you choose recipients and confirm it there.',
    confirmLabel: 'Continue to share',
    navigateTo: `/inventory?sharePropertyId=${encodeURIComponent(
      resolution.entity.id
    )}&copilotAction=${encodeURIComponent(actionId)}`,
  };
}

export function readCopilotActionExecutionRequest(
  raw: unknown
): CopilotActionExecutionRequest | { error: string } {
  const body = (raw ?? {}) as {
    actionId?: unknown;
    type?: unknown;
    entityId?: unknown;
    platform?: unknown;
  };
  if (!isUuid(body.actionId) || !isUuid(body.entityId)) {
    return { error: 'actionId and entityId must be valid UUIDs' };
  }
  if (body.type !== 'complete_event') {
    return { error: 'Unsupported Copilot action' };
  }
  if (body.platform !== 'web' && body.platform !== 'mobile') {
    return { error: 'platform must be web or mobile' };
  }
  return {
    actionId: body.actionId,
    type: body.type,
    entityId: body.entityId,
    platform: body.platform,
  };
}

export function readCopilotCommandDecisionRequest(
  raw: unknown
): CopilotCommandDecisionRequest | { error: string } | null {
  const body = (raw ?? {}) as {
    actionId?: unknown;
    type?: unknown;
    platform?: unknown;
    decision?: unknown;
  };
  if (!isCommandType(body.type)) return null;
  if (!isUuid(body.actionId)) {
    return { error: 'actionId must be a valid UUID' };
  }
  if (body.platform !== 'web' && body.platform !== 'mobile') {
    return { error: 'platform must be web or mobile' };
  }
  if (body.decision !== 'confirm' && body.decision !== 'cancel') {
    return { error: 'decision must be confirm or cancel' };
  }
  return {
    actionId: body.actionId,
    type: body.type,
    platform: body.platform,
    decision: body.decision,
  };
}

function readCardText(value: unknown, max: number): string | null | undefined {
  if (value === null) return null;
  if (typeof value !== 'string') return undefined;
  const text = value.replace(/\s+/g, ' ').trim();
  return text.length <= max ? text || null : undefined;
}

function isCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^20\d{2}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const date = new Date(`${value}T00:00:00Z`);
  return !isNaN(+date) && date.toISOString().slice(0, 10) === value;
}

export function readCopilotCommandEditRequest(
  raw: unknown
): CopilotCommandEditRequest | { error: string } {
  const body = (raw ?? {}) as {
    actionId?: unknown;
    type?: unknown;
    platform?: unknown;
    changes?: unknown;
  };
  if (body.type !== 'create_event' && body.type !== 'create_task') {
    return { error: 'Only a calendar card can be changed' };
  }
  if (!isUuid(body.actionId)) {
    return { error: 'actionId must be a valid UUID' };
  }
  if (body.platform !== 'web' && body.platform !== 'mobile') {
    return { error: 'platform must be web or mobile' };
  }
  const asked = (
    body.changes && typeof body.changes === 'object' ? body.changes : {}
  ) as Record<string, unknown>;
  const changes: CopilotEventCardChanges = {};
  if (asked.title !== undefined) {
    const title = readCardText(asked.title, 160);
    if (!title) return { error: 'Enter a title of up to 160 characters' };
    changes.title = title;
  }
  if (asked.date !== undefined) {
    if (!isCalendarDate(asked.date)) return { error: 'Pick a valid date' };
    changes.date = asked.date;
  }
  if (asked.time !== undefined) {
    if (
      typeof asked.time !== 'string' ||
      !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(asked.time)
    ) {
      return { error: 'Pick a valid time' };
    }
    changes.time = asked.time;
  }
  if (asked.contactId !== undefined) {
    if (asked.contactId !== null && !isUuid(asked.contactId)) {
      return { error: 'contactId must be a valid UUID' };
    }
    changes.contactId = asked.contactId;
  }
  if (asked.location !== undefined) {
    const location = readCardText(asked.location, 120);
    if (location === undefined) {
      return { error: 'Enter a place of up to 120 characters' };
    }
    changes.location = location;
  }
  if (Object.keys(changes).length === 0) return { error: 'Nothing to change' };
  return {
    actionId: body.actionId,
    type: body.type,
    platform: body.platform,
    changes,
  };
}

export function readCopilotCommandUndoRequest(
  raw: unknown
): CopilotCommandUndoRequest | { error: string } {
  const body = (raw ?? {}) as {
    actionId?: unknown;
    type?: unknown;
    platform?: unknown;
  };
  if (!isUpdateCommandType(body.type)) {
    return { error: 'Only a record update can be undone' };
  }
  if (!isUuid(body.actionId)) {
    return { error: 'actionId must be a valid UUID' };
  }
  if (body.platform !== 'web' && body.platform !== 'mobile') {
    return { error: 'platform must be web or mobile' };
  }
  return { actionId: body.actionId, type: body.type, platform: body.platform };
}
