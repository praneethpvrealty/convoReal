'use client';

import { useState } from 'react';
import { ExternalLink, Loader2, MessageCircle, X } from 'lucide-react';
import { namedFollowUp } from '@/lib/broadcasts/personal-follow-up';
import {
  LIVE_FOLLOW_UP_HINT,
  LIVE_FOLLOW_UP_NOT_OPENED,
  LIVE_FOLLOW_UP_NOT_RECORDED,
  LIVE_FOLLOW_UP_NO_LINK_SENT,
  liveFollowUpBody,
  liveFollowUpDone,
  liveFollowUpPath,
  liveFollowUpPerson,
  liveFollowUpWords,
  nextLiveFollowUp,
  openedLiveFollowUp,
  readLiveFollowUpChat,
  startLiveFollowUp,
  type LiveFollowUpChat,
  type LiveFollowUpRun,
} from '@/lib/copilot/live/follow-up';
import type {
  LiveFollowUp as FollowUp,
  LiveResult,
} from '@/lib/copilot/live/protocol';

interface LiveFollowUpProps {
  result: LiveResult;
  followUp: FollowUp;
  onSent: (contactId: string) => void;
  onClose: () => void;
}

async function call(
  method: 'POST' | 'PATCH',
  followUp: FollowUp,
  contactId: string
): Promise<Response> {
  return fetch(liveFollowUpPath(followUp), {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: liveFollowUpBody(followUp, contactId),
  });
}

export function LiveFollowUp({
  result,
  followUp,
  onSent,
  onClose,
}: LiveFollowUpProps) {
  const [run, setRun] = useState(() => startLiveFollowUp(result));
  const [chat, setChat] = useState<LiveFollowUpChat | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const person = liveFollowUpPerson(run);
  const words = liveFollowUpWords(run);

  const openChat = async (at: LiveFollowUpRun, tab: Window | null) => {
    const who = liveFollowUpPerson(at);
    if (!who) return;
    let handedOver = false;
    try {
      const response = await call('POST', followUp, who.id);
      const body = await response.json().catch(() => null);
      const ready = response.ok ? readLiveFollowUpChat(body) : null;
      if (!ready) {
        const reason = (body as { error?: unknown } | null)?.error;
        setError(
          typeof reason === 'string' ? reason : LIVE_FOLLOW_UP_NOT_OPENED
        );
        return;
      }
      setChat(ready);
      if (tab) {
        tab.opener = null;
        tab.location.href = ready.url;
        handedOver = true;
        setRun(openedLiveFollowUp(at));
      } else {
        setError('Your browser blocked the chat. Press Open chat.');
      }
    } catch {
      setError(LIVE_FOLLOW_UP_NOT_OPENED);
    } finally {
      if (!handedOver) tab?.close();
    }
  };

  const onPrimary = async () => {
    if (!person || busy) return;
    const next = run.opened ? nextLiveFollowUp(run, 'sent') : run;
    // A tab opened after the request would be blocked as a pop-up.
    const tab = liveFollowUpPerson(next) ? window.open('', '_blank') : null;
    setBusy(true);
    setError(null);
    if (run.opened) {
      const recorded = await call('PATCH', followUp, person.id)
        .then((response) => response.ok)
        .catch(() => false);
      if (!recorded) {
        tab?.close();
        setError(LIVE_FOLLOW_UP_NOT_RECORDED);
        setBusy(false);
        return;
      }
      onSent(person.id);
      setChat(null);
      setRun(next);
    }
    await openChat(next, tab);
    setBusy(false);
  };

  const onSecondary = () => {
    setError(null);
    setChat(null);
    setRun(nextLiveFollowUp(run, 'skipped'));
  };

  return (
    <div
      role="group"
      aria-label="Personal WhatsApp follow-up"
      className="border-t border-slate-800/80 bg-slate-950 px-5 py-4"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-slate-400">
            {words.position}
          </p>
          <p className="truncate text-sm font-bold text-white">
            {person ? person.name : liveFollowUpDone(run)}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Back to the list"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-slate-400 hover:bg-slate-800 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      {person && (
        <>
          {person.warning && (
            <p className="mt-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs leading-relaxed text-amber-200">
              {person.warning}
            </p>
          )}
          <p className="mt-2 max-h-28 overflow-y-auto rounded-lg bg-slate-900 px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap text-slate-200">
            {namedFollowUp(followUp.message, person.name)}
            {followUp.listing && (!chat || chat.linked) && (
              <span className="mt-1 block text-slate-400">
                With their own link to {followUp.listing.title}
              </span>
            )}
          </p>
          <p className="mt-2 text-xs leading-relaxed text-slate-400">
            {chat && followUp.listing && !chat.linked
              ? LIVE_FOLLOW_UP_NO_LINK_SENT
              : LIVE_FOLLOW_UP_HINT}
          </p>
        </>
      )}
      {error && <p className="mt-2 text-xs text-rose-300">{error}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        {person ? (
          <>
            <button
              type="button"
              onClick={() => void onPrimary()}
              disabled={busy}
              className="bg-primary text-primary-foreground flex h-9 items-center gap-1.5 rounded-md px-3 text-xs font-bold hover:opacity-90 disabled:opacity-60"
            >
              {busy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <MessageCircle className="h-3.5 w-3.5" />
              )}
              {words.primary}
            </button>
            <button
              type="button"
              onClick={onSecondary}
              disabled={busy}
              className="flex h-9 items-center rounded-md border border-slate-700 px-3 text-xs font-semibold text-slate-200 hover:bg-slate-800 disabled:opacity-60"
            >
              {words.secondary}
            </button>
            {chat && (
              <a
                href={chat.url}
                target="_blank"
                rel="noreferrer"
                onClick={() => {
                  setError(null);
                  setRun(openedLiveFollowUp(run));
                }}
                className="flex h-9 items-center gap-1.5 rounded-md border border-slate-700 px-3 text-xs font-semibold text-slate-200 hover:bg-slate-800"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                {run.opened ? 'Open again' : 'Open chat'}
              </a>
            )}
          </>
        ) : (
          <button
            type="button"
            onClick={onClose}
            className="bg-primary text-primary-foreground flex h-9 items-center rounded-md px-3 text-xs font-bold hover:opacity-90"
          >
            Done
          </button>
        )}
      </div>
    </div>
  );
}
