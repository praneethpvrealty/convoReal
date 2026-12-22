import { fetch as streamingFetch } from 'expo/fetch';
import { streamLiveTurn } from '@shared/lib/copilot/live/client';
import type {
  LiveEvent,
  LivePicked,
  LiveScreenGroup,
} from '@shared/lib/copilot/live/protocol';

import { ApiError, apiBase } from './api';
import { webPathnameFor, type CopilotTurn } from './copilot';
import { supabase } from './supabase';

export async function runCopilotLiveTurn(
  request: {
    message: string;
    pathname: string;
    history: CopilotTurn[];
    viaVoice: boolean;
    screen?: LiveScreenGroup[];
    picked?: LivePicked;
    open?: LivePicked;
  },
  onEvent: (event: LiveEvent) => void,
  signal: AbortSignal
): Promise<void> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) throw new ApiError(401, 'Not signed in');
  await streamLiveTurn(
    (body) =>
      streamingFetch(`${apiBase()}/api/copilot/live`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body,
        signal,
      }),
    {
      ...request,
      pathname: webPathnameFor(request.pathname),
      platform: 'mobile',
    },
    onEvent
  );
}
