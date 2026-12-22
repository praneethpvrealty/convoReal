import { Ionicons } from '@expo/vector-icons';
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from 'expo-audio';
import { File } from 'expo-file-system';
import { router, usePathname, type Href } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  transcribeCopilotAudio,
  type CopilotAnswer,
  type CopilotTurn,
} from '@/lib/copilot';
import { liveAppHref, meteringLevel } from '@/lib/copilot-live';
import { runCopilotLiveTurn } from '@/lib/copilot-live-transport';
import { friendlyError } from '@/lib/errors';
import { haptic } from '@/lib/haptics';
import { radius, spacing, useTheme } from '@/lib/theme';
import {
  liveResultToText,
  LIVE_MAX_MESSAGE_CHARS,
  type LiveEvent,
} from '@shared/lib/copilot/live/protocol';
import {
  liveResultPosition,
  type LiveResultEntry,
} from '@shared/lib/copilot/live/results';
import { createVoiceActivity } from '@shared/lib/copilot/live/voice-activity';

type Phase = 'idle' | 'listening' | 'hearing' | 'understanding' | 'working';

const METER_INTERVAL_MS = 100;
const IDLE_SEGMENT_MS = 8000;
const SCREEN_SETTLE_MS = 700;

const wait = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

export function CopilotLive({
  onClose,
  onAnswer,
  results,
  onResult,
}: {
  results: LiveResultEntry[];
  onResult: (entry: LiveResultEntry) => void;
  onClose: () => void;
  onAnswer: (message: string, answer: CopilotAnswer) => void;
}) {
  const { colors, fonts: f, type } = useTheme();
  const insets = useSafeAreaInsets();
  const pathname = usePathname();
  const recorder = useAudioRecorder({
    ...RecordingPresets.HIGH_QUALITY,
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
  const [typing, setTyping] = useState(false);
  const [draft, setDraft] = useState('');
  const [micReady, setMicReady] = useState(false);

  const phaseRef = useRef<Phase>('idle');
  const pathnameRef = useRef(pathname);
  const aliveRef = useRef(true);
  const micReadyRef = useRef(false);
  const turnRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const historyRef = useRef<CopilotTurn[]>([]);
  const activityRef = useRef(createVoiceActivity());
  const segmentAtRef = useRef(0);
  const busyRecorderRef = useRef(false);
  const opsRef = useRef<Promise<void>>(Promise.resolve());
  const turnActiveRef = useRef(false);

  const enter = useCallback((next: Phase) => {
    phaseRef.current = next;
    setPhase(next);
  }, []);

  useEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname]);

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

  const beginSegment = useCallback(
    () =>
      recorderOp(async () => {
        if (!aliveRef.current || !micReadyRef.current) return;
        try {
          if (recorder.isRecording) await recorder.stop();
          if (turnActiveRef.current) return;
          await setAudioModeAsync({
            allowsRecording: true,
            playsInSilentMode: true,
          });
          await recorder.prepareToRecordAsync();
          if (turnActiveRef.current || !aliveRef.current) return;
          recorder.record();
          activityRef.current.reset();
          segmentAtRef.current = Date.now();
          enter('listening');
        } catch {
          micReadyRef.current = false;
          setMicReady(false);
          setTyping(true);
          setError("Couldn't start the microphone. Type your task instead.");
          if (!turnActiveRef.current) enter('idle');
        }
      }),
    [enter, recorder, recorderOp]
  );

  const pauseRecorder = useCallback(
    () =>
      recorderOp(async () => {
        try {
          if (recorder.isRecording) await recorder.stop();
        } catch {}
      }),
    [recorder, recorderOp]
  );

  const resumeListening = useCallback(() => {
    if (!aliveRef.current || turnActiveRef.current) return;
    if (micReadyRef.current) void beginSegment();
    else enter('idle');
  }, [beginSegment, enter]);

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
        onResult({ task: message, result: event.result });
        setShown(0);
        historyRef.current.push({
          role: 'assistant',
          text: liveResultToText(event.result).slice(0, LIVE_MAX_MESSAGE_CHARS),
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
    (raw: string, viaVoice: boolean) => {
      const message = raw.trim().slice(0, LIVE_MAX_MESSAGE_CHARS);
      if (!message) {
        resumeListening();
        return;
      }
      const turn = turnRef.current + 1;
      turnRef.current = turn;
      turnActiveRef.current = true;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      queueRef.current = Promise.resolve();
      void pauseRecorder();
      setShown(null);
      setError(null);
      setTask(message);
      setCaption('Thinking');
      setTyping(false);
      setDraft('');
      enter('working');
      const history = historyRef.current.slice(-6);
      historyRef.current.push({ role: 'user', text: message });

      let handedOver = false;
      const onEvent = (event: LiveEvent) => {
        if (event.type === 'answer') handedOver = true;
        queueRef.current = queueRef.current.then(() =>
          play(turn, message, event)
        );
        if (event.type === 'done') {
          void queueRef.current.then(() => {
            if (turn !== turnRef.current || handedOver) return;
            turnActiveRef.current = false;
            resumeListening();
          });
        }
      };

      runCopilotLiveTurn(
        { message, pathname: pathnameRef.current, history, viaVoice },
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
    [enter, pauseRecorder, play, resumeListening]
  );

  const finishUtterance = useCallback(async () => {
    if (turnActiveRef.current) return;
    enter('understanding');
    let base64 = '';
    try {
      await recorderOp(async () => {
        if (!recorder.isRecording) return;
        await recorder.stop();
        if (recorder.uri) base64 = await new File(recorder.uri).base64();
      });
      if (!aliveRef.current || turnActiveRef.current) return;
      if (base64.length < 2000) {
        resumeListening();
        return;
      }
      const voice = await transcribeCopilotAudio({
        base64,
        mimeType: 'audio/mp4',
      });
      if (!aliveRef.current || turnActiveRef.current) return;
      if (!voice.transcript) {
        setCaption('I did not catch that. Say it again.');
        resumeListening();
      } else if (voice.autoSend === true) {
        runTurn(voice.transcript, true);
      } else {
        setDraft(voice.transcript);
        setTyping(true);
        setCaption('Is this what you said? Edit it and send.');
        resumeListening();
      }
    } catch {
      if (!aliveRef.current || turnActiveRef.current) return;
      setCaption('I did not catch that. Say it again.');
      resumeListening();
    }
  }, [enter, recorder, recorderOp, resumeListening, runTurn]);

  useEffect(() => {
    aliveRef.current = true;
    const boot = async () => {
      try {
        const { granted } = await requestRecordingPermissionsAsync();
        if (!aliveRef.current) return;
        if (!granted) {
          setTyping(true);
          setError(
            'Microphone access is off. Enable it in Settings, or type your task.'
          );
          return;
        }
        micReadyRef.current = true;
        setMicReady(true);
        await beginSegment();
      } catch {
        if (!aliveRef.current) return;
        setTyping(true);
        setError("Couldn't start the microphone. Type your task instead.");
      }
    };
    void boot();
    return () => {
      aliveRef.current = false;
      turnRef.current += 1;
      abortRef.current?.abort();
      void (async () => {
        try {
          if (recorder.isRecording) await recorder.stop();
          await setAudioModeAsync({ allowsRecording: false });
        } catch {}
      })();
    };
  }, [beginSegment, recorder]);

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
    const signal = activityRef.current.push(
      meteringLevel(recorderState.metering),
      now
    );
    if (signal === 'speech-start') {
      setCaption(null);
      setError(null);
      enter('hearing');
    } else if (signal === 'speech-end') {
      void finishUtterance();
    } else if (
      !activityRef.current.speaking() &&
      now - segmentAtRef.current > IDLE_SEGMENT_MS
    ) {
      void beginSegment();
    }
  }, [
    recorderState.metering,
    recorderState.durationMillis,
    recorderState.isRecording,
    beginSegment,
    enter,
    finishUtterance,
  ]);

  const stopTurn = () => {
    haptic.tap();
    turnRef.current += 1;
    turnActiveRef.current = false;
    abortRef.current?.abort();
    abortRef.current = null;
    setTask(null);
    setCaption(null);
    resumeListening();
  };

  const working = phase === 'working';
  const label = working
    ? (task ?? 'Working')
    : phase === 'hearing'
      ? 'Hearing you'
      : phase === 'understanding'
        ? 'Understanding'
        : phase === 'listening'
          ? 'Listening'
          : micReady
            ? 'One moment'
            : 'Type a task';
  const canFinish = phase === 'listening' || phase === 'hearing';

  return (
    <View
      pointerEvents="box-none"
      style={[StyleSheet.absoluteFill, styles.layer]}
      testID="copilot-live"
    >
      {result ? (
        <View
          style={[
            styles.result,
            {
              top: insets.top + spacing.lg,
              backgroundColor: colors.surfaceWell,
              borderColor: colors.glassBorder,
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
              <Text
                style={{ color: colors.text, fontFamily: f.bold, fontSize: 16 }}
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
              onPress={() => setShown(null)}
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
                onPress={() => setShown(shown + 1)}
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
                onPress={() => setShown(shown - 1)}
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
            style={styles.resultScroll}
            contentContainerStyle={styles.resultBody}
          >
            {result.groups.map((group, groupIndex) => (
              <View key={groupIndex} style={styles.group}>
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
                  return (
                    <Pressable
                      key={itemIndex}
                      disabled={!href}
                      onPress={() => {
                        if (!href) return;
                        haptic.tap();
                        setShown(null);
                        router.push(href as Href);
                      }}
                      accessibilityRole="button"
                      style={[
                        styles.item,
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
                            style={[type.caption, { color: colors.textMuted }]}
                          >
                            {item.subtitle}
                          </Text>
                        ) : null}
                      </View>
                      {href ? (
                        <Ionicons
                          name="chevron-forward"
                          size={16}
                          color={colors.textFaint}
                        />
                      ) : null}
                    </Pressable>
                  );
                })}
                {group.total != null && group.total > group.items.length ? (
                  <Text style={[type.caption, { color: colors.textMuted }]}>
                    Showing {group.items.length} of {group.total}.
                  </Text>
                ) : null}
              </View>
            ))}
            {result.notes.length ? (
              <View
                style={[styles.notes, { backgroundColor: colors.warningSoft }]}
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
          </ScrollView>
        </View>
      ) : null}

      <View
        pointerEvents="box-none"
        style={[styles.dock, { bottom: insets.bottom + spacing.lg }]}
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
        {typing ? (
          <View
            style={[
              styles.typing,
              {
                backgroundColor: colors.surfaceWell,
                borderColor: colors.glassBorder,
              },
            ]}
          >
            <TextInput
              autoFocus
              value={draft}
              onChangeText={setDraft}
              maxLength={LIVE_MAX_MESSAGE_CHARS}
              placeholder="Type what you want done"
              placeholderTextColor={colors.textFaint}
              accessibilityLabel="Task for the Helper"
              returnKeyType="send"
              onSubmitEditing={() => runTurn(draft, false)}
              style={[
                styles.input,
                { color: colors.text, fontFamily: f.regular },
              ]}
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
        <View
          style={[
            styles.bar,
            {
              backgroundColor: colors.surfaceWell,
              borderColor: colors.primary,
            },
          ]}
        >
          <Pressable
            onPress={() => {
              if (!canFinish) return;
              haptic.send();
              void finishUtterance();
            }}
            disabled={!canFinish}
            accessibilityRole="button"
            accessibilityLabel="Finish speaking"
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
                name="mic"
                size={16}
                color={phase === 'hearing' ? colors.onPrimary : colors.primary}
              />
            )}
          </Pressable>
          <View style={styles.flex} accessibilityLiveRegion="polite">
            <Text
              numberOfLines={working ? 3 : 1}
              style={{ color: colors.text, fontFamily: f.bold, fontSize: 14 }}
            >
              {label}
            </Text>
            {caption ? (
              <Text
                numberOfLines={1}
                style={[type.caption, { color: colors.textMuted }]}
              >
                {caption}
              </Text>
            ) : canFinish ? (
              <Text
                numberOfLines={1}
                style={[type.caption, { color: colors.textMuted }]}
              >
                Say what you need. Tap the mic when done.
              </Text>
            ) : null}
          </View>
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
              {results.length > 0 && shown == null ? (
                <Pressable
                  onPress={() => {
                    haptic.tap();
                    setShown(0);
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
                onPress={() => setTyping((open) => !open)}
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
  );
}

const styles = StyleSheet.create({
  layer: { zIndex: 50, elevation: 50 },
  flex: { flex: 1, minWidth: 0 },
  dock: {
    position: 'absolute',
    left: spacing.md,
    right: spacing.md,
    gap: spacing.sm,
  },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderWidth: 1,
    borderRadius: 24,
    paddingVertical: 6,
    paddingLeft: 8,
    paddingRight: 6,
    elevation: 10,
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
    alignItems: 'center',
    gap: spacing.sm,
    borderWidth: 1,
    borderRadius: radius.lg,
    padding: 6,
    paddingLeft: spacing.md,
  },
  input: { flex: 1, fontSize: 14, paddingVertical: 6 },
  error: {
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    overflow: 'hidden',
  },
  result: {
    position: 'absolute',
    left: spacing.md,
    right: spacing.md,
    maxHeight: '68%',
    borderWidth: 1,
    borderRadius: radius.lg,
    overflow: 'hidden',
    elevation: 12,
  },
  resultHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
    padding: spacing.md,
  },
  resultScroll: { flexGrow: 0, flexShrink: 1 },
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
  notes: {
    borderRadius: radius.md,
    padding: spacing.sm,
    gap: 2,
  },
});
