import { Ionicons } from '@expo/vector-icons';
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from 'expo-audio';
import * as Clipboard from 'expo-clipboard';
import { File } from 'expo-file-system';
import { router, usePathname, type Href } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Linking,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppDialog, showAppDialog } from '@/components/app-dialog';
import { ContactPickerSheet } from '@/components/contact-picker-sheet';
import { LiveFollowUp } from '@/components/live-follow-up';
import { InlineLoadError } from '@/components/load-error';
import { LivePeopleGroup } from '@/components/live-people-group';
import { LiveTextBox } from '@/components/live-text-box';
import {
  LiveMicPulse,
  LivePanel,
  LiveVoiceWave,
} from '@/components/live-voice-wave';
import {
  transcribeCopilotAudio,
  type CopilotAnswer,
  type CopilotTurn,
} from '@/lib/copilot';
import {
  LIVE_WAVE_HEIGHT,
  LIVE_WAVE_PANEL_HEIGHT,
  liveAppHref,
  liveDockBottom,
  liveResultMaxHeight,
  liveTuckedBottom,
  meteringLevel,
} from '@/lib/copilot-live';
import { commandQueryKeys } from '@/lib/copilot-command-queries';
import {
  createLiveInvoice,
  confirmLiveCommand,
  fetchLiveShareLinks,
  readLiveCallNumber,
  recordLiveShare,
  runCopilotLiveTurn,
  saveLiveNote,
} from '@/lib/copilot-live-transport';
import { useCallLog } from '@/lib/use-call-log';
import {
  readLiveMuted,
  saveLiveMuted,
  speakAloud,
  stopSpeaking,
} from '@/lib/copilot-speech';
import { friendlyError } from '@/lib/errors';
import { haptic } from '@/lib/haptics';
import { queryClient } from '@/lib/query';
import { radius, spacing, useTheme } from '@/lib/theme';
import { liveOpenRecord } from '@shared/lib/copilot/live/client';
import {
  LIVE_FOLLOW_UP_NOBODY,
  LIVE_FOLLOW_UP_START,
} from '@shared/lib/copilot/live/follow-up';
import {
  LIVE_INVOICE_CREATE,
  LIVE_INVOICE_CREATING,
  LIVE_INVOICE_FAILED,
} from '@shared/lib/copilot/live/invoice';
import {
  LIVE_SHARE_ANYWAY,
  LIVE_SHARE_CANCEL,
  LIVE_SHARE_LINKS_FAILED,
  LIVE_SHARE_NOT_RECORDED,
  LIVE_SHARE_SKIP,
  LIVE_SHARE_WHO,
  LIVE_SHARE_WHO_HINT,
  liveResultToShareText,
  liveShareChatUrl,
  liveShareListingIds,
  liveShareNothing,
  liveSharePeopleWarning,
  liveShareReady,
} from '@shared/lib/copilot/live/share-text';
import {
  LIVE_COMMAND_SAVING,
  liveCommandSaved,
  liveHistoryText,
} from '@shared/lib/copilot/live/command-card';
import {
  liveCallContactId,
  liveCallLabel,
} from '@shared/lib/copilot/live/call';
import {
  LIVE_NOTE_SAVE,
  LIVE_NOTE_SAVING,
  liveNoteSaved,
} from '@shared/lib/copilot/live/note';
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
} from '@shared/lib/copilot/live/protocol';
import { formatDateTime } from '@shared/lib/format/date';
import { offerBroadcastPrefill } from '@shared/lib/broadcasts/prefill';
import { askGreetingCompose } from '@shared/lib/greetings/live-compose';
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
} from '@shared/lib/copilot/live/results';
import {
  liveTickedPeople,
  markLivePersonSent,
  tickLiveGroup,
  tickLivePerson,
} from '@shared/lib/copilot/live/ticks';
import {
  createVoiceActivity,
  LISTEN_WINDOW_MS,
} from '@shared/lib/copilot/live/voice-activity';

type Phase = 'idle' | 'listening' | 'hearing' | 'understanding' | 'working';

const METER_INTERVAL_MS = 100;
const SPEECH_RECORDING = {
  sampleRate: 16_000,
  numberOfChannels: 1,
  bitRate: 32_000,
};
const SCREEN_SETTLE_MS = 700;
const SHEET_CLOSE_MS = 400;
const NOT_HEARD = 'I did not catch that. Tap the mic and say it again.';
const SPOKEN_MAX_CHARS = 400;

const wait = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

