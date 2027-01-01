'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { usePathname, useRouter } from 'next/navigation';
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Check,
  FileText,
  History,
  Keyboard,
  Loader2,
  Megaphone,
  MessageCircle,
  MessageSquareText,
  MessagesSquare,
  Mic,
  MousePointer2,
  Phone,
  Send,
  Share2,
  Square,
  TriangleAlert,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  LogCallPrompt,
  type PendingDial,
} from '@/components/contacts/log-call-prompt';
import { LiveFollowUp } from '@/components/copilot/live-follow-up';
import { createClient } from '@/lib/supabase/client';
import { LivePeopleGroup } from '@/components/copilot/live-people-group';
import { LiveShareTo } from '@/components/copilot/live-share-to';
import { LiveVoiceWave } from '@/components/copilot/live-voice-wave';
import { ClearableTextarea } from '@/components/ui/clearable-field';
import { cn } from '@/lib/utils';
import { microphoneErrorMessage } from '@/components/calendar/mic-error';
import { useCopilot } from './copilot-context';
import { liveOpenRecord, streamLiveTurn } from '@/lib/copilot/live/client';
import {
  LIVE_FOLLOW_UP_NOBODY,
  LIVE_FOLLOW_UP_START,
} from '@/lib/copilot/live/follow-up';
import {
  LIVE_INVOICE_CREATE,
  LIVE_INVOICE_CREATING,
  LIVE_INVOICE_FAILED,
  LIVE_INVOICE_PATH,
  readLiveInvoiceReply,
} from '@/lib/copilot/live/invoice';
import { shownLiveOpenRecord } from '@/lib/copilot/live/open-record';
import {
  LIVE_SHARE_ANYWAY,
  LIVE_SHARE_CANCEL,
  LIVE_SHARE_LINKS_FAILED,
  LIVE_SHARE_NOT_RECORDED,
  liveResultToShareText,
  liveShareChatUrl,
  liveShareFailure,
  liveShareListingIds,
  liveShareNothing,
  liveSharePeopleWarning,
  liveShareReady,
  liveShareRecordBatches,
  readLiveShareLinks,
  type LiveShareLinks,
} from '@/lib/copilot/live/share-text';
import { shareOrCopyText } from '@/lib/inventory/share-or-copy';
import { COPILOT_COMMAND_SAVED_EVENT } from '@/lib/copilot/actions';
import {
  LIVE_COMMAND_FAILED,
  LIVE_COMMAND_SAVING,
  liveCommandConfirm,
  liveCommandSaved,
  liveHistoryText,
  readLiveCommandReply,
} from '@/lib/copilot/live/command-card';
import {
  LIVE_CALL_FAILED,
  LIVE_CALL_NO_NUMBER,
  liveCallContactId,
  liveCallLabel,
  readLiveCallContact,
} from '@/lib/copilot/live/call';
import {
  LIVE_NOTE_FAILED,
  LIVE_NOTE_PATH,
  LIVE_NOTE_SAVE,
  LIVE_NOTE_SAVING,
  liveNoteSaved,
  readLiveNoteReply,
} from '@/lib/copilot/live/note';
import {
  LIVE_IDLE_LABEL,
  LIVE_NEXT_LABEL,
  liveNextHint,
  liveResultToText,
  liveShareScreen,
  LIVE_MAX_MESSAGE_CHARS,
  type LiveEvent,
  type LivePicked,
  type LiveResult,
} from '@/lib/copilot/live/protocol';
import { formatDateTime } from '@/lib/format/date';
import { offerBroadcastPrefill } from '@/lib/broadcasts/prefill';
import { askGreetingCompose } from '@/lib/greetings/live-compose';
import {
  LIVE_HISTORY_CLEAR,
  LIVE_HISTORY_CLEAR_ASK,
  LIVE_HISTORY_CLEAR_FAILED,
  LIVE_HISTORY_EMPTY,
  LIVE_HISTORY_EMPTY_HINT,
  LIVE_HISTORY_FAILED,
  LIVE_HISTORY_LOADING,
  liveResultPosition,
  liveScreenGroups,
  type LiveResultEntry,
} from '@/lib/copilot/live/results';
import {
  liveTickedPeople,
  markLivePersonSent,
  tickLiveGroup,
  tickLivePerson,
} from '@/lib/copilot/live/ticks';
import {
  audioLevel,
  createVoiceActivity,
  LISTEN_WINDOW_MS,
} from '@/lib/copilot/live/voice-activity';
import type { CopilotVoiceTranscript } from '@/lib/copilot/voice-quality';
import type { AnswerResult } from '@/lib/copilot/engine';

type Phase = 'idle' | 'listening' | 'hearing' | 'understanding' | 'working';

const MUTE_KEY = 'convoreal:helper-live-muted';
const TICK_MS = 50;
const NOT_HEARD = 'I did not catch that. Tap the mic and say it again.';
const SPOKEN_MAX_CHARS = 400;
const POINTER_TRAVEL_MS = 650;
const POINTER_PRESS_MS = 350;
const PAGE_SETTLE_MS = 700;

const wait = (ms: number) =>
  new Promise<void>((resolve) => window.setTimeout(resolve, ms));

