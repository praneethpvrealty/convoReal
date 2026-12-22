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
