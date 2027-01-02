// ------------------------------------------------------------------
// Copilot API client — the same three endpoints the web helper uses
// (chat, feedback, support tickets), spoken over apiFetch's bearer
// transport. The app always identifies itself as platform 'mobile',
// so every answer carries a coverage verdict the sheet turns into an
// affordance: start a tour, open the desktop web, or ask the support
// team.
// ------------------------------------------------------------------

import { apiFetch } from './api';
import type {
  CopilotCommandField,
  CopilotCommandMeter,
  CopilotCommandType,
  CopilotEventCard,
  CopilotEventCardChanges,
  CopilotUpdateCommandType,
} from '@shared/lib/copilot/commands';
import type { CopilotVoiceTranscript } from '@shared/lib/copilot/voice-quality';
import type { RecordChoice } from '@shared/lib/copilot/record-reference';
import { readShareContactIds } from '@shared/lib/inventory/share-prefill';
import type {
  CopilotEntityReference,
  CopilotEntitySuggestion,
  CopilotEntitySymbol,
} from './copilot-entities';

export interface CopilotTurn {
  role: 'user' | 'assistant';
  text: string;
}

export type CopilotCoverage = 'full' | 'web_only' | 'partial' | 'none';

interface CopilotActionBase {
  id: string;
  title: string;
  description: string;
  confirmLabel: string;
}

export type CopilotActionProposal =
  | (CopilotActionBase & {
      type: 'complete_event';
      entity: CopilotEntityReference & { kind: 'event' };
    })
  | (CopilotActionBase & {
      type: 'share_property';
      entity: CopilotEntityReference & { kind: 'property' };
      navigateTo: string;
    })
  | (CopilotActionBase & {
      type: CopilotCommandType;
      fields: CopilotCommandField[];
      event?: CopilotEventCard;
    });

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

