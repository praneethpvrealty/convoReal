import { fetch as streamingFetch } from 'expo/fetch';
import { streamLiveTurn } from '@shared/lib/copilot/live/client';
import type {
  LiveEvent,
  LivePicked,
  LiveScreenGroup,
} from '@shared/lib/copilot/live/protocol';

import {
  liveShareFailure,
  readLiveShareLinks,
  type LiveShareLinks,
} from '@shared/lib/copilot/live/share-text';

import { ApiError, apiBase, apiFetch } from './api';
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

/** The listings' public pages for a shared result, or what to tell the member. */
export async function fetchLiveShareLinks(
  title: string,
  ids: string[]
): Promise<{ links: LiveShareLinks | null; error?: string }> {
  try {
    const links = readLiveShareLinks(
      await apiFetch<unknown>('/api/copilot/live/share-links', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, ids }),
      })
    );
    return links ? { links } : { links: null, error: liveShareFailure(500) };
  } catch (err) {
    return {
      links: null,
      error: liveShareFailure(err instanceof ApiError ? err.status : 500),
    };
  }
}