function readMuted(): boolean {
  try {
    return window.localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

function navTarget(navigateTo: string): HTMLElement | null {
  const segment = navigateTo.split('?')[0].split('/')[1];
  if (!segment) return null;
  const el = document.querySelector<HTMLElement>(
    `[data-tour="nav-${segment}"]`
  );
  if (!el) return null;
  const box = el.getBoundingClientRect();
  return box.width > 0 && box.height > 0 ? el : null;
}

async function recordShare(share: LiveShareLinks): Promise<boolean> {
  try {
    for (const batch of liveShareRecordBatches(share)) {
      const response = await fetch(
        `/api/contacts/${share.recipient!.id}/share-listings`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ property_ids: batch }),
        }
      );
      if (!response.ok) return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function CopilotLive() {
  const {
    stopLive,
    openPanel,
    handAnswer,
    liveResults,
    addLiveResult,
    editLiveResult,
    clearLiveResults,
    reloadLiveResults,
    liveResultsState,
  } = useCopilot();
  const router = useRouter();
  const pathname = usePathname();

  const [phase, setPhase] = useState<Phase>('idle');
  const [expanded, setExpanded] = useState(false);
  const [task, setTask] = useState<string | null>(null);
  const [caption, setCaption] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState<number | null>(null);
  const [aside, setAside] = useState(false);
  const entry = shown == null ? null : (liveResults[shown] ?? null);
  const result = entry?.result ?? null;
  const [typing, setTyping] = useState(false);
  const [draft, setDraft] = useState('');
  const [micBlocked, setMicBlocked] = useState(false);
  const [copied, setCopied] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [invoicing, setInvoicing] = useState(false);
  const [saving, setSaving] = useState(false);
  const draftRef = useRef<string | null>(null);
  const queryClient = useQueryClient();
  const [dial, setDial] = useState<PendingDial | null>(null);
  const [calling, setCalling] = useState<string | null>(null);
  const [shareFor, setShareFor] = useState<LiveResultEntry | null>(null);
  const choosing = entry != null && shareFor === entry;
  const [warnedFor, setWarnedFor] = useState<LiveResultEntry | null>(null);
  const shareWarning =
    entry != null && warnedFor === entry
      ? liveSharePeopleWarning(entry.result)
      : null;
  const [tucked, setTucked] = useState(false);
  const [following, setFollowing] = useState(false);
  const stepping = following && !!result?.followUp;
  const [muted, setMuted] = useState(false);
  const [pointer, setPointer] = useState<{
    x: number;
    y: number;
    pressed: boolean;
  } | null>(null);

  const pathnameRef = useRef(pathname);
  const mutedRef = useRef(false);
  const turnRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const historyRef = useRef<
    Array<{ role: 'user' | 'assistant'; text: string }>
  >([]);
  const captureRef = useRef(0);
  const tickRef = useRef<number | null>(null);
  const finishListeningRef = useRef<() => void>(() => {});
  const streamRef = useRef<MediaStream | null>(null);
  const audioRef = useRef<AudioContext | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const turnActiveRef = useRef(false);
  const activityRef = useRef(createVoiceActivity());
  const levelRef = useRef(0);
  const aliveRef = useRef(true);
  const runTurnRef = useRef<(message: string, viaVoice: boolean) => void>(
    () => {}
  );

  const enter = useCallback((next: Phase) => {
    levelRef.current = 0;
    setPhase(next);
    if (next === 'listening') setExpanded(true);
    else if (next === 'idle' || next === 'working') setExpanded(false);
  }, []);

  const releaseMic = useCallback(() => {
    if (tickRef.current != null) window.clearInterval(tickRef.current);
    tickRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    void audioRef.current?.close().catch(() => {});
    audioRef.current = null;
  }, []);

  const stopListening = useCallback(() => {
    captureRef.current += 1;
    const recorder = recorderRef.current;
    recorderRef.current = null;
    if (recorder && recorder.state === 'recording') {
      recorder.onstop = null;
      recorder.stop();
    }
    releaseMic();
    if (aliveRef.current && !turnActiveRef.current) enter('idle');
  }, [enter, releaseMic]);

  useEffect(() => {
    if (pathnameRef.current === pathname) return;
    pathnameRef.current = pathname;
    queueMicrotask(() => setTucked(true));
    if (!turnActiveRef.current) queueMicrotask(stopListening);
  }, [pathname, stopListening]);

  const openResult = (index: number) => {
    stopListening();
    setCopied(false);
    setFollowing(false);
    setShown(index);
  };

  const speak = useCallback((text: string) => {
    const synth =
      typeof window !== 'undefined' ? window.speechSynthesis : undefined;
    if (!synth || mutedRef.current || !text) {
      return;
    }
    synth.cancel();
    synth.speak(new SpeechSynthesisUtterance(text));
  }, []);

  const play = useCallback(
    async (turn: number, message: string, event: LiveEvent) => {
      if (turn !== turnRef.current || !aliveRef.current) return;
      if (event.type === 'task') setTask(event.title);
      else if (event.type === 'status') setCaption(event.text);
      else if (event.type === 'navigate') {
        setCaption(`Opening ${event.label}`);
        const target = navTarget(event.navigateTo);
        if (target) {
          const box = target.getBoundingClientRect();
          setPointer({
            x: box.left + Math.min(box.width / 2, 40),
            y: box.top + box.height / 2,
            pressed: false,
          });
          await wait(POINTER_TRAVEL_MS);
          setPointer((current) => current && { ...current, pressed: true });
          await wait(POINTER_PRESS_MS);
        }
        if (turn !== turnRef.current) return;
        router.push(event.navigateTo);
        await wait(PAGE_SETTLE_MS);
        setPointer(null);
      } else if (event.type === 'result') {
        addLiveResult({
          id: event.id,
          at: event.at,
          task: message,
          result: event.result,
        });
        setCopied(false);
        setFollowing(false);
        const share = event.result.share;
        if (share) {
          setCaption(`Opening ${liveShareScreen(share)}`);
          setShown(null);
          setAside(true);
          if (share.compose) askGreetingCompose(share.navigateTo);
          router.push(share.navigateTo);
          await wait(PAGE_SETTLE_MS);
        } else {
          setShown(0);
        }
        draftRef.current = event.result.command?.id ?? null;
        historyRef.current.push({
          role: 'assistant',
          text: liveHistoryText(event.result),
        });
      } else if (event.type === 'answer') {
        handAnswer({ message, answer: event.answer as AnswerResult });
      } else if (event.type === 'error') {
        setError(event.message);
      } else if (event.type === 'done') {
        setTask(null);
        setCaption(null);
        abortRef.current = null;
      }
    },
    [addLiveResult, handAnswer, router]
  );

  const runTurn = useCallback(
    (raw: string, viaVoice: boolean, picked?: LivePicked) => {
      const message = raw.trim().slice(0, LIVE_MAX_MESSAGE_CHARS);
      if (!message) return;
      const screen = result && !picked ? liveScreenGroups(result) : [];
      const open =
        shownLiveOpenRecord() ??
        liveOpenRecord(pathnameRef.current ?? '', window.location.search);
      const turn = turnRef.current + 1;
      turnRef.current = turn;
      turnActiveRef.current = true;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      queueRef.current = Promise.resolve();
      window.speechSynthesis?.cancel();
      stopListening();
      setShareFor(null);
      setWarnedFor(null);
      setFollowing(false);
      setTucked(false);
      setAside(false);
      setError(null);
      setTask(message);
      setCaption('Thinking');
      setTyping(false);
      setDraft('');
      enter('working');
      const history = historyRef.current.slice(-6);
      historyRef.current.push({ role: 'user', text: message });

      let spoken: string | null = null;
      let handedOver = false;
      const onEvent = (event: LiveEvent) => {
        if (event.type === 'result') {
          spoken = (
            event.result.text ||
            event.result.summary ||
            event.result.title
          ).slice(0, SPOKEN_MAX_CHARS);
        }
        if (event.type === 'error') spoken = event.message;
        if (event.type === 'answer') handedOver = true;
        queueRef.current = queueRef.current.then(() =>
          play(turn, message, event)
        );
        if (event.type === 'done') {
          void queueRef.current.then(() => {
            if (turn !== turnRef.current || handedOver) return;
            turnActiveRef.current = false;
            enter('idle');
            if (spoken) speak(spoken);
          });
        }
      };

      streamLiveTurn(
        (body) =>
          fetch('/api/copilot/live', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body,
            signal: controller.signal,
          }),
        {
          message,
          pathname: pathnameRef.current,
          history,
          platform: 'web',
          viaVoice,
          ...(screen.length ? { screen } : {}),
          ...(picked ? { picked } : {}),
          ...(open ? { open } : {}),
          ...(draftRef.current ? { draft: draftRef.current } : {}),
        },
        onEvent
      ).catch(() => {
        if (controller.signal.aborted) return;
        onEvent({
          type: 'error',
          message: 'That did not work. Please try again.',
        });
        onEvent({ type: 'done' });
      });
    },
    [enter, play, result, speak, stopListening]
  );

  useEffect(() => {
    runTurnRef.current = runTurn;
  }, [runTurn]);

  const transcribe = useCallback(
    async (blob: Blob, capture: number) => {
      const stale = () =>
        !aliveRef.current ||
        turnActiveRef.current ||
        capture !== captureRef.current;
      if (stale()) return;
      if (blob.size < 1000) {
        enter('idle');
        return;
      }
      enter('understanding');
      setCaption('Writing down what you said');
      try {
        const base64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () =>
            resolve(String(reader.result).split(',')[1] ?? '');
          reader.onerror = () => reject(new Error('unreadable'));
          reader.readAsDataURL(blob);
        });
        const response = await fetch('/api/copilot/transcribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            audio: { base64, mimeType: blob.type || 'audio/webm' },
            platform: 'web',
          }),
        });
        const payload = (await response.json().catch(() => ({}))) as {
          data?: Partial<CopilotVoiceTranscript>;
          error?: string;
        };
        if (stale()) return;
        const voice = payload.data;
        if (response.status === 429) {
          setError('You are speaking to me very fast. Give me a minute.');
          enter('idle');
        } else if (!voice?.transcript) {
          setCaption(NOT_HEARD);
          enter('idle');
        } else if (voice.autoSend === true && voice.direct === true) {
          runTurnRef.current(voice.transcript, true);
        } else {
          setDraft(voice.transcript);
          setTyping(true);
          setCaption('Is this what you said? Edit it and send.');
          enter('idle');
        }
      } catch {
        if (stale()) return;
        setCaption(NOT_HEARD);
        enter('idle');
      }
    },
    [enter]
  );

  const startListening = useCallback(async () => {
    if (turnActiveRef.current) return;
    setTucked(false);
    stopListening();
    window.speechSynthesis?.cancel();
    const capture = captureRef.current;
    const current = () => aliveRef.current && capture === captureRef.current;
    if (
      typeof MediaRecorder === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      setMicBlocked(true);
      setTyping(true);
      setError('Voice is not supported in this browser. Type your task.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      });
      if (!current()) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
      const audio = new AudioContext();
      audioRef.current = audio;
      const analyser = audio.createAnalyser();
      analyser.fftSize = 1024;
      audio.createMediaStreamSource(stream).connect(analyser);
      const mimeType = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
      ].find((type) => MediaRecorder.isTypeSupported(type));
      const recorder = new MediaRecorder(
        stream,
        mimeType ? { mimeType } : undefined
      );
      const chunks: Blob[] = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunks.push(event.data);
      };
      recorder.onstop = () => {
        releaseMic();
        void transcribe(
          new Blob(chunks, { type: recorder.mimeType || 'audio/webm' }),
          capture
        );
      };
      recorder.start();
      recorderRef.current = recorder;
      activityRef.current.reset();
      setMicBlocked(false);
      setTyping(false);
      setError(null);
      setCaption(null);
      enter('listening');
      const samples = new Uint8Array(analyser.fftSize);
      const openedAt = performance.now();
      tickRef.current = window.setInterval(() => {
        analyser.getByteTimeDomainData(samples);
        const now = performance.now();
        levelRef.current = audioLevel(samples);
        const signal = activityRef.current.push(levelRef.current, now);
        if (signal === 'speech-start') enter('hearing');
        else if (signal === 'speech-end') finishListeningRef.current();
        else if (
          !activityRef.current.speaking() &&
          now - openedAt > LISTEN_WINDOW_MS
        ) {
          stopListening();
        }
      }, TICK_MS);
    } catch (err) {
      if (!current()) return;
      stopListening();
      setMicBlocked(true);
      setTyping(true);
      setError(microphoneErrorMessage(err));
    }
  }, [enter, releaseMic, stopListening, transcribe]);

  const finishListening = useCallback(() => {
    const recorder = recorderRef.current;
    recorderRef.current = null;
    if (!recorder || recorder.state !== 'recording') return;
    if (tickRef.current != null) window.clearInterval(tickRef.current);
    tickRef.current = null;
    enter('understanding');
    recorder.stop();
  }, [enter]);

  useEffect(() => {
    finishListeningRef.current = finishListening;
  }, [finishListening]);

  useEffect(() => {
    aliveRef.current = true;
    const boot = async () => {
      const startMuted = readMuted();
      mutedRef.current = startMuted;
      setMuted(startMuted);
      await startListening();
    };
    void boot();
    return () => {
      aliveRef.current = false;
      abortRef.current?.abort();
      turnRef.current += 1;
      window.speechSynthesis?.cancel();
      stopListening();
    };
  }, [startListening, stopListening]);

  useEffect(() => {
    const onHidden = () => {
      if (document.visibilityState === 'hidden') stopListening();
    };
    document.addEventListener('visibilitychange', onHidden);
    return () => document.removeEventListener('visibilitychange', onHidden);
  }, [stopListening]);

  const stopTurn = useCallback(() => {
    turnRef.current += 1;
    turnActiveRef.current = false;
    abortRef.current?.abort();
    abortRef.current = null;
    window.speechSynthesis?.cancel();
    setTask(null);
    setCaption(null);
    setPointer(null);
    enter('idle');
  }, [enter]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (choosing) setShareFor(null);
      else if (shareWarning) setWarnedFor(null);
      else if (stepping) setFollowing(false);
      else if (shown != null) setShown(null);
      else stopLive();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [choosing, shareWarning, stepping, shown, stopLive]);

  const toggleMuted = () => {
    const next = !muted;
    mutedRef.current = next;
    setMuted(next);
    if (next) window.speechSynthesis?.cancel();
    try {
      window.localStorage.setItem(MUTE_KEY, next ? '1' : '0');
    } catch {}
  };

  const working = phase === 'working';
  const small =
    tucked &&
    phase === 'idle' &&
    !typing &&
    shown == null &&
    !error &&
    !caption;
  const hint = phase === 'idle' && result ? liveNextHint(result) : null;
  const micOpen = phase === 'listening' || phase === 'hearing';
  const waving = micOpen || phase === 'understanding';
  const label = working
    ? (task ?? 'Working')
    : phase === 'hearing'
      ? 'Hearing you'
      : phase === 'understanding'
        ? 'Understanding'
        : phase === 'listening'
          ? 'Listening'
          : micBlocked
            ? 'Type a task'
            : result
              ? LIVE_NEXT_LABEL
              : LIVE_IDLE_LABEL;
  const micLabel =
    phase === 'hearing'
      ? 'Finish speaking'
      : phase === 'listening'
        ? 'Stop listening'
        : 'Speak a task';
  const onMic = () => {
    if (phase === 'hearing') finishListening();
    else if (phase === 'listening') stopListening();
    else void startListening();
  };
  const onWords = () => {
    if (phase === 'idle' && !typing) onMic();
    else setExpanded((open) => !open);
  };
  const copyResult = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(liveResultToText(result));
      setCopied(true);
    } catch {
      setError('Could not copy. Select the text instead.');
    }
  };
  const shareResult = async (contactId?: string) => {
    if (!result || sharing) return;
    const ids = liveShareListingIds(result);
    // A tab opened after the request would be blocked as a pop-up.
    const chat = contactId ? window.open('', '_blank') : null;
    let failure = LIVE_SHARE_LINKS_FAILED;
    let handedOver = false;
    setError(null);
    setSharing(true);
    try {
      let links: LiveShareLinks | null = null;
      if (ids.length) {
        const response = await fetch('/api/copilot/live/share-links', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: result.title, ids, contactId }),
        });
        links = response.ok
          ? readLiveShareLinks(await response.json().catch(() => null))
          : null;
        if (!links || (contactId && !links.recipient)) {
          setError(liveShareFailure(response.status));
          return;
        }
      }
      const message = liveResultToShareText(result, links);
      if (!message) {
        setError(liveShareNothing(links));
        return;
      }
      failure = 'Could not copy. Select the text instead.';
      const chatUrl = liveShareChatUrl(links, message);
      if (chat && chatUrl) {
        chat.opener = null;
        chat.location.href = chatUrl;
        handedOver = true;
      } else {
        const outcome = await shareOrCopyText(message, navigator);
        if (outcome === 'cancelled') return;
        if (outcome === 'copied') setCopied(true);
      }
      setShareFor(null);
      setWarnedFor(null);
      if (links?.recipient) {
        setCaption(liveShareReady(links));
        if (!(await recordShare(links))) setError(LIVE_SHARE_NOT_RECORDED);
      }
    } catch {
      setError(failure);
    } finally {
      if (!handedOver) chat?.close();
      setSharing(false);
    }
  };
  const startShare = () => {
    if (!result) return;
    if (liveShareListingIds(result).length) setShareFor(entry);
    else if (liveSharePeopleWarning(result)) setWarnedFor(entry);
    else void shareResult();
  };
  const reviewBroadcast = () => {
    if (!result?.broadcast || !offerBroadcastPrefill(result.broadcast)) {
      setError('That broadcast could not be opened. Ask for it again.');
      return;
    }
    setShown(null);
    router.push('/broadcasts/new');
  };
  const confirmCommand = async () => {
    const command = result?.command;
    if (!result || !command || saving) return;
    stopListening();
    setError(null);
    setSaving(true);
    try {
      const response = await fetch('/api/copilot/actions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(liveCommandConfirm(command, 'web')),
      });
      const made = readLiveCommandReply(
        response.ok,
        await response.json().catch(() => null)
      );
      if ('error' in made) {
        setError(made.error);
        return;
      }
      const saved = liveCommandSaved(result, made.navigateTo);
      const waiting = liveHistoryText(result);
      historyRef.current = historyRef.current.map((turn) =>
        turn.role === 'assistant' && turn.text === waiting
          ? { ...turn, text: liveHistoryText(saved) }
          : turn
      );
      if (draftRef.current === command.id) draftRef.current = null;
      editLiveResult((kept) =>
        kept.command?.id === command.id
          ? liveCommandSaved(kept, made.navigateTo)
          : kept
      );
      window.dispatchEvent(new CustomEvent(COPILOT_COMMAND_SAVED_EVENT));
    } catch {
      setError(LIVE_COMMAND_FAILED);
    } finally {
      setSaving(false);
    }
  };
  const callContact = async (contactId: string) => {
    if (calling) return;
    stopListening();
    setError(null);
    setCalling(contactId);
    try {
      const { data, error: readError } = await createClient()
        .from('contacts')
        .select('id, name, phone')
        .eq('id', contactId)
        .maybeSingle();
      if (readError) throw new Error(readError.message);
      const contact = readLiveCallContact(data);
      if (!contact) {
        setError(LIVE_CALL_NO_NUMBER);
        return;
      }
      setDial({
        contactId: contact.id,
        name: contact.name,
        phone: contact.phone,
        dialedAt: new Date().toISOString(),
      });
      window.location.assign(`tel:${contact.phone}`);
    } catch {
      setError(LIVE_CALL_FAILED);
    } finally {
      setCalling(null);
    }
  };
  const saveNote = async () => {
    const note = result?.note;
    if (!result || !note || saving) return;
    stopListening();
    setError(null);
    setSaving(true);
    try {
      const response = await fetch(LIVE_NOTE_PATH, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ note }),
      });
      const made = readLiveNoteReply(
        response.ok,
        await response.json().catch(() => null)
      );
      if ('error' in made) {
        setError(made.error);
        return;
      }
      const saved = liveNoteSaved(result, made.navigateTo);
      const waiting = liveHistoryText(result);
      historyRef.current = historyRef.current.map((turn) =>
        turn.role === 'assistant' && turn.text === waiting
          ? { ...turn, text: liveHistoryText(saved) }
          : turn
      );
      editLiveResult((kept) =>
        kept.note?.id === note.id ? liveNoteSaved(kept, made.navigateTo) : kept
      );
      void queryClient.invalidateQueries({
        queryKey: ['contact', note.contactId, 'notes'],
      });
    } catch {
      setError(LIVE_NOTE_FAILED);
    } finally {
      setSaving(false);
    }
  };
  const createInvoice = async () => {
    if (!result?.invoice || invoicing) return;
    stopListening();
    setError(null);
    setInvoicing(true);
    try {
      const response = await fetch(LIVE_INVOICE_PATH, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ invoice: result.invoice, source: 'web' }),
      });
      const made = readLiveInvoiceReply(
        response.ok,
        await response.json().catch(() => null)
      );
      if ('error' in made) setError(made.error);
      else openRecord(made.navigateTo);
    } catch {
      setError(LIVE_INVOICE_FAILED);
    } finally {
      setInvoicing(false);
    }
  };
  const openRecord = (navigateTo: string) => {
    setShown(null);
    router.push(navigateTo);
  };
  const clearHistory = async () => {
    if (!window.confirm(`${LIVE_HISTORY_CLEAR}? ${LIVE_HISTORY_CLEAR_ASK}`)) {
      return;
    }
    setError(null);
    try {
      await clearLiveResults();
      setShown(null);
    } catch {
      setError(LIVE_HISTORY_CLEAR_FAILED);
    }
  };
  const chosen =
    result?.broadcast?.contactIds.length ??
    (result ? liveTickedPeople(result).length : 0);
  const editShown = (edit: (shownResult: LiveResult) => LiveResult) =>
    editLiveResult((kept, index) => (index === shown ? edit(kept) : kept));
  const openShare = () => {
    if (!result?.share) return;
    setShown(null);
    setAside(true);
    router.push(result.share.navigateTo);
  };
  const sendResultToChat = () => {
    if (!entry) return;
    handAnswer({
      message: entry.task,
      answer: { reply: liveResultToText(entry.result) },
    });
  };

  return (
    <>
      {pointer && (
        <div
          aria-hidden
          className="pointer-events-none fixed top-0 left-0 z-[80] transition-transform duration-[650ms] ease-out motion-reduce:transition-none"
          style={{ transform: `translate(${pointer.x}px, ${pointer.y}px)` }}
        >
          <span
            className={cn(
              'border-primary absolute -top-4 -left-4 h-8 w-8 rounded-full border-2 transition-all duration-300',
              pointer.pressed
                ? 'bg-primary/30 scale-125 opacity-100'
                : 'scale-50 opacity-0'
            )}
          />
          <MousePointer2 className="fill-primary h-6 w-6 text-white drop-shadow-lg" />
        </div>
      )}

      {small && (
        <button
          type="button"
          onClick={() => setTucked(false)}
          aria-label="Show Helper Live"
          className={cn(
            'border-primary/40 text-primary fixed right-4 bottom-28 flex h-11 w-11 items-center justify-center rounded-full border bg-slate-950/95 shadow-lg shadow-black/40 backdrop-blur-xl hover:bg-slate-800',
            aside ? 'z-40' : 'z-[70]'
          )}
        >
          <Mic className="h-5 w-5" />
        </button>
      )}

      <div
        onPointerDownCapture={() => setAside(false)}
        className={cn(
          'fixed inset-x-3 bottom-5 mx-auto flex max-h-[calc(100dvh-6.25rem)] flex-col items-stretch gap-2',
          result ? 'max-w-2xl' : 'max-w-md',
          aside && !result ? 'z-40' : 'z-[70]',
          small && 'hidden'
        )}
      >
        {error && (
          <p className="shrink-0 rounded-xl border border-rose-500/30 bg-rose-950/90 px-3 py-2 text-xs text-rose-200">
            {error}
          </p>
        )}
        {!working && (
          <button
            type="button"
            onClick={() => {
              stopLive();
              openPanel();
            }}
            className="flex h-8 shrink-0 items-center gap-1.5 self-end rounded-full border border-slate-700 bg-slate-950/95 px-3 text-xs font-semibold text-slate-200 shadow-lg shadow-black/40 backdrop-blur-xl hover:bg-slate-800 hover:text-white"
          >
            <MessagesSquare className="text-primary h-3.5 w-3.5" />
            Guides and chat
          </button>
        )}
        <div
          data-tour="copilot-live-bar"
          className="border-primary/40 flex min-h-0 flex-col rounded-3xl border bg-slate-950/95 shadow-2xl shadow-black/50 backdrop-blur-xl"
        >
          {shown != null && !result && (
            <div
              role="dialog"
              aria-label="Helper history"
              className="flex items-start gap-3 border-b border-slate-800/80 px-5 py-4"
            >
              <div className="min-w-0 flex-1 text-sm text-slate-300">
                {liveResultsState === 'ready' ? (
                  <>
                    <p className="font-bold text-white">{LIVE_HISTORY_EMPTY}</p>
                    <p className="mt-1 leading-relaxed">
                      {LIVE_HISTORY_EMPTY_HINT}
                    </p>
                  </>
                ) : liveResultsState === 'failed' ? (
                  <>
                    <p role="alert">{LIVE_HISTORY_FAILED}</p>
                    <button
                      type="button"
                      onClick={reloadLiveResults}
                      className="text-primary mt-2 font-semibold hover:underline"
                    >
                      Try again
                    </button>
                  </>
                ) : (
                  <p className="flex items-center gap-2">
                    <Loader2 className="text-primary h-4 w-4 animate-spin" />
                    {LIVE_HISTORY_LOADING}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setShown(null)}
                aria-label="Close history"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}
          {result && (
            <div
              role="dialog"
              aria-label="Helper result"
              className="flex max-h-[70vh] min-h-0 flex-col overflow-hidden rounded-t-3xl border-b border-slate-800/80"
            >
              <div className="flex items-start justify-between gap-3 border-b border-slate-800/80 px-5 py-4">
                <div className="min-w-0">
                  {entry?.task && (
                    <p className="mb-1 text-xs leading-relaxed text-slate-400">
                      You asked: {entry.task}
                    </p>
                  )}
                  {entry?.at && (
                    <p className="mb-1 text-xs text-slate-500">
                      {formatDateTime(entry.at)}
                    </p>
                  )}
                  <p className="text-base font-bold text-white">
                    {result.title}
                  </p>
                  {result.summary && (
                    <p className="mt-1 text-sm leading-relaxed text-slate-300">
                      {result.summary}
                    </p>
                  )}
                </div>
                {shown != null && liveResults.length > 1 && (
                  <div className="flex shrink-0 items-center gap-1 text-xs text-slate-400">
                    <button
                      type="button"
                      disabled={shown >= liveResults.length - 1}
                      onClick={() => openResult(shown + 1)}
                      aria-label="Earlier result"
                      className="flex h-8 w-8 items-center justify-center rounded-md hover:bg-slate-800 hover:text-white disabled:opacity-30"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </button>
                    <span>{liveResultPosition(shown, liveResults.length)}</span>
                    <button
                      type="button"
                      disabled={shown === 0}
                      onClick={() => openResult(shown - 1)}
                      aria-label="Later result"
                      className="flex h-8 w-8 items-center justify-center rounded-md hover:bg-slate-800 hover:text-white disabled:opacity-30"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setShareFor(null);
                    setFollowing(false);
                    setShown(null);
                  }}
                  aria-label="Close result"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-slate-400 hover:bg-slate-800 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div
                className={cn(
                  'flex-1 overflow-y-auto px-5 py-4',
                  (choosing || stepping) && 'shrink-[99] max-sm:hidden'
                )}
              >
                {result.text && (
                  <p className="text-sm leading-relaxed whitespace-pre-wrap text-slate-200">
                    {result.text}
                  </p>
                )}
                {result.groups.map((group, groupIndex) => (
                  <div
                    key={groupIndex}
                    className={groupIndex || result.text ? 'mt-5' : undefined}
                  >
                    {group.heading &&
                      !(result.broadcast || result.followUp) && (
                        <p className="mb-2 text-xs font-bold tracking-wide text-slate-400 uppercase">
                          {group.heading}
                        </p>
                      )}
                    {result.broadcast || result.followUp ? (
                      <LivePeopleGroup
                        key={`${entry?.task}:${shown}:${groupIndex}`}
                        group={group}
                        busy={stepping}
                        onTick={(id) =>
                          editShown((kept) => tickLivePerson(kept, id))
                        }
                        onTickAll={(on) =>
                          editShown((kept) =>
                            tickLiveGroup(kept, groupIndex, on)
                          )
                        }
                        onOpen={openRecord}
                      />
                    ) : (
                      <div className="grid gap-1.5 sm:grid-cols-2">
                        {group.items.map((item, itemIndex) => {
                          const callId = liveCallContactId(result, item);
                          return (
                            <div
                              key={itemIndex}
                              className="flex min-w-0 items-stretch gap-1.5"
                            >
                              <button
                                type="button"
                                disabled={
                                  !item.navigateTo && !(result.pick && item.ref)
                                }
                                onClick={() => {
                                  if (result.pick && item.ref) {
                                    runTurn(result.pick.task, false, item.ref);
                                    return;
                                  }
                                  if (!item.navigateTo) return;
                                  setShown(null);
                                  router.push(item.navigateTo);
                                }}
                                className="hover:border-primary/50 group flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-slate-800 bg-slate-900/60 px-3 py-2 text-left disabled:cursor-default"
                              >
                                <span className="min-w-0 flex-1">
                                  <span className="block truncate text-sm font-semibold text-white">
                                    {item.label}
                                  </span>
                                  {item.subtitle && (
                                    <span className="line-clamp-2 text-xs text-slate-400">
                                      {item.subtitle}
                                    </span>
                                  )}
                                </span>
                                {item.navigateTo && (
                                  <ChevronRight className="group-hover:text-primary h-4 w-4 shrink-0 text-slate-600" />
                                )}
                              </button>
                              {callId && (
                                <button
                                  type="button"
                                  onClick={() => void callContact(callId)}
                                  disabled={calling !== null}
                                  aria-label={liveCallLabel(item)}
                                  title={liveCallLabel(item)}
                                  className="hover:border-primary/50 hover:text-primary flex w-10 shrink-0 items-center justify-center rounded-lg border border-slate-800 bg-slate-900/60 text-slate-300 disabled:opacity-60"
                                >
                                  {calling === callId ? (
                                    <Loader2 className="h-4 w-4 animate-spin" />
                                  ) : (
                                    <Phone className="h-4 w-4" />
                                  )}
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                    {group.total != null &&
                      group.total > group.items.length && (
                        <p className="mt-2 text-xs text-slate-400">
                          Showing {group.items.length} of {group.total}.
                        </p>
                      )}
                    {group.seeAll && (
                      <button
                        type="button"
                        onClick={() => {
                          const { navigateTo } = group.seeAll!;
                          setShown(null);
                          router.push(navigateTo);
                        }}
                        className="text-primary mt-1 flex items-center gap-1 text-xs font-bold hover:underline"
                      >
                        {group.seeAll.label}
                        <ChevronRight className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                ))}
                {result.notes.length > 0 && (
                  <div className="mt-4 flex gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs leading-relaxed text-amber-200">
                    <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <div>
                      {result.notes.map((note, index) => (
                        <p key={index}>{note}</p>
                      ))}
                    </div>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => void clearHistory()}
                  className="mt-4 text-xs text-slate-500 hover:text-slate-200 hover:underline"
                >
                  {LIVE_HISTORY_CLEAR}
                </button>
              </div>
              {choosing ? (
                <LiveShareTo
                  busy={sharing}
                  onPick={(contactId) => void shareResult(contactId)}
                  onSkip={() => void shareResult()}
                  onClose={() => setShareFor(null)}
                />
              ) : shareWarning ? (
                <div
                  role="group"
                  aria-label="Before you share"
                  className="border-t border-slate-800/80 bg-slate-950 px-5 py-4"
                >
                  <p className="text-xs leading-relaxed text-amber-200">
                    {shareWarning}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setWarnedFor(null)}
                      className="bg-primary text-primary-foreground flex h-9 items-center rounded-md px-3 text-xs font-bold hover:opacity-90"
                    >
                      {LIVE_SHARE_CANCEL}
                    </button>
                    <button
                      type="button"
                      onClick={() => void shareResult()}
                      disabled={sharing}
                      className="flex h-9 items-center rounded-md border border-slate-700 px-3 text-xs font-semibold text-slate-200 hover:bg-slate-800 disabled:opacity-60"
                    >
                      {LIVE_SHARE_ANYWAY}
                    </button>
                  </div>
                </div>
              ) : stepping && result.followUp ? (
                <LiveFollowUp
                  result={result}
                  followUp={result.followUp}
                  onSent={(contactId) => {
                    const { broadcastId } = result.followUp!;
                    editLiveResult((kept) =>
                      kept.followUp?.broadcastId === broadcastId
                        ? markLivePersonSent(kept, contactId)
                        : kept
                    );
                  }}
                  onClose={() => setFollowing(false)}
                />
              ) : (
                <div className="flex flex-wrap gap-2 border-t border-slate-800/80 px-5 py-3">
                  {result.share && (
                    <button
                      type="button"
                      onClick={openShare}
                      className="bg-primary text-primary-foreground flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-bold hover:opacity-90"
                    >
                      <Share2 className="h-3.5 w-3.5" />
                      Open {liveShareScreen(result.share)}
                    </button>
                  )}
                  {result.invoice && (
                    <button
                      type="button"
                      onClick={() => void createInvoice()}
                      disabled={invoicing}
                      className="bg-primary text-primary-foreground flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-bold hover:opacity-90 disabled:opacity-60"
                    >
                      <FileText className="h-3.5 w-3.5" />
                      {invoicing ? LIVE_INVOICE_CREATING : LIVE_INVOICE_CREATE}
                    </button>
                  )}
                  {result.note && (
                    <button
                      type="button"
                      onClick={() => void saveNote()}
                      disabled={saving}
                      className="bg-primary text-primary-foreground flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-bold hover:opacity-90 disabled:opacity-60"
                    >
                      <Check className="h-3.5 w-3.5" />
                      {saving ? LIVE_NOTE_SAVING : LIVE_NOTE_SAVE}
                    </button>
                  )}
                  {result.command && (
                    <button
                      type="button"
                      onClick={() => void confirmCommand()}
                      disabled={saving}
                      className="bg-primary text-primary-foreground flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-bold hover:opacity-90 disabled:opacity-60"
                    >
                      <Check className="h-3.5 w-3.5" />
                      {saving
                        ? LIVE_COMMAND_SAVING
                        : result.command.confirmLabel}
                    </button>
                  )}
                  {result.broadcast && (
                    <button
                      type="button"
                      onClick={reviewBroadcast}
                      disabled={!chosen}
                      className="bg-primary text-primary-foreground flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-bold hover:opacity-90 disabled:opacity-50"
                    >
                      <Megaphone className="h-3.5 w-3.5" />
                      Review and send
                    </button>
                  )}
                  {result.followUp && (
                    <button
                      type="button"
                      onClick={() => {
                        stopListening();
                        setFollowing(true);
                      }}
                      disabled={!chosen}
                      className="bg-primary text-primary-foreground flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-bold hover:opacity-90 disabled:opacity-50"
                    >
                      <MessageCircle className="h-3.5 w-3.5" />
                      {chosen ? LIVE_FOLLOW_UP_START : LIVE_FOLLOW_UP_NOBODY}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void copyResult()}
                    className="flex h-8 items-center gap-1.5 rounded-md border border-slate-700 px-3 text-xs font-semibold text-slate-200 hover:bg-slate-800"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    {copied ? 'Copied' : 'Copy'}
                  </button>
                  <button
                    type="button"
                    onClick={startShare}
                    disabled={sharing}
                    className="flex h-8 items-center gap-1.5 rounded-md border border-slate-700 px-3 text-xs font-semibold text-slate-200 hover:bg-slate-800 disabled:opacity-60"
                  >
                    <Share2 className="h-3.5 w-3.5" />
                    {sharing ? 'Preparing' : 'Share'}
                  </button>
                  <button
                    type="button"
                    onClick={sendResultToChat}
                    className="flex h-8 items-center gap-1.5 rounded-md border border-slate-700 px-3 text-xs font-semibold text-slate-200 hover:bg-slate-800"
                  >
                    <MessageSquareText className="h-3.5 w-3.5" />
                    Send to Helper chat
                  </button>
                </div>
              )}
            </div>
          )}
          <div
            className={cn(
              'grid shrink-0 transition-[grid-template-rows,opacity] duration-200 motion-reduce:transition-none',
              expanded && waving
                ? 'grid-rows-[1fr] opacity-100'
                : 'grid-rows-[0fr] opacity-0'
            )}
          >
            <div className="min-h-0 overflow-hidden">
              {expanded && waving && (
                <button
                  type="button"
                  onClick={onWords}
                  aria-label="Show less"
                  className="flex w-full flex-col items-center gap-1.5 px-4 pt-1.5 pb-1"
                >
                  <span className="h-1 w-8 rounded-full bg-slate-600" />
                  <LiveVoiceWave
                    levelRef={levelRef}
                    count={60}
                    className="h-7"
                  />
                </button>
              )}
            </div>
          </div>
          {typing && (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                runTurn(draft, false);
              }}
              className="m-1.5 mb-0 flex shrink-0 items-end gap-2 rounded-2xl bg-slate-900 p-2"
            >
              <ClearableTextarea
                autoFocus
                rows={Math.min(
                  expanded ? 8 : 3,
                  Math.ceil(draft.length / 38) || 1
                )}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onFocus={() => setExpanded(true)}
                onKeyDown={(event) => {
                  if (
                    event.key !== 'Enter' ||
                    event.shiftKey ||
                    event.nativeEvent.isComposing
                  ) {
                    return;
                  }
                  event.preventDefault();
                  runTurn(draft, false);
                }}
                maxLength={LIVE_MAX_MESSAGE_CHARS}
                placeholder="Type what you want done"
                aria-label="Task for the Helper"
                className={cn(
                  'field-sizing-content min-w-0 flex-1 resize-none [scrollbar-width:thin] overflow-y-auto bg-transparent px-2 py-1 text-sm leading-relaxed text-white transition-[max-height] duration-200 placeholder:text-slate-500 focus:outline-none motion-reduce:transition-none',
                  expanded ? 'max-h-56' : 'max-h-20'
                )}
              />
              <button
                type="submit"
                disabled={!draft.trim()}
                aria-label="Send task"
                className="bg-primary text-primary-foreground flex h-8 w-8 shrink-0 items-center justify-center rounded-full disabled:opacity-40"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          )}
          <div className="flex shrink-0 items-center gap-2 py-1.5 pr-1.5 pl-3">
            <span className="relative shrink-0">
              {micOpen && (
                <span
                  aria-hidden
                  data-slot="live-mic-pulse"
                  className="bg-primary absolute inset-0 animate-ping rounded-full opacity-75 motion-reduce:hidden"
                />
              )}
              <button
                type="button"
                onClick={onMic}
                disabled={working || phase === 'understanding'}
                aria-label={micLabel}
                className={cn(
                  'bg-primary/15 text-primary relative flex h-8 w-8 items-center justify-center rounded-full',
                  phase === 'hearing' && 'bg-primary text-primary-foreground'
                )}
              >
                {working || phase === 'understanding' ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Mic className="h-4 w-4" />
                )}
              </button>
            </span>
            <div className="min-w-0 flex-1" aria-live="polite">
              <button
                type="button"
                onClick={onWords}
                aria-expanded={expanded}
                className="block w-full cursor-pointer text-left"
              >
                <span
                  className={cn(
                    'block text-sm font-bold text-white',
                    working
                      ? expanded
                        ? 'max-h-56 overflow-y-auto'
                        : 'line-clamp-3'
                      : 'truncate'
                  )}
                >
                  {label}
                </span>
                {micOpen && !expanded ? (
                  <LiveVoiceWave
                    levelRef={levelRef}
                    count={24}
                    className="mt-0.5 h-4 w-fit"
                  />
                ) : (
                  (caption || micOpen || hint) && (
                    <span
                      className={cn(
                        'block text-xs text-slate-400',
                        !expanded && 'line-clamp-2'
                      )}
                    >
                      {caption ??
                        hint ??
                        (phase === 'hearing'
                          ? 'Tap the mic when done.'
                          : 'Say what you need. Tap the mic to stop.')}
                    </span>
                  )
                )}
              </button>
            </div>
            {working ? (
              <button
                type="button"
                onClick={stopTurn}
                className="flex h-8 items-center gap-1.5 rounded-full bg-rose-600 px-3 text-xs font-bold text-white hover:bg-rose-500"
              >
                <Square className="h-3 w-3 fill-current" />
                Stop
              </button>
            ) : (
              <>
                {shown == null && (
                  <button
                    type="button"
                    onClick={() => openResult(0)}
                    aria-label="Show earlier results"
                    className="flex h-8 w-8 items-center justify-center rounded-full text-slate-400 hover:bg-slate-800 hover:text-white"
                  >
                    <History className="h-4 w-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    stopListening();
                    setTyping((open) => !open);
                  }}
                  aria-label="Type instead"
                  aria-pressed={typing}
                  className="flex h-8 w-8 items-center justify-center rounded-full text-slate-400 hover:bg-slate-800 hover:text-white"
                >
                  <Keyboard className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={toggleMuted}
                  aria-label={
                    muted ? 'Read results aloud' : 'Stop reading aloud'
                  }
                  className="flex h-8 w-8 items-center justify-center rounded-full text-slate-400 hover:bg-slate-800 hover:text-white"
                >
                  {muted ? (
                    <VolumeX className="h-4 w-4" />
                  ) : (
                    <Volume2 className="h-4 w-4" />
                  )}
                </button>
              </>
            )}
            <button
              type="button"
              onClick={stopLive}
              aria-label="End Helper Live"
              className="flex h-8 w-8 items-center justify-center rounded-full text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
      <LogCallPrompt
        dial={dial}
        onOpenChange={(next) => {
          if (!next) setDial(null);
        }}
        onLogged={(contactId) => {
          void queryClient.invalidateQueries({
            queryKey: ['contact', contactId],
          });
        }}
      />
    </>
  );
}
