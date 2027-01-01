import { fetch as streamingFetch } from 'expo/fetch';
import { streamLiveTurn } from '@shared/lib/copilot/live/client';
import {
  liveFollowUpBody,
  liveFollowUpPath,
  readLiveFollowUpChat,
  type LiveFollowUpChat,
} from '@shared/lib/copilot/live/follow-up';
import {
  LIVE_COMMAND_FAILED,
  liveCommandConfirm,
  readLiveCommandReply,
} from '@shared/lib/copilot/live/command-card';
import {
  LIVE_INVOICE_FAILED,
  LIVE_INVOICE_PATH,
  readLiveInvoiceReply,
} from '@shared/lib/copilot/live/invoice';
import {
  LIVE_CALL_FAILED,
  LIVE_CALL_NO_NUMBER,
  readLiveCallContact,
} from '@shared/lib/copilot/live/call';
import {
  LIVE_NOTE_FAILED,
  LIVE_NOTE_PATH,
  readLiveNoteReply,
} from '@shared/lib/copilot/live/note';
import type {
  LiveCommand,
  LiveEvent,
  LiveFollowUp,
  LiveInvoice,
  LiveNote,
  LivePicked,
  LiveScreenGroup,
} from '@shared/lib/copilot/live/protocol';

import {
  liveShareFailure,
  liveShareRecordBatches,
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
    draft?: string;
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
  ids: string[],
  contactId?: string
): Promise<{ links: LiveShareLinks | null; error?: string }> {
  try {
    const links = readLiveShareLinks(
      await apiFetch<unknown>('/api/copilot/live/share-links', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, ids, contactId }),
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

/** Adds the listings that went out to the contact's own share history. */
export async function recordLiveShare(share: LiveShareLinks): Promise<boolean> {
  if (!share.recipient) return false;
  try {
    for (const batch of liveShareRecordBatches(share)) {
      await apiFetch(`/api/contacts/${share.recipient.id}/share-listings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ property_ids: batch }),
      });
    }
    return true;
  } catch {
    return false;
  }
}

/** The chat for one person a broadcast did not reach. */
export async function prepareLiveFollowUp(
  followUp: LiveFollowUp,
  contactId: string
): Promise<LiveFollowUpChat | null> {
  return readLiveFollowUpChat(
    await apiFetch<unknown>(liveFollowUpPath(followUp), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: liveFollowUpBody(followUp, contactId),
    })
  );
}

/** The member pressed send in their own WhatsApp. */
export async function recordLiveFollowUp(
  followUp: LiveFollowUp,
  contactId: string
): Promise<boolean> {
  try {
    await apiFetch(liveFollowUpPath(followUp), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: liveFollowUpBody(followUp, contactId),
    });
    return true;
  } catch {
    return false;
  }
}

/** The draft the member asked for, and the screen that shows it. */
export async function createLiveInvoice(
  invoice: LiveInvoice
): Promise<{ navigateTo: string } | { error: string }> {
  try {
    return readLiveInvoiceReply(
      true,
      await apiFetch<unknown>(LIVE_INVOICE_PATH, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ invoice, source: 'mobile' }),
      })
    );
  } catch (err) {
    return {
      error: err instanceof ApiError ? err.message : LIVE_INVOICE_FAILED,
    };
  }
}

/** Saves the change drafted on a Live card, through the Helper's own
 *  endpoint. */
export async function confirmLiveCommand(
  command: LiveCommand
): Promise<{ navigateTo: string } | { error: string }> {
  try {
    return readLiveCommandReply(
      true,
      await apiFetch<unknown>('/api/copilot/actions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(liveCommandConfirm(command, 'mobile')),
      })
    );
  } catch (err) {
    return {
      error: err instanceof ApiError ? err.message : LIVE_COMMAND_FAILED,
    };
  }
}

/** Saves the note drafted on a Live card onto its contact. */
export async function saveLiveNote(
  note: LiveNote
): Promise<{ navigateTo: string } | { error: string }> {
  try {
    return readLiveNoteReply(
      true,
      await apiFetch<unknown>(LIVE_NOTE_PATH, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ note }),
      })
    );
  } catch (err) {
    return {
      error: err instanceof ApiError ? err.message : LIVE_NOTE_FAILED,
    };
  }
}

/** Reads the number of the contact on a Live row, when the member taps
 *  Call. Live itself never reads a phone number. */
export async function readLiveCallNumber(
  contactId: string
): Promise<
  { id: string; name: string | null; phone: string } | { error: string }
> {
  const { data, error } = await supabase
    .from('contacts')
    .select('id, name, phone')
    .eq('id', contactId)
    .maybeSingle();
  if (error) return { error: LIVE_CALL_FAILED };
  return readLiveCallContact(data) ?? { error: LIVE_CALL_NO_NUMBER };
}