export interface CopilotCommandUndoResult {
  actionId: string;
  type: CopilotUpdateCommandType;
  entityId: string;
  status: 'undone';
  replayed: boolean;
  undoneAt: string;
  navigateTo: string;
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

export interface CopilotAnswer {
  reply: string;
  tourId?: string;
  navigateTo?: string;
  unsupported?: boolean;
  cached?: boolean;
  cacheId?: string;
  coverage?: CopilotCoverage;
  webUrl?: string;
  action?: CopilotActionProposal;
  actions?: CopilotActionProposal[];
  commandMeter?: CopilotCommandMeter;
  links?: CopilotNavigationLink[];
  choices?: CopilotRecordChoice[];
}

export type CopilotRecordChoice = RecordChoice;

export interface CopilotNavigationLink {
  label: string;
  subtitle?: string;
  navigateTo?: string;
  appUrl?: string;
}

/**
 * The engine reasons in web routes (its knowledge and navigateTo
 * allowlist are the dashboard's), so app pathnames that differ are
 * translated before they travel.
 */
const WEB_PATHNAME: Record<string, string> = {
  '/': '/inbox',
  '/properties': '/inventory',
  '/properties-map': '/inventory',
  '/deals': '/pipelines',
  '/deal-edit': '/pipelines',
  '/favourites': '/dashboard',
  '/more': '/dashboard',
  '/broadcast-new': '/broadcasts',
  '/appointment-new': '/calendar',
};

export function webPathnameFor(pathname: string): string {
  if (WEB_PATHNAME[pathname]) return WEB_PATHNAME[pathname];
  if (pathname.startsWith('/conversation')) return '/inbox';
  if (pathname.startsWith('/contact/')) return '/contacts';
  if (pathname.startsWith('/property')) return '/inventory';
  if (pathname.startsWith('/broadcast/')) return '/broadcasts';
  return pathname;
}

/** Web routes the app can open natively (the reverse map). A route
 *  missing here renders as a desktop-web link instead. */
const APP_HREF: Record<string, string> = {
  '/dashboard': '/(app)/dashboard',
  '/inbox': '/(app)/(tabs)',
  '/contacts': '/(app)/(tabs)/contacts',
  '/inventory': '/(app)/(tabs)/properties',
  '/broadcasts': '/(app)/broadcasts',
  '/calendar': '/(app)/(tabs)/calendar',
  '/pipelines': '/(app)/deals',
  '/deals': '/(app)/deals',
  '/journey': '/(app)/journey',
  '/today': '/(app)/focus',
  '/focus': '/(app)/focus',
  '/radar': '/(app)/radar',
  '/pulse': '/(app)/pulse',
  '/gaps': '/(app)/gaps',
  '/agents': '/(app)/agents',
  '/automations': '/(app)/automations',
};

export function appHrefForWebRoute(route: string | undefined): string | null {
  if (route?.startsWith('/inventory?')) {
    const params = new URLSearchParams(route.split('?')[1]);
    const sharePropertyId = params.get('sharePropertyId');
    if (sharePropertyId) {
      if (params.get('shareAudience') === '1') {
        return `/(app)/property/${encodeURIComponent(sharePropertyId)}?audience=1`;
      }
      const actionId = params.get('copilotAction') ?? '1';
      const shareContacts = readShareContactIds(params.get('shareContactIds'));
      return `/(app)/property/${encodeURIComponent(
        sharePropertyId
      )}?share=${encodeURIComponent(actionId)}${
        shareContacts.length ? `&shareContacts=${shareContacts.join(',')}` : ''
      }`;
    }
    const propertyId = params.get('propertyId');
    if (propertyId) return `/(app)/property/${encodeURIComponent(propertyId)}`;
    const listParams = ['search', 'list'].flatMap((key) => {
      const value = params.get(key);
      return value ? [`${key}=${encodeURIComponent(value)}`] : [];
    });
    if (listParams.length) {
      return `/(app)/(tabs)/properties?${listParams.join('&')}`;
    }
  }
  if (route?.startsWith('/contacts?')) {
    const params = new URLSearchParams(route.split('?')[1]);
    const contactId = params.get('contactId');
    if (contactId) return `/(app)/contact/${encodeURIComponent(contactId)}`;
    const listParams = [
      ['search', params.get('search')],
      ['classification', params.get('classification')],
      ['list', params.get('list')],
      ['budgetMin', params.get('budget_min')],
      ['budgetMax', params.get('budget_max')],
    ].filter((entry): entry is [string, string] => !!entry[1]);
    if (listParams.length) {
      return `/(app)/(tabs)/contacts?${listParams
        .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
        .join('&')}`;
    }
  }
  if (route?.startsWith('/inbox?')) {
    const params = new URLSearchParams(route.split('?')[1]);
    const conversationId = params.get('c');
    if (conversationId) {
      const draft = params.get('draft');
      return `/(app)/conversation/${encodeURIComponent(conversationId)}${
        draft ? `?draftText=${encodeURIComponent(draft)}` : ''
      }`;
    }
  }
  if (route?.startsWith('/calendar?')) {
    const eventId = new URLSearchParams(route.split('?')[1]).get('eventId');
    if (eventId) {
      return `/(app)/(tabs)/calendar?eventId=${encodeURIComponent(eventId)}`;
    }
  }
  if (route?.startsWith('/broadcasts?')) {
    const params = new URLSearchParams(route.split('?')[1]);
    if (params.get('tab') === 'greetings') {
      const greeting = params.get('greeting');
      const ask = params.get('copilotAction');
      return `/(app)/greetings${
        greeting && ask
          ? `?greeting=${encodeURIComponent(greeting)}&ask=${encodeURIComponent(ask)}`
          : ''
      }`;
    }
  }
  const broadcastId = route?.match(/^\/broadcasts\/([^/?]+)$/)?.[1];
  if (broadcastId) return `/(app)/broadcast/${broadcastId}`;
  return (route && APP_HREF[route]) || null;
}

export async function executeCopilotAction(
  action: Extract<CopilotActionProposal, { type: 'complete_event' }>
): Promise<CopilotActionExecutionResult> {
  const response = await apiFetch<{ data: CopilotActionExecutionResult }>(
    '/api/copilot/actions',
    {
      method: 'POST',
      body: JSON.stringify({
        actionId: action.id,
        type: action.type,
        entityId: action.entity.id,
        platform: 'mobile',
      }),
    }
  );
  return response.data;
}

export async function fetchCommandsEnabled(): Promise<boolean> {
  const response = await apiFetch<{ data: { commandsEnabled: boolean } }>(
    '/api/copilot/actions'
  );
  return response.data.commandsEnabled === true;
}

export async function fetchLiveEnabled(): Promise<boolean> {
  const response = await apiFetch<{ data: { liveEnabled?: boolean } }>(
    '/api/copilot/actions'
  );
  return response.data.liveEnabled === true;
}

export async function decideCopilotCommand(
  action: Extract<CopilotActionProposal, { type: CopilotCommandType }>,
  decision: 'confirm' | 'cancel'
): Promise<CopilotCommandExecutionResult | null> {
  const response = await apiFetch<{ data: CopilotCommandExecutionResult }>(
    '/api/copilot/actions',
    {
      method: 'POST',
      body: JSON.stringify({
        actionId: action.id,
        type: action.type,
        platform: 'mobile',
        decision,
      }),
    }
  );
  return decision === 'confirm' ? response.data : null;
}

/** Changes a calendar card before it is confirmed. Saves no record. */
export async function editCopilotCommand(
  action: { id: string; type: CopilotCommandType },
  changes: CopilotEventCardChanges
): Promise<CopilotActionProposal> {
  const response = await apiFetch<{ data: CopilotActionProposal }>(
    '/api/copilot/actions',
    {
      method: 'PATCH',
      body: JSON.stringify({
        actionId: action.id,
        type: action.type,
        platform: 'mobile',
        changes,
      }),
    }
  );
  return response.data;
}

export async function undoCopilotCommand(action: {
  id: string;
  type: CopilotUpdateCommandType;
}): Promise<CopilotCommandUndoResult> {
  const response = await apiFetch<{ data: CopilotCommandUndoResult }>(
    '/api/copilot/actions/undo',
    {
      method: 'POST',
      body: JSON.stringify({
        actionId: action.id,
        type: action.type,
        platform: 'mobile',
      }),
    }
  );
  return response.data;
}

export function splitCopilotActions(
  answer: CopilotAnswer
): CopilotActionProposal[] {
  return answer.action ? [answer.action] : (answer.actions ?? []);
}

export async function askCopilot(args: {
  message: string;
  pathname: string;
  history: CopilotTurn[];
  entities?: CopilotEntityReference[];
  viaVoice?: boolean;
}): Promise<CopilotAnswer> {
  return apiFetch<CopilotAnswer>('/api/copilot', {
    method: 'POST',
    body: JSON.stringify({
      message: args.message,
      pathname: webPathnameFor(args.pathname),
      history: args.history.slice(-6),
      platform: 'mobile',
      entities: args.entities ?? [],
      commands: true,
      viaVoice: args.viaVoice === true,
    }),
  });
}

export async function transcribeCopilotAudio(audio: {
  base64: string;
  mimeType: string;
}): Promise<Partial<CopilotVoiceTranscript> & { transcript: string }> {
  const response = await apiFetch<{
    data: Partial<CopilotVoiceTranscript> & { transcript: string };
  }>('/api/copilot/transcribe', {
    method: 'POST',
    body: JSON.stringify({ audio, platform: 'mobile' }),
  });
  return response.data;
}

export async function searchCopilotEntities(
  symbol: CopilotEntitySymbol,
  query: string
): Promise<CopilotEntitySuggestion[]> {
  const params = new URLSearchParams({ symbol, q: query });
  const response = await apiFetch<{ data: CopilotEntitySuggestion[] }>(
    `/api/copilot/entities?${params}`
  );
  return response.data;
}

/** Adoption beacon — tours run entirely on-device, so without this a
 *  tour start would be invisible to the usage rollup. */
export function trackCopilotTour(
  event: 'tour_start' | 'tour_complete',
  tourId: string
): void {
  void apiFetch('/api/copilot/track', {
    method: 'POST',
    body: JSON.stringify({ event, tourId, platform: 'mobile' }),
  }).catch(() => {});
}

/** Fire-and-forget 👍/👎 — feedback must never interrupt the chat. */
export function sendCopilotFeedback(
  cacheId: string,
  vote: 'up' | 'down'
): void {
  void apiFetch('/api/copilot/feedback', {
    method: 'POST',
    body: JSON.stringify({ cacheId, vote }),
  }).catch(() => {});
}

export async function createSupportTicket(args: {
  question: string;
  helperReply?: string;
  coverage?: CopilotCoverage;
  pathname: string;
  channel: 'whatsapp' | 'email';
  destination: string;
}): Promise<{ id: string; reference: string }> {
  return apiFetch<{ id: string; reference: string }>(
    '/api/copilot/support-ticket',
    {
      method: 'POST',
      body: JSON.stringify({
        question: args.question,
        helper_reply: args.helperReply,
        coverage: args.coverage,
        platform: 'mobile',
        pathname: webPathnameFor(args.pathname),
        channel: args.channel,
        destination: args.destination,
      }),
    }
  );
}
