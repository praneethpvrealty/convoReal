import { LIVE_COMMAND_CARD } from './command-card';
import { LIVE_NOTE_CARD } from './note';
import {
  createLiveEventReader,
  type LiveEvent,
  type LivePicked,
  type LiveScreenGroup,
} from './protocol';

export interface LiveTurnRequest {
  message: string;
  pathname: string;
  history: Array<{ role: 'user' | 'assistant'; text: string }>;
  platform: 'web' | 'mobile';
  viaVoice: boolean;
  screen?: LiveScreenGroup[];
  /** The row the member tapped when the last result asked which one. */
  picked?: LivePicked;
  /** The record whose own screen the member is on. */
  open?: LivePicked;
  /** The draft waiting on the last card, which a correction replaces. */
  draft?: string;
}

const RECORD_ID =
  '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const OPEN_SCREEN: Array<{ path: RegExp; entity: string }> = [
  {
    path: new RegExp(`^/property/(${RECORD_ID})/?$`, 'i'),
    entity: 'properties',
  },
  { path: new RegExp(`^/contact/(${RECORD_ID})/?$`, 'i'), entity: 'contacts' },
  {
    path: new RegExp(`^/broadcasts?/(${RECORD_ID})/?$`, 'i'),
    entity: 'broadcasts',
  },
];
const OPEN_PARAM: Array<{ path: string; param: string; entity: string }> = [
  { path: '/inventory', param: 'propertyId', entity: 'properties' },
  { path: '/contacts', param: 'contactId', entity: 'contacts' },
];

/** The record open on screen, so "this" has a meaning. */
export function liveOpenRecord(
  pathname: string,
  search = ''
): LivePicked | null {
  for (const { path, entity } of OPEN_SCREEN) {
    const match = path.exec(pathname);
    if (match) return { entity, id: match[1] };
  }
  const query = search.replace(/^\?/, '');
  for (const { path, param, entity } of OPEN_PARAM) {
    if (pathname !== path) continue;
    const pair = query
      .split('&')
      .map((part) => part.split('='))
      .find(([name]) => name === param);
    const id = pair?.[1] ?? '';
    if (new RegExp(`^${RECORD_ID}$`, 'i').test(id)) return { entity, id };
  }
  return null;
}

interface LiveResponse {
  ok: boolean;
  status: number;
  body?: {
    getReader: () => {
      read: () => Promise<{ done: boolean; value?: Uint8Array }>;
    };
  } | null;
  text: () => Promise<string>;
}

export type LauncherTarget = 'live' | 'helper';

export function launcherTarget({
  liveEnabled,
  tourOnLauncher = false,
}: {
  liveEnabled: boolean;
  tourOnLauncher?: boolean;
}): LauncherTarget {
  return liveEnabled && !tourOnLauncher ? 'live' : 'helper';
}

export const LIVE_BUSY_MESSAGE =
  'You are asking very fast. Give me a minute and try again.';
export const LIVE_FAILED_MESSAGE = 'That did not work. Please try again.';

export async function streamLiveTurn(
  post: (body: string) => Promise<LiveResponse>,
  request: LiveTurnRequest,
  onEvent: (event: LiveEvent) => void
): Promise<void> {
  let finished = false;
  const deliver = (event: LiveEvent) => {
    if (finished) return;
    if (event.type === 'done') finished = true;
    onEvent(event);
  };
  const fail = (message: string) => {
    deliver({ type: 'error', message });
    deliver({ type: 'done' });
  };

  const response = await post(
    JSON.stringify({
      ...request,
      commands: true,
      cards: [LIVE_COMMAND_CARD, LIVE_NOTE_CARD],
      history: request.history.slice(-6),
    })
  );
  if (response.status === 429) return fail(LIVE_BUSY_MESSAGE);
  if (!response.ok) return fail(LIVE_FAILED_MESSAGE);

  const reader = createLiveEventReader(deliver);
  const stream = response.body?.getReader();
  if (stream) {
    const decoder = new TextDecoder();
    for (;;) {
      const { done, value } = await stream.read();
      if (done) break;
      if (value) reader.push(decoder.decode(value, { stream: true }));
    }
  } else {
    reader.push(await response.text());
  }
  reader.end();
  if (!finished) fail(LIVE_FAILED_MESSAGE);
}