export function CopilotLive({
  onClose,
  onOpenHelper,
  onAnswer,
  results,
  onResult,
  onEditResult,
  onClearResults,
  onReloadResults,
  resultsState,
}: {
  results: LiveResultEntry[];
  onResult: (entry: LiveResultEntry) => void;
  onEditResult: (
    edit: (result: LiveResult, index: number) => LiveResult
  ) => void;
  onClearResults: () => Promise<void>;
  onReloadResults: () => void;
  resultsState: 'ready' | 'loading' | 'failed';
  onClose: () => void;
  onOpenHelper: () => void;
  onAnswer: (message: string, answer: CopilotAnswer) => void;
}) {
  const { colors, fonts: f, type } = useTheme();
  const insets = useSafeAreaInsets();
  const { height: screenHeight } = useWindowDimensions();
  const pathname = usePathname();
  const recorder = useAudioRecorder({
    ...RecordingPresets.HIGH_QUALITY,
    ...SPEECH_RECORDING,
    isMeteringEnabled: true,
  });
  const recorderState = useAudioRecorderState(recorder, METER_INTERVAL_MS);

  const [phase, setPhase] = useState<Phase>('idle');
  const [task, setTask] = useState<string | null>(null);
  const [caption, setCaption] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState<number | null>(null);
  const entry = shown == null ? null : (results[shown] ?? null);
  const result = entry?.result ?? null;
  const [expanded, setExpanded] = useState(false);
  const [typing, setTyping] = useState(false);
  const [draft, setDraft] = useState('');
  const [micBlocked, setMicBlocked] = useState(false);
  const [muted, setMuted] = useState(false);
  const [copied, setCopied] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [invoicing, setInvoicing] = useState(false);
  const [saving, setSaving] = useState(false);
  const draftRef = useRef<string | null>(null);
  const { startCall, callLogProps } = useCallLog({
    onNavigate: () => setShown(null),
  });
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

  const phaseRef = useRef<Phase>('idle');
  const pathnameRef = useRef(pathname);
  const aliveRef = useRef(true);
  const captureRef = useRef(0);
  const askingRef = useRef(false);
  const mutedRef = useRef(false);
  const turnRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const historyRef = useRef<CopilotTurn[]>([]);
  const activityRef = useRef(createVoiceActivity());
  const levelRef = useRef(0);
  const segmentAtRef = useRef(0);
  const busyRecorderRef = useRef(false);
  const opsRef = useRef<Promise<void>>(Promise.resolve());
  const turnActiveRef = useRef(false);

  const enter = useCallback((next: Phase) => {
    phaseRef.current = next;
    levelRef.current = 0;
    setPhase(next);
    if (next === 'listening') setExpanded(true);
    else if (next === 'idle' || next === 'working') setExpanded(false);
  }, []);

  const recorderOp = useCallback((op: () => Promise<void>) => {
    const next = opsRef.current.then(async () => {
      busyRecorderRef.current = true;
      try {
        await op();
      } finally {
        busyRecorderRef.current = false;
      }
    });
    opsRef.current = next.catch(() => {});
    return next;
  }, []);

  const stopListening = useCallback(() => {
    captureRef.current += 1;
    void recorderOp(async () => {
      await recorder.stop().catch(() => {});
      await setAudioModeAsync({ allowsRecording: false }).catch(() => {});
    });
    if (aliveRef.current && !turnActiveRef.current) enter('idle');
  }, [enter, recorder, recorderOp]);

  const startListening = useCallback(async () => {
    if (turnActiveRef.current) return;
    setTucked(false);
    stopListening();
    stopSpeaking();
    const capture = captureRef.current;
    const current = () => aliveRef.current && capture === captureRef.current;
    const blocked = (message: string) => {
      if (!current()) return;
      setMicBlocked(true);
      setTyping(true);
      setError(message);
      enter('idle');
    };
    try {
      askingRef.current = true;
      const { granted } = await requestRecordingPermissionsAsync().finally(
        () => {
          askingRef.current = false;
        }
      );
      if (!granted) {
        blocked(
          'Microphone access is off. Enable it in Settings, or type your task.'
        );
        return;
      }
      await recorderOp(async () => {
        if (!current()) return;
        await setAudioModeAsync({
          allowsRecording: true,
          playsInSilentMode: true,
        });
        await recorder.prepareToRecordAsync();
        if (!current()) return;
        recorder.record();
        activityRef.current.reset();
        segmentAtRef.current = Date.now();
        setMicBlocked(false);
        setTyping(false);
        setError(null);
        setCaption(null);
        enter('listening');
      });
    } catch {
      blocked("Couldn't start the microphone. Type your task instead.");
    }
  }, [enter, recorder, recorderOp, stopListening]);

  useEffect(() => {
    if (pathnameRef.current === pathname) return;
    pathnameRef.current = pathname;
    queueMicrotask(() => setTucked(true));
    if (!turnActiveRef.current) queueMicrotask(stopListening);
  }, [pathname, stopListening]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'background' || askingRef.current) return;
      stopListening();
      stopSpeaking();
    });
    return () => subscription.remove();
  }, [stopListening]);

  const openResult = (index: number) => {
    stopListening();
    setCopied(false);
    setFollowing(false);
    setShown(index);
  };

  const play = useCallback(
    async (turn: number, message: string, event: LiveEvent) => {
      if (turn !== turnRef.current || !aliveRef.current) return;
      if (event.type === 'task') setTask(event.title);
      else if (event.type === 'status') setCaption(event.text);
      else if (event.type === 'navigate') {
        const href = liveAppHref(event.navigateTo);
        if (!href) return;
        setCaption(`Opening ${event.label}`);
        haptic.tap();
        router.push(href as Href);
        await wait(SCREEN_SETTLE_MS);
      } else if (event.type === 'result') {
        haptic.success();
        onResult({
          id: event.id,
          at: event.at,
          task: message,
          result: event.result,
        });
        setCopied(false);
        setFollowing(false);
        const share = event.result.share;
        const shareHref = share ? liveAppHref(share.navigateTo) : null;
        if (share && shareHref) {
          setCaption(`Opening ${liveShareScreen(share)}`);
          setShown(null);
          if (share.compose) askGreetingCompose(share.navigateTo);
          router.push(shareHref as Href);
          await wait(SCREEN_SETTLE_MS);
        } else {
          setShown(0);
        }
        draftRef.current = event.result.command?.id ?? null;
        historyRef.current.push({
          role: 'assistant',
          text: liveHistoryText(event.result),
        });
      } else if (event.type === 'answer') {
        onAnswer(message, event.answer as CopilotAnswer);
      } else if (event.type === 'error') {
        haptic.warn();
        setError(event.message);
      } else if (event.type === 'done') {
        setTask(null);
        setCaption(null);
        abortRef.current = null;
      }
    },
    [onAnswer, onResult]
  );

  const runTurn = useCallback(
    (raw: string, viaVoice: boolean, picked?: LivePicked) => {
      const message = raw.trim().slice(0, LIVE_MAX_MESSAGE_CHARS);
      if (!message) return;
      const screen = result && !picked ? liveScreenGroups(result) : [];
      const open = liveOpenRecord(pathnameRef.current);
      const turn = turnRef.current + 1;
      turnRef.current = turn;
      turnActiveRef.current = true;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      queueRef.current = Promise.resolve();
      stopListening();
      stopSpeaking();
      setShareFor(null);
      setWarnedFor(null);
      setFollowing(false);
      setTucked(false);
      setError(null);
      setTask(message);
      setCaption('Thinking');
      setTyping(false);
      setDraft('');
      enter('working');
      const history = historyRef.current.slice(-6);
      historyRef.current.push({ role: 'user', text: message });

      let handedOver = false;
      let spoken: string | null = null;
      const onEvent = (event: LiveEvent) => {
        if (event.type === 'result') {
          spoken = (
            event.result.text ||
            event.result.summary ||
            event.result.title
          ).slice(0, SPOKEN_MAX_CHARS);
        }
        if (event.type === 'answer') handedOver = true;
        queueRef.current = queueRef.current.then(() =>
          play(turn, message, event)
        );
        if (event.type === 'done') {
          void queueRef.current.then(() => {
            if (turn !== turnRef.current || handedOver) return;
            turnActiveRef.current = false;
            enter('idle');
            if (spoken && !mutedRef.current && aliveRef.current) {
              void speakAloud(spoken);
            }
          });
        }
      };

      runCopilotLiveTurn(
        {
          message,
          pathname: pathnameRef.current,
          history,
          viaVoice,
          ...(screen.length ? { screen } : {}),
          ...(picked ? { picked } : {}),
          ...(open ? { open } : {}),
          ...(draftRef.current ? { draft: draftRef.current } : {}),
        },
        onEvent,
        controller.signal
      ).catch((err) => {
        if (controller.signal.aborted) return;
        onEvent({
          type: 'error',
          message: friendlyError(
            err instanceof Error ? err.message : String(err)
          ),
        });
        onEvent({ type: 'done' });
      });
    },
    [enter, play, result, stopListening]
  );

  const finishUtterance = useCallback(async () => {
    if (turnActiveRef.current) return;
    const capture = captureRef.current;
    const stale = () =>
      !aliveRef.current ||
      turnActiveRef.current ||
      capture !== captureRef.current;
    enter('understanding');
    setCaption('Writing down what you said');
    let base64 = '';
    try {
      await recorderOp(async () => {
        await recorder.stop();
        await setAudioModeAsync({ allowsRecording: false });
        if (recorder.uri) base64 = await new File(recorder.uri).base64();
      });
      if (stale()) return;
      if (base64.length < 2000) {
        enter('idle');
        return;
      }
      const voice = await transcribeCopilotAudio({
        base64,
        mimeType: 'audio/mp4',
      });
      if (stale()) return;
      if (!voice.transcript) {
        setCaption(NOT_HEARD);
        enter('idle');
      } else if (voice.autoSend === true && voice.direct === true) {
        runTurn(voice.transcript, true);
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
  }, [enter, recorder, recorderOp, runTurn]);

  useEffect(() => {
    aliveRef.current = true;
    const boot = async () => {
      const startMuted = await readLiveMuted();
      if (!aliveRef.current) return;
      mutedRef.current = startMuted;
      setMuted(startMuted);
      await startListening();
    };
    void boot();
    return () => {
      aliveRef.current = false;
      turnRef.current += 1;
      abortRef.current?.abort();
      stopListening();
      stopSpeaking();
    };
  }, [startListening, stopListening]);

  useEffect(() => {
    const current = phaseRef.current;
    if (
      !recorderState.isRecording ||
      busyRecorderRef.current ||
      (current !== 'listening' && current !== 'hearing')
    ) {
      return;
    }
    const now = Date.now();
    const level = meteringLevel(recorderState.metering);
    levelRef.current = level;
    const signal = activityRef.current.push(level, now);
    if (signal === 'speech-start') {
      setCaption(null);
      setError(null);
      enter('hearing');
    } else if (signal === 'speech-end') {
      void finishUtterance();
    } else if (
      !activityRef.current.speaking() &&
      now - segmentAtRef.current > LISTEN_WINDOW_MS
    ) {
      stopListening();
    }
  }, [
    recorderState.metering,
    recorderState.durationMillis,
    recorderState.isRecording,
    enter,
    finishUtterance,
    stopListening,
  ]);

  const stopTurn = () => {
    haptic.tap();
    turnRef.current += 1;
    turnActiveRef.current = false;
    abortRef.current?.abort();
    abortRef.current = null;
    setTask(null);
    setCaption(null);
    enter('idle');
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
  const resultTop = insets.top + spacing.lg;
  const dockBottom = liveDockBottom(pathname, insets.bottom);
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
    haptic.tap();
    if (phase === 'hearing') void finishUtterance();
    else if (phase === 'listening') stopListening();
    else void startListening();
  };
  const onWords = () => {
    if (phase === 'idle' && !typing) {
      onMic();
      return;
    }
    haptic.tap();
    setExpanded((open) => !open);
  };
  const toggleMuted = () => {
    haptic.tap();
    const next = !muted;
    mutedRef.current = next;
    setMuted(next);
    saveLiveMuted(next);
    if (next) stopSpeaking();
  };
  const copyResult = async () => {
    if (!result) return;
    haptic.tap();
    try {
      await Clipboard.setStringAsync(liveResultToText(result));
      setCopied(true);
    } catch {
      setError('Could not copy the result.');
    }
  };
  const shareResult = async (contactId?: string) => {
    if (!result || sharing) return;
    haptic.tap();
    const ids = liveShareListingIds(result);
    setShareFor(null);
    setWarnedFor(null);
    setError(null);
    setSharing(true);
    try {
      // The share screen cannot open over a sheet that is still closing.
      const [made] = await Promise.all([
        ids.length ? fetchLiveShareLinks(result.title, ids, contactId) : null,
        ids.length ? wait(SHEET_CLOSE_MS) : null,
      ]);
      if (made && !made.links) {
        setError(made.error ?? LIVE_SHARE_LINKS_FAILED);
        return;
      }
      const links = made?.links ?? null;
      if (contactId && !links?.recipient) {
        setError(LIVE_SHARE_LINKS_FAILED);
        return;
      }
      const message = liveResultToShareText(result, links);
      if (!message) {
        setError(liveShareNothing(links));
        return;
      }
      const chatUrl = liveShareChatUrl(links, message);
      if (chatUrl) await Linking.openURL(chatUrl);
      else {
        const outcome = await Share.share({ message });
        if (outcome.action === Share.dismissedAction) return;
      }
      if (links?.recipient) {
        setCaption(liveShareReady(links));
        if (!(await recordLiveShare(links))) setError(LIVE_SHARE_NOT_RECORDED);
      }
    } catch {
      setError('Could not open the share screen. Use Copy instead.');
    } finally {
      setSharing(false);
    }
  };
  const startShare = () => {
    if (!result || sharing) return;
    if (!liveShareListingIds(result).length) {
      if (liveSharePeopleWarning(result)) {
        haptic.warn();
        setWarnedFor(entry);
      } else void shareResult();
      return;
    }
    haptic.tap();
    setShareFor(entry);
  };
  const reviewBroadcast = () => {
    if (!result?.broadcast || !offerBroadcastPrefill(result.broadcast)) {
      setError('That broadcast could not be opened. Ask for it again.');
      return;
    }
    haptic.tap();
    setShown(null);
    router.push('/(app)/broadcast-new');
  };
  const confirmCommand = async () => {
    const command = result?.command;
    if (!result || !command || saving) return;
    haptic.tap();
    stopListening();
    setError(null);
    setSaving(true);
    const made = await confirmLiveCommand(command);
    setSaving(false);
    if ('error' in made) {
      haptic.warn();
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
    onEditResult((kept) =>
      kept.command?.id === command.id
        ? liveCommandSaved(kept, made.navigateTo)
        : kept
    );
    for (const key of commandQueryKeys(command.type)) {
      void queryClient.invalidateQueries({ queryKey: [key] });
    }
    haptic.success();
  };
  const callContact = async (contactId: string) => {
    if (calling) return;
    haptic.tap();
    stopListening();
    setError(null);
    setCalling(contactId);
    const contact = await readLiveCallNumber(contactId);
    setCalling(null);
    if ('error' in contact) {
      haptic.warn();
      setError(contact.error);
      return;
    }
    startCall(contact);
  };
  const saveNote = async () => {
    const note = result?.note;
    if (!result || !note || saving) return;
    haptic.tap();
    stopListening();
    setError(null);
    setSaving(true);
    const made = await saveLiveNote(note);
    setSaving(false);
    if ('error' in made) {
      haptic.warn();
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
    onEditResult((kept) =>
      kept.note?.id === note.id ? liveNoteSaved(kept, made.navigateTo) : kept
    );
    for (const key of ['contact-notes', 'contact-recent-note']) {
      void queryClient.invalidateQueries({ queryKey: [key, note.contactId] });
    }
    haptic.success();
  };
  const createInvoice = async () => {
    if (!result?.invoice || invoicing) return;
    haptic.tap();
    stopListening();
    setError(null);
    setInvoicing(true);
    const made = await createLiveInvoice(result.invoice);
    setInvoicing(false);
    const href = 'error' in made ? null : liveAppHref(made.navigateTo);
    if (!href) {
      haptic.warn();
      setError('error' in made ? made.error : LIVE_INVOICE_FAILED);
      return;
    }
    haptic.success();
    setShown(null);
    router.push(href as Href);
  };
  const openRecord = (navigateTo: string) => {
    const href = liveAppHref(navigateTo);
    if (!href) return;
    haptic.tap();
    setShown(null);
    router.push(href as Href);
  };
  const clearHistory = async () => {
    setError(null);
    try {
      await onClearResults();
      setShown(null);
    } catch {
      setError(LIVE_HISTORY_CLEAR_FAILED);
    }
  };
  const askToClear = () => {
    haptic.tap();
    showAppDialog({
      title: `${LIVE_HISTORY_CLEAR}?`,
      message: LIVE_HISTORY_CLEAR_ASK,
      actions: [
        { label: 'Cancel', variant: 'muted', onPress: () => {} },
        {
          label: LIVE_HISTORY_CLEAR,
          variant: 'destructive',
          onPress: () => void clearHistory(),
        },
      ],
    });
  };
  const chosen =
    result?.broadcast?.contactIds.length ??
    (result ? liveTickedPeople(result).length : 0);
  const editShown = (edit: (shownResult: LiveResult) => LiveResult) =>
    onEditResult((kept, index) => (index === shown ? edit(kept) : kept));
  const openShare = () => {
    const href = result?.share ? liveAppHref(result.share.navigateTo) : null;
    if (!href) return;
    haptic.tap();
    setShown(null);
    router.push(href as Href);
  };
  const sendResultToChat = () => {
    if (!entry) return;
    haptic.tap();
    onAnswer(entry.task, { reply: liveResultToText(entry.result) });
  };

  return (
    <View
      pointerEvents="box-none"
      style={[StyleSheet.absoluteFill, styles.layer]}
      testID="copilot-live"
    >
      <AppDialog {...callLogProps} />
      <ContactPickerSheet
        visible={choosing}
        onClose={() => setShareFor(null)}
        title={LIVE_SHARE_WHO}
        hint={LIVE_SHARE_WHO_HINT}
        skipLabel={LIVE_SHARE_SKIP}
        onSkip={() => void shareResult()}
        onSelect={(contact) => void shareResult(contact.id)}
        recentWhenEmpty
      />

      {small ? (
        <Pressable
          onPress={() => {
            haptic.tap();
            setTucked(false);
          }}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Show Helper Live"
          testID="copilot-live-tucked"
          style={[
            styles.tucked,
            {
              bottom: liveTuckedBottom(pathname, insets.bottom),
              backgroundColor: colors.surfaceWell,
              borderColor: colors.primary,
            },
          ]}
        >
          <Ionicons name="mic-outline" size={20} color={colors.primary} />
        </Pressable>
      ) : null}
      <View
        pointerEvents="box-none"
        style={[
          styles.dock,
          { top: resultTop, bottom: dockBottom },
          small && styles.hidden,
        ]}
      >
        {error ? (
          <Text
            style={[
              type.caption,
              styles.error,
              { color: colors.onDanger, backgroundColor: colors.danger },
            ]}
          >
            {error}
          </Text>
        ) : null}
        {working ? null : (
          <Pressable
            onPress={() => {
              haptic.tap();
              onOpenHelper();
            }}
            hitSlop={6}
            accessibilityRole="button"
            testID="copilot-live-helper"
            style={[
              styles.helperLink,
              {
                backgroundColor: colors.surfaceWell,
                borderColor: colors.glassBorder,
              },
            ]}
          >
            <Ionicons
              name="chatbubbles-outline"
              size={14}
              color={colors.primary}
            />
            <Text
              style={{
                color: colors.text,
                fontFamily: f.semibold,
                fontSize: 12.5,
              }}
            >
              Guides and chat
            </Text>
          </Pressable>
        )}
        <View
          style={[
            styles.shell,
            {
              backgroundColor: colors.surfaceWell,
              borderColor: colors.primary,
            },
          ]}
        >
          {shown != null && !result ? (
            <View
              style={[
                styles.card,
                styles.resultHeader,
                { borderBottomColor: colors.border },
              ]}
            >
              <View style={styles.flex}>
                {resultsState === 'ready' ? (
                  <>
                    <Text
                      style={{
                        color: colors.text,
                        fontFamily: f.bold,
                        fontSize: 16,
                      }}
                    >
                      {LIVE_HISTORY_EMPTY}
                    </Text>
                    <Text
                      style={[
                        type.bodySmall,
                        { color: colors.textMuted, marginTop: 4 },
                      ]}
                    >
                      {LIVE_HISTORY_EMPTY_HINT}
                    </Text>
                  </>
                ) : resultsState === 'failed' ? (
                  <InlineLoadError
                    label={LIVE_HISTORY_FAILED}
                    onRetry={onReloadResults}
                  />
                ) : (
                  <View style={styles.loading}>
                    <ActivityIndicator size="small" color={colors.primary} />
                    <Text style={[type.bodySmall, { color: colors.textMuted }]}>
                      {LIVE_HISTORY_LOADING}
                    </Text>
                  </View>
                )}
              </View>
              <Pressable
                onPress={() => setShown(null)}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel="Close history"
              >
                <Ionicons name="close" size={20} color={colors.textFaint} />
              </Pressable>
            </View>
          ) : null}
          {result ? (
            <View
              accessibilityLabel="Helper result"
              testID="copilot-live-card"
              style={[
                styles.card,
                {
                  maxHeight: liveResultMaxHeight(
                    screenHeight,
                    resultTop,
                    dockBottom
                  ),
                  borderBottomColor: colors.border,
                },
              ]}
            >
              <View style={styles.resultHeader}>
                <View style={styles.flex}>
                  {entry?.task ? (
                    <Text
                      style={[
                        type.caption,
                        { color: colors.textMuted, marginBottom: 4 },
                      ]}
                    >
                      You asked: {entry.task}
                    </Text>
                  ) : null}
                  {entry?.at ? (
                    <Text
                      style={[
                        type.caption,
                        { color: colors.textFaint, marginBottom: 4 },
                      ]}
                    >
                      {formatDateTime(entry.at)}
                    </Text>
                  ) : null}
                  <Text
                    style={{
                      color: colors.text,
                      fontFamily: f.bold,
                      fontSize: 16,
                    }}
                  >
                    {result.title}
                  </Text>
                  {result.summary ? (
                    <Text
                      style={[
                        type.bodySmall,
                        { color: colors.textMuted, marginTop: 4 },
                      ]}
                    >
                      {result.summary}
                    </Text>
                  ) : null}
                </View>
                <Pressable
                  onPress={() => {
                    setFollowing(false);
                    setShown(null);
                  }}
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel="Close result"
                >
                  <Ionicons name="close" size={20} color={colors.textFaint} />
                </Pressable>
              </View>
              {shown != null && results.length > 1 ? (
                <View style={styles.pager}>
                  <Pressable
                    onPress={() => openResult(shown + 1)}
                    disabled={shown >= results.length - 1}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel="Earlier result"
                    style={{ opacity: shown >= results.length - 1 ? 0.3 : 1 }}
                  >
                    <Ionicons
                      name="chevron-back"
                      size={18}
                      color={colors.textMuted}
                    />
                  </Pressable>
                  <Text style={[type.caption, { color: colors.textMuted }]}>
                    {liveResultPosition(shown, results.length)}
                  </Text>
                  <Pressable
                    onPress={() => openResult(shown - 1)}
                    disabled={shown === 0}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel="Later result"
                    style={{ opacity: shown === 0 ? 0.3 : 1 }}
                  >
                    <Ionicons
                      name="chevron-forward"
                      size={18}
                      color={colors.textMuted}
                    />
                  </Pressable>
                </View>
              ) : null}
              <ScrollView
                style={[styles.resultScroll, stepping && styles.hidden]}
                contentContainerStyle={styles.resultBody}
              >
                {result.text ? (
                  <Text
                    selectable
                    style={[
                      type.bodySmall,
                      { color: colors.text, lineHeight: 21 },
                    ]}
                  >
                    {result.text}
                  </Text>
                ) : null}
                {result.groups.map((group, groupIndex) => (
                  <View key={groupIndex} style={styles.group}>
                    {result.broadcast || result.followUp ? (
                      <LivePeopleGroup
                        key={`${entry?.task}:${shown}:${groupIndex}`}
                        group={group}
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
                      <>
                        {group.heading ? (
                          <Text
                            style={[
                              type.caption,
                              styles.heading,
                              { color: colors.textFaint },
                            ]}
                          >
                            {group.heading}
                          </Text>
                        ) : null}
                        {group.items.map((item, itemIndex) => {
                          const href = liveAppHref(item.navigateTo);
                          const choice =
                            result.pick && item.ref ? item.ref : null;
                          const callId = liveCallContactId(result, item);
                          return (
                            <View key={itemIndex} style={styles.callRow}>
                              <Pressable
                                disabled={!href && !choice}
                                onPress={() => {
                                  if (choice && result.pick) {
                                    haptic.tap();
                                    runTurn(result.pick.task, false, choice);
                                    return;
                                  }
                                  if (!href) return;
                                  haptic.tap();
                                  setShown(null);
                                  router.push(href as Href);
                                }}
                                accessibilityRole="button"
                                style={[
                                  styles.item,
                                  styles.flex,
                                  {
                                    borderColor: colors.border,
                                    backgroundColor: colors.surfaceSunken,
                                  },
                                ]}
                              >
                                <View style={styles.flex}>
                                  <Text
                                    numberOfLines={1}
                                    style={{
                                      color: colors.text,
                                      fontFamily: f.semibold,
                                      fontSize: 14,
                                    }}
                                  >
                                    {item.label}
                                  </Text>
                                  {item.subtitle ? (
                                    <Text
                                      numberOfLines={2}
                                      style={[
                                        type.caption,
                                        { color: colors.textMuted },
                                      ]}
                                    >
                                      {item.subtitle}
                                    </Text>
                                  ) : null}
                                </View>
                                {href || choice ? (
                                  <Ionicons
                                    name="chevron-forward"
                                    size={16}
                                    color={colors.textFaint}
                                  />
                                ) : null}
                              </Pressable>
                              {callId ? (
                                <Pressable
                                  onPress={() => void callContact(callId)}
                                  disabled={calling !== null}
                                  accessibilityRole="button"
                                  accessibilityLabel={liveCallLabel(item)}
                                  hitSlop={4}
                                  style={[
                                    styles.callButton,
                                    {
                                      borderColor: colors.border,
                                      backgroundColor: colors.surfaceSunken,
                                      opacity: calling !== null ? 0.6 : 1,
                                    },
                                  ]}
                                >
                                  <Ionicons
                                    name="call-outline"
                                    size={18}
                                    color={colors.primary}
                                  />
                                </Pressable>
                              ) : null}
                            </View>
                          );
                        })}
                      </>
                    )}
                    {group.total != null && group.total > group.items.length ? (
                      <Text style={[type.caption, { color: colors.textMuted }]}>
                        Showing {group.items.length} of {group.total}.
                      </Text>
                    ) : null}
                    {group.seeAll && liveAppHref(group.seeAll.navigateTo) ? (
                      <Pressable
                        onPress={() => {
                          const href = liveAppHref(group.seeAll?.navigateTo);
                          if (!href) return;
                          haptic.tap();
                          setShown(null);
                          router.push(href as Href);
                        }}
                        hitSlop={6}
                        accessibilityRole="button"
                        style={styles.seeAll}
                      >
                        <Text
                          style={{
                            color: colors.primary,
                            fontFamily: f.bold,
                            fontSize: 13,
                          }}
                        >
                          {group.seeAll.label}
                        </Text>
                        <Ionicons
                          name="chevron-forward"
                          size={14}
                          color={colors.primary}
                        />
                      </Pressable>
                    ) : null}
                  </View>
                ))}
                {result.notes.length ? (
                  <View
                    style={[
                      styles.notes,
                      { backgroundColor: colors.warningSoft },
                    ]}
                  >
                    {result.notes.map((note, index) => (
                      <Text
                        key={index}
                        style={[type.caption, { color: colors.warning }]}
                      >
                        {note}
                      </Text>
                    ))}
                  </View>
                ) : null}
                <Pressable
                  onPress={askToClear}
                  hitSlop={8}
                  accessibilityRole="button"
                >
                  <Text style={[type.caption, { color: colors.textFaint }]}>
                    {LIVE_HISTORY_CLEAR}
                  </Text>
                </Pressable>
              </ScrollView>
              {stepping && result.followUp ? (
                <LiveFollowUp
                  result={result}
                  followUp={result.followUp}
                  onSent={(contactId) => {
                    const { broadcastId } = result.followUp!;
                    onEditResult((kept) =>
                      kept.followUp?.broadcastId === broadcastId
                        ? markLivePersonSent(kept, contactId)
                        : kept
                    );
                  }}
                  onClose={() => setFollowing(false)}
                />
              ) : shareWarning ? (
                <View
                  style={[styles.confirm, { borderTopColor: colors.border }]}
                >
                  <Text style={[type.bodySmall, { color: colors.warning }]}>
                    {shareWarning}
                  </Text>
                  <View style={styles.confirmRow}>
                    <Pressable
                      onPress={() => {
                        haptic.tap();
                        setWarnedFor(null);
                      }}
                      accessibilityRole="button"
                      style={[
                        styles.action,
                        {
                          borderColor: colors.primary,
                          backgroundColor: colors.primary,
                        },
                      ]}
                    >
                      <Text
                        style={{
                          color: colors.onPrimary,
                          fontFamily: f.bold,
                          fontSize: 12.5,
                        }}
                      >
                        {LIVE_SHARE_CANCEL}
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={() => void shareResult()}
                      disabled={sharing}
                      accessibilityRole="button"
                      style={[styles.action, { borderColor: colors.border }]}
                    >
                      <Text
                        style={{
                          color: colors.text,
                          fontFamily: f.semibold,
                          fontSize: 12.5,
                        }}
                      >
                        {LIVE_SHARE_ANYWAY}
                      </Text>
                    </Pressable>
                  </View>
                </View>
              ) : (
                <View
                  style={[styles.actions, { borderTopColor: colors.border }]}
                >
                  {result.share ? (
                    <Pressable
                      onPress={openShare}
                      accessibilityRole="button"
                      style={[
                        styles.action,
                        {
                          borderColor: colors.primary,
                          backgroundColor: colors.primary,
                        },
                      ]}
                    >
                      <Ionicons
                        name="share-social-outline"
                        size={14}
                        color={colors.onPrimary}
                      />
                      <Text
                        style={{
                          color: colors.onPrimary,
                          fontFamily: f.bold,
                          fontSize: 12.5,
                        }}
                      >
                        Open {liveShareScreen(result.share)}
                      </Text>
                    </Pressable>
                  ) : null}
                  {result.invoice ? (
                    <Pressable
                      onPress={() => void createInvoice()}
                      disabled={invoicing}
                      accessibilityRole="button"
                      accessibilityState={{
                        disabled: invoicing,
                        busy: invoicing,
                      }}
                      style={[
                        styles.action,
                        {
                          borderColor: colors.primary,
                          backgroundColor: colors.primary,
                          opacity: invoicing ? 0.6 : 1,
                        },
                      ]}
                    >
                      <Ionicons
                        name="document-text-outline"
                        size={14}
                        color={colors.onPrimary}
                      />
                      <Text
                        style={{
                          color: colors.onPrimary,
                          fontFamily: f.bold,
                          fontSize: 12.5,
                        }}
                      >
                        {invoicing
                          ? LIVE_INVOICE_CREATING
                          : LIVE_INVOICE_CREATE}
                      </Text>
                    </Pressable>
                  ) : null}
                  {result.note ? (
                    <Pressable
                      onPress={() => void saveNote()}
                      disabled={saving}
                      accessibilityRole="button"
                      accessibilityState={{ disabled: saving, busy: saving }}
                      style={[
                        styles.action,
                        {
                          borderColor: colors.primary,
                          backgroundColor: colors.primary,
                          opacity: saving ? 0.6 : 1,
                        },
                      ]}
                    >
                      <Ionicons
                        name="checkmark"
                        size={14}
                        color={colors.onPrimary}
                      />
                      <Text
                        style={{
                          color: colors.onPrimary,
                          fontFamily: f.bold,
                          fontSize: 12.5,
                        }}
                      >
                        {saving ? LIVE_NOTE_SAVING : LIVE_NOTE_SAVE}
                      </Text>
                    </Pressable>
                  ) : null}
                  {result.command ? (
                    <Pressable
                      onPress={() => void confirmCommand()}
                      disabled={saving}
                      accessibilityRole="button"
                      accessibilityState={{ disabled: saving, busy: saving }}
                      style={[
                        styles.action,
                        {
                          borderColor: colors.primary,
                          backgroundColor: colors.primary,
                          opacity: saving ? 0.6 : 1,
                        },
                      ]}
                    >
                      <Ionicons
                        name="checkmark"
                        size={14}
                        color={colors.onPrimary}
                      />
                      <Text
                        style={{
                          color: colors.onPrimary,
                          fontFamily: f.bold,
                          fontSize: 12.5,
                        }}
                      >
                        {saving
                          ? LIVE_COMMAND_SAVING
                          : result.command.confirmLabel}
                      </Text>
                    </Pressable>
                  ) : null}
                  {result.broadcast ? (
                    <Pressable
                      onPress={reviewBroadcast}
                      disabled={!chosen}
                      accessibilityRole="button"
                      accessibilityState={{ disabled: !chosen }}
                      style={[
                        styles.action,
                        {
                          borderColor: colors.primary,
                          backgroundColor: colors.primary,
                          opacity: chosen ? 1 : 0.5,
                        },
                      ]}
                    >
                      <Ionicons
                        name="megaphone-outline"
                        size={14}
                        color={colors.onPrimary}
                      />
                      <Text
                        style={{
                          color: colors.onPrimary,
                          fontFamily: f.bold,
                          fontSize: 12.5,
                        }}
                      >
                        Review and send
                      </Text>
                    </Pressable>
                  ) : null}
                  {result.followUp ? (
                    <Pressable
                      onPress={() => {
                        haptic.tap();
                        stopListening();
                        setFollowing(true);
                      }}
                      disabled={!chosen}
                      accessibilityRole="button"
                      accessibilityState={{ disabled: !chosen }}
                      style={[
                        styles.action,
                        {
                          borderColor: colors.primary,
                          backgroundColor: colors.primary,
                          opacity: chosen ? 1 : 0.5,
                        },
                      ]}
                    >
                      <Ionicons
                        name="logo-whatsapp"
                        size={14}
                        color={colors.onPrimary}
                      />
                      <Text
                        style={{
                          color: colors.onPrimary,
                          fontFamily: f.bold,
                          fontSize: 12.5,
                        }}
                      >
                        {chosen ? LIVE_FOLLOW_UP_START : LIVE_FOLLOW_UP_NOBODY}
                      </Text>
                    </Pressable>
                  ) : null}
                  {(
                    [
                      [copied ? 'Copied' : 'Copy', 'copy-outline', copyResult],
                      [
                        sharing ? 'Preparing' : 'Share',
                        'share-outline',
                        startShare,
                      ],
                      ['Helper chat', 'chatbubble-outline', sendResultToChat],
                    ] as const
                  ).map(([text, icon, onPress]) => (
                    <Pressable
                      key={icon}
                      onPress={() => void onPress()}
                      accessibilityRole="button"
                      accessibilityLabel={
                        icon === 'chatbubble-outline'
                          ? 'Send to Helper chat'
                          : text
                      }
                      style={[styles.action, { borderColor: colors.border }]}
                    >
                      <Ionicons
                        name={icon}
                        size={14}
                        color={colors.textMuted}
                      />
                      <Text
                        style={{
                          color: colors.text,
                          fontFamily: f.semibold,
                          fontSize: 12.5,
                        }}
                      >
                        {text}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              )}
            </View>
          ) : null}
          <LivePanel open={expanded && waving} height={LIVE_WAVE_PANEL_HEIGHT}>
            <Pressable
              onPress={onWords}
              accessibilityRole="button"
              accessibilityLabel="Show less"
              style={styles.wavePanel}
            >
              <View
                style={[styles.handle, { backgroundColor: colors.textFaint }]}
              />
              {waving ? (
                <LiveVoiceWave
                  levelRef={levelRef}
                  count={52}
                  height={LIVE_WAVE_HEIGHT}
                />
              ) : null}
            </Pressable>
          </LivePanel>
          {typing ? (
            <View
              style={[styles.typing, { backgroundColor: colors.primarySoft }]}
            >
              <LiveTextBox
                value={draft}
                onChangeText={setDraft}
                onSubmit={() => runTurn(draft, false)}
                open={expanded}
                onTouch={() => setExpanded(true)}
              />
              <Pressable
                onPress={() => runTurn(draft, false)}
                disabled={!draft.trim()}
                accessibilityRole="button"
                accessibilityLabel="Send task"
                style={[
                  styles.round,
                  {
                    backgroundColor: colors.primary,
                    opacity: draft.trim() ? 1 : 0.4,
                  },
                ]}
              >
                <Ionicons name="arrow-up" size={16} color={colors.onPrimary} />
              </Pressable>
            </View>
          ) : null}
          <View style={styles.bar}>
            <View>
              {micOpen ? <LiveMicPulse /> : null}
              <Pressable
                onPress={onMic}
                disabled={working || phase === 'understanding'}
                accessibilityRole="button"
                accessibilityLabel={micLabel}
                style={[
                  styles.round,
                  {
                    backgroundColor:
                      phase === 'hearing' ? colors.primary : colors.primarySoft,
                  },
                ]}
              >
                {working || phase === 'understanding' ? (
                  <ActivityIndicator size="small" color={colors.primary} />
                ) : (
                  <Ionicons
                    name={phase === 'idle' ? 'mic-outline' : 'mic'}
                    size={16}
                    color={
                      phase === 'hearing' ? colors.onPrimary : colors.primary
                    }
                  />
                )}
              </Pressable>
            </View>
            <Pressable
              onPress={onWords}
              accessibilityRole="button"
              accessibilityState={{ expanded }}
              accessibilityLiveRegion="polite"
              style={styles.flex}
            >
              <Text
                numberOfLines={working ? (expanded ? undefined : 3) : 1}
                style={{ color: colors.text, fontFamily: f.bold, fontSize: 14 }}
              >
                {label}
              </Text>
              {micOpen && !expanded ? (
                <LiveVoiceWave
                  levelRef={levelRef}
                  count={26}
                  height={16}
                  style={styles.smallWave}
                />
              ) : caption || micOpen || hint ? (
                <Text
                  numberOfLines={expanded ? undefined : 2}
                  style={[type.caption, { color: colors.textMuted }]}
                >
                  {caption ??
                    hint ??
                    (phase === 'hearing'
                      ? 'Tap the mic when done.'
                      : 'Say what you need. Tap the mic to stop.')}
                </Text>
              ) : null}
            </Pressable>
            {working ? (
              <Pressable
                onPress={stopTurn}
                accessibilityRole="button"
                style={[styles.stop, { backgroundColor: colors.danger }]}
              >
                <Ionicons name="stop" size={12} color={colors.onDanger} />
                <Text
                  style={{
                    color: colors.onDanger,
                    fontFamily: f.bold,
                    fontSize: 12,
                  }}
                >
                  Stop
                </Text>
              </Pressable>
            ) : (
              <>
                {shown == null ? (
                  <Pressable
                    onPress={() => {
                      haptic.tap();
                      openResult(0);
                    }}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel="Show earlier results"
                    style={styles.icon}
                  >
                    <Ionicons
                      name="time-outline"
                      size={18}
                      color={colors.textMuted}
                    />
                  </Pressable>
                ) : null}
                <Pressable
                  onPress={() => {
                    stopListening();
                    setTyping((open) => !open);
                  }}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel="Type instead"
                  style={styles.icon}
                >
                  <Ionicons
                    name="keypad-outline"
                    size={18}
                    color={colors.textMuted}
                  />
                </Pressable>
                <Pressable
                  onPress={toggleMuted}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={
                    muted ? 'Read results aloud' : 'Stop reading aloud'
                  }
                  style={styles.icon}
                >
                  <Ionicons
                    name={muted ? 'volume-mute-outline' : 'volume-high-outline'}
                    size={18}
                    color={colors.textMuted}
                  />
                </Pressable>
              </>
            )}
            <Pressable
              onPress={() => {
                haptic.tap();
                onClose();
              }}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="End Helper Live"
              style={styles.icon}
            >
              <Ionicons name="close" size={18} color={colors.textMuted} />
            </Pressable>
          </View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  layer: { zIndex: 50, elevation: 50 },
  flex: { flex: 1, minWidth: 0 },
  confirm: { borderTopWidth: 1, padding: spacing.md, gap: spacing.sm },
  confirmRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  tucked: {
    position: 'absolute',
    right: spacing.md,
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderRadius: 22,
    elevation: 10,
  },
  dock: {
    position: 'absolute',
    left: spacing.md,
    right: spacing.md,
    justifyContent: 'flex-end',
    gap: spacing.sm,
  },
  shell: { flexShrink: 1, borderWidth: 1, borderRadius: 24, elevation: 10 },
  helperLink: {
    alignSelf: 'flex-end',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: spacing.md,
    height: 32,
    elevation: 10,
  },
  wavePanel: {
    height: LIVE_WAVE_PANEL_HEIGHT,
    alignItems: 'center',
    gap: 6,
    paddingTop: 6,
    paddingHorizontal: spacing.md,
  },
  handle: { width: 32, height: 4, borderRadius: 2, opacity: 0.4 },
  smallWave: { alignSelf: 'flex-start', marginTop: 2 },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: 6,
    paddingLeft: 8,
    paddingRight: 6,
  },
  round: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  icon: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 999,
    paddingHorizontal: 12,
    height: 32,
  },
  typing: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: spacing.sm,
    borderRadius: 18,
    margin: 6,
    marginBottom: 0,
    padding: 6,
    paddingLeft: spacing.md,
  },
  error: {
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    overflow: 'hidden',
  },
  card: {
    flexShrink: 1,
    borderBottomWidth: 1,
    borderTopLeftRadius: 23,
    borderTopRightRadius: 23,
    overflow: 'hidden',
  },
  resultHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
    padding: spacing.md,
  },
  loading: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  resultScroll: { flexGrow: 0, flexShrink: 1 },
  hidden: { display: 'none' },
  pager: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.sm,
  },
  resultBody: {
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.md,
    gap: spacing.md,
  },
  group: { gap: 6 },
  heading: { textTransform: 'uppercase', letterSpacing: 0.5 },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
  },
  callRow: { flexDirection: 'row', alignItems: 'stretch', gap: 6 },
  callButton: {
    width: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderRadius: radius.md,
  },
  seeAll: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    borderTopWidth: 1,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  action: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: 10,
    height: 32,
  },
  notes: {
    borderRadius: radius.md,
    padding: spacing.sm,
    gap: 2,
  },
});
