import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
} from 'expo-audio';
import { File } from 'expo-file-system';
import { router, usePathname, type Href } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ScrollViewInstance,
} from 'react-native';

import { ClearableTextInput } from '@/components/ui';
import { BottomSheet, sheetScrollArea } from '@/components/sheet';
import { CopilotEntityPicker } from '@/components/copilot-entity-picker';
import { CopilotEventCardFields } from '@/components/copilot-event-card';
import { TourBodyText } from '@/components/copilot-tour';
import { useAuthStore } from '@/lib/auth-store';
import { openCopilotDesktopWeb } from '@/lib/copilot-links';
import { commandHints } from '@shared/lib/copilot/command-hints';
import {
  commandCardCopy,
  isUpdateCommandType,
} from '@shared/lib/copilot/commands';
import { useT } from '@/lib/use-t';
import {
  askCopilot,
  appHrefForWebRoute,
  createSupportTicket,
  decideCopilotCommand,
  executeCopilotAction,
  fetchCommandsEnabled,
  fetchLiveEnabled,
  undoCopilotCommand,
  splitCopilotActions,
  sendCopilotFeedback,
  transcribeCopilotAudio,
  type CopilotAnswer,
  type CopilotActionProposal,
  type CopilotActionExecutionResult,
  type CopilotCoverage,
  type CopilotRecordChoice,
} from '@/lib/copilot';
import {
  activeCopilotEntityQuery,
  copilotEntitySymbol,
  insertCopilotEntity,
  type CopilotEntityReference,
  type CopilotEntitySuggestion,
} from '@/lib/copilot-entities';
import { MOBILE_TOURS } from '@/lib/copilot-tours';
import { openHelpCentre } from '@/lib/help-centre';
import { normalizeUiLanguage } from '@/lib/i18n';
import { friendlyError } from '@/lib/errors';
import { haptic } from '@/lib/haptics';
import { queryClient } from '@/lib/query';
import { radius, spacing, useTheme } from '@/lib/theme';
import { localizeMobileTour } from '@shared/lib/copilot/tour-copy';
import { heardCaption } from '@shared/lib/copilot/voice-quality';

type ActionState = 'pending' | 'running' | 'completed' | 'cancelled' | 'failed';
type VoicePhase = 'idle' | 'recording' | 'transcribing';

// ------------------------------------------------------------------
// The helper chat, mobile edition. Same brain as the web panel (the
// /api/copilot engine), different affordances per answer:
//   full      → answer text, plus a "Start guided tour" button when a
//               native tour covers it
//   web_only  → answer text + an "Open on desktop web" link
//   partial   → answer text + the support-team escalation underneath
//   none      → the support-team escalation front and centre
// Escalations file a help-desk ticket; the team answers back on the
// WhatsApp number or email the user picks here.
// ------------------------------------------------------------------

interface SheetTurn {
  role: 'user' | 'assistant';
  text: string;
  heard?: string;
  answer?: CopilotAnswer;
  question?: string;
  supportRef?: string;
  supportChannel?: 'whatsapp' | 'email';
  voted?: 'up' | 'down';
  actionState?: ActionState;
  /** A change to the card is open, so confirming waits for it. */
  actionEditing?: boolean;
  actionOutcome?: CopilotActionExecutionResult['outcome'];
  actionError?: string;
  actionLink?: string;
  actionUndoable?: boolean;
  undoState?: 'running' | 'done' | 'failed';
  undoError?: string;
  choiceMade?: string;
}

const SUGGESTIONS = [
  'How do I add a contact?',
  'Send message to many people',
  'Property views kaise dekhu?',
];

export function CopilotSheet({
  visible,
  onClose,
  onStartTour,
  onStartLive,
  handoff,
  onHandoffTaken,
}: {
  visible: boolean;
  onClose: () => void;
  onStartTour: (tourId: string) => void;
  onStartLive: () => void;
  handoff: { message: string; answer: CopilotAnswer } | null;
  onHandoffTaken: () => void;
}) {
  const { colors, fonts: f, type } = useTheme();
  const t = useT();
  const pathname = usePathname();
  const session = useAuthStore((s) => s.session);
  const language = useAuthStore((s) =>
    normalizeUiLanguage(s.profile?.active_ui_language)
  );
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const hint = commandHints(pathname, language);
  const { data: commandsEnabled } = useQuery({
    queryKey: ['copilot', 'commands-enabled'],
    queryFn: fetchCommandsEnabled,
    staleTime: 10 * 60_000,
  });

  const [turns, setTurns] = useState<SheetTurn[]>([]);
  const [input, setInput] = useState('');
  const [entities, setEntities] = useState<CopilotEntityReference[]>([]);
  const [busy, setBusy] = useState(false);
  const [showGuides, setShowGuides] = useState(true);
  const [supportFor, setSupportFor] = useState<number | null>(null);
  const [supportChannel, setSupportChannel] = useState<'whatsapp' | 'email'>(
    'whatsapp'
  );
  const [supportDest, setSupportDest] = useState('');
  const [supportBusy, setSupportBusy] = useState(false);
  const [copiedTurn, setCopiedTurn] = useState<number | null>(null);
  const [voicePhase, setVoicePhase] = useState<VoicePhase>('idle');
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [voiceNote, setVoiceNote] = useState<string | null>(null);
  const latestSendRef = useRef<{
    send: (raw: string, heard?: string | null) => Promise<void>;
    busy: boolean;
  } | null>(null);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const executingActionIdsRef = useRef(new Set<string>());
  const voicePrefixRef = useRef('');
  const voiceDraftRef = useRef(false);
  const activeEntity = activeCopilotEntityQuery(input, entities);

  useEffect(() => {
    const timer = setTimeout(
      () => scrollRef.current?.scrollToEnd({ animated: true }),
      80
    );
    return () => clearTimeout(timer);
  }, [turns.length, busy]);

  useEffect(() => {
    if (visible || voicePhase !== 'recording') return;
    void recorder.stop().catch(() => {});
    void setAudioModeAsync({ allowsRecording: false });
    setVoicePhase('idle');
  }, [recorder, visible, voicePhase]);

  const openSupport = (turnIndex: number) => {
    const phone = session?.user.phone;
    setSupportChannel(phone ? 'whatsapp' : 'email');
    setSupportDest(
      phone ? `+${phone.replace(/^\+/, '')}` : (session?.user.email ?? '')
    );
    setSupportFor(turnIndex);
  };

  const pickChannel = (channel: 'whatsapp' | 'email') => {
    setSupportChannel(channel);
    const phone = session?.user.phone;
    setSupportDest(
      channel === 'whatsapp'
        ? phone
          ? `+${phone.replace(/^\+/, '')}`
          : ''
        : (session?.user.email ?? '')
    );
  };

  const fileTicket = async (turnIndex: number) => {
    const turn = turns[turnIndex];
    if (!turn?.question || supportBusy) return;
    setSupportBusy(true);
    try {
      const { reference } = await createSupportTicket({
        question: turn.question,
        helperReply: turn.text,
        coverage: turn.answer?.coverage,
        pathname,
        channel: supportChannel,
        destination: supportDest.trim(),
      });
      haptic.success();
      setTurns((t) =>
        t.map((x, i) =>
          i === turnIndex ? { ...x, supportRef: reference, supportChannel } : x
        )
      );
      setSupportFor(null);
    } catch (err) {
      setTurns((t) => [
        ...t,
        {
          role: 'assistant',
          text: friendlyError(err instanceof Error ? err.message : String(err)),
        },
      ]);
    } finally {
      setSupportBusy(false);
    }
  };

  const appendAnswer = (message: string, answer: CopilotAnswer) => {
    const [firstAction, ...moreActions] = splitCopilotActions(answer);
    setTurns((t) => [
      ...t,
      {
        role: 'assistant',
        text: answer.reply,
        answer: { ...answer, action: firstAction },
        actionState: firstAction ? 'pending' : undefined,
        question: message,
      },
      ...moreActions.map((action, index): SheetTurn => {
        const text = `Item ${index + 2} of ${moreActions.length + 1}`;
        return {
          role: 'assistant',
          text,
          answer: { reply: text, coverage: 'full', action },
          actionState: 'pending',
        };
      }),
    ]);
  };

  useEffect(() => {
    if (!handoff) return;
    onHandoffTaken();
    setShowGuides(false);
    setTurns((t) => [...t, { role: 'user', text: handoff.message }]);
    appendAnswer(handoff.message, handoff.answer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handoff]);

  const { data: liveEnabled } = useQuery({
    queryKey: ['copilot', 'live-enabled'],
    queryFn: fetchLiveEnabled,
    staleTime: 10 * 60_000,
  });

  const send = async (
    raw: string,
    heard?: string | null,
    chosen?: CopilotEntityReference[]
  ) => {
    const message = raw.trim();
    if (!message || busy) return;
    if (!chosen) setInput('');
    setVoiceNote(null);
    setShowGuides(false);
    const history = turns
      .slice(-6)
      .map((t) => ({ role: t.role, text: t.text }));
    setTurns((t) => [
      ...t,
      { role: 'user', text: message, ...(heard ? { heard } : {}) },
    ]);
    const messageEntities = chosen ?? entities;
    const viaVoice = chosen ? false : voiceDraftRef.current;
    if (!chosen) {
      voiceDraftRef.current = false;
      setEntities([]);
    }
    setBusy(true);
    try {
      const answer = await askCopilot({
        message,
        pathname,
        history,
        entities: messageEntities,
        viaVoice,
      });
      appendAnswer(message, answer);
    } catch (err) {
      setTurns((t) => [
        ...t,
        {
          role: 'assistant',
          text: friendlyError(err instanceof Error ? err.message : String(err)),
        },
      ]);
      setShowGuides(true);
    } finally {
      setBusy(false);
    }
  };

  const chooseRecord = (turnIndex: number, choice: CopilotRecordChoice) => {
    const turn = turns[turnIndex];
    if (!turn?.question || turn.choiceMade || busy) return;
    haptic.tap();
    setTurns((current) =>
      current.map((item, index) =>
        index === turnIndex ? { ...item, choiceMade: choice.id } : item
      )
    );
    void send(turn.question, null, [
      { kind: choice.kind, id: choice.id, label: choice.label },
    ]);
  };

  const updateInput = (value: string) => {
    setInput(value);
    setEntities((current) =>
      current.filter((entity) =>
        value
          .toLocaleLowerCase()
          .includes(
            `${copilotEntitySymbol(entity.kind)}${entity.label}`.toLocaleLowerCase()
          )
      )
    );
  };

  const selectEntity = (entity: CopilotEntitySuggestion) => {
    if (!activeEntity) return;
    haptic.tap();
    setInput((value) => insertCopilotEntity(value, activeEntity, entity));
    setEntities((current) => [
      ...current.filter(
        (item) => !(item.kind === entity.kind && item.id === entity.id)
      ),
      { kind: entity.kind, id: entity.id, label: entity.label },
    ]);
  };

  useEffect(() => {
    latestSendRef.current = { send, busy };
  });

  const startVoice = async () => {
    setVoiceError(null);
    setVoiceNote(null);
    try {
      const { granted } = await requestRecordingPermissionsAsync();
      if (!granted) {
        setVoiceError(
          'Microphone access is needed for voice instructions. Enable it in Settings and try again.'
        );
        return;
      }
      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
      });
      await recorder.prepareToRecordAsync();
      voicePrefixRef.current = input.trim();
      recorder.record();
      haptic.tap();
      setVoicePhase('recording');
    } catch {
      setVoicePhase('idle');
      setVoiceError(
        "Couldn't start the microphone — it may be in use by another app."
      );
    }
  };

  const stopVoice = async () => {
    if (voicePhase !== 'recording') return;
    setVoicePhase('transcribing');
    setVoiceError(null);
    haptic.send();
    try {
      await recorder.stop();
      await setAudioModeAsync({ allowsRecording: false });
      if (!recorder.uri) throw new Error('Recording unavailable.');
      const base64 = await new File(recorder.uri).base64();
      if (base64.length < 2000) {
        throw new Error(
          'That recording was too short. Tap the mic and try again.'
        );
      }
      const voice = await transcribeCopilotAudio({
        base64,
        mimeType: 'audio/mp4',
      });
      const prefix = voicePrefixRef.current;
      const text = prefix ? `${prefix} ${voice.transcript}` : voice.transcript;
      const latest = latestSendRef.current;
      voiceDraftRef.current = true;
      haptic.success();
      if (voice.autoSend === true && latest && !latest.busy) {
        void latest.send(text, heardCaption(voice));
      } else {
        updateInput(text);
        setVoiceNote(voice.reviewNote ?? 'Check the text below and tap send.');
      }
    } catch (error) {
      haptic.warn();
      setVoiceError(
        friendlyError(error instanceof Error ? error.message : String(error))
      );
    } finally {
      setVoicePhase('idle');
    }
  };

  const updateActionTurn = (
    actionId: string,
    update: Partial<
      Pick<
        SheetTurn,
        | 'actionEditing'
        | 'actionState'
        | 'actionOutcome'
        | 'actionError'
        | 'actionLink'
        | 'actionUndoable'
        | 'undoState'
        | 'undoError'
      >
    >
  ) => {
    setTurns((current) =>
      current.map((turn) =>
        turn.answer?.action?.id === actionId ? { ...turn, ...update } : turn
      )
    );
  };

  /** Shows a changed card. A failure was about the card before the change. */
  const changeCard = (action: CopilotActionProposal) =>
    setTurns((current) =>
      current.map((turn) =>
        turn.answer?.action?.id === action.id
          ? {
              ...turn,
              answer: { ...turn.answer, action },
              ...(turn.actionState === 'failed'
                ? { actionState: 'pending' as const, actionError: undefined }
                : {}),
            }
          : turn
      )
    );

  const cancelAction = (actionId: string) => {
    if (executingActionIdsRef.current.has(actionId)) return;
    haptic.tap();
    const action = turns.find((item) => item.answer?.action?.id === actionId)
      ?.answer?.action;
    updateActionTurn(actionId, {
      actionState: 'cancelled',
      actionError: undefined,
    });
    if (action && 'fields' in action) {
      void decideCopilotCommand(action, 'cancel').catch(() => {});
    }
  };

  const recordQueryInvalidations = (type: string) =>
    type === 'update_property' || type === 'create_property'
      ? [
          queryClient.invalidateQueries({ queryKey: ['properties'] }),
          queryClient.invalidateQueries({ queryKey: ['property'] }),
          queryClient.invalidateQueries({ queryKey: ['property-edit'] }),
        ]
      : type === 'update_contact' || type === 'create_contact'
        ? [
            queryClient.invalidateQueries({ queryKey: ['contacts'] }),
            queryClient.invalidateQueries({ queryKey: ['contact'] }),
            queryClient.invalidateQueries({ queryKey: ['contact-counts'] }),
          ]
        : [];

  const undoAction = async (actionId: string) => {
    const turn = turns.find((item) => item.answer?.action?.id === actionId);
    const action = turn?.answer?.action;
    if (
      !action ||
      !isUpdateCommandType(action.type) ||
      turn.undoState === 'running' ||
      turn.undoState === 'done'
    ) {
      return;
    }
    haptic.tap();
    updateActionTurn(actionId, { undoState: 'running', undoError: undefined });
    try {
      await undoCopilotCommand({ id: action.id, type: action.type });
      updateActionTurn(actionId, { undoState: 'done' });
      void Promise.all(recordQueryInvalidations(action.type));
      haptic.success();
    } catch (error) {
      updateActionTurn(actionId, {
        undoState: 'failed',
        undoError: friendlyError(
          error instanceof Error ? error.message : String(error)
        ),
      });
      haptic.warn();
    }
  };

  const confirmAction = async (actionId: string) => {
    const turn = turns.find((item) => item.answer?.action?.id === actionId);
    const action = turn?.answer?.action;
    if (
      !action ||
      turn.actionEditing ||
      turn.actionState === 'running' ||
      turn.actionState === 'completed' ||
      turn.actionState === 'cancelled'
    ) {
      return;
    }
    if (executingActionIdsRef.current.has(actionId)) return;
    executingActionIdsRef.current.add(actionId);

    if (action.type === 'share_property') {
      const destination = appHrefForWebRoute(action.navigateTo);
      if (!destination) {
        executingActionIdsRef.current.delete(action.id);
        updateActionTurn(action.id, {
          actionState: 'failed',
          actionError: 'Could not open the property share flow.',
        });
        return;
      }
      haptic.tap();
      updateActionTurn(action.id, { actionState: 'completed' });
      onClose();
      setTimeout(() => router.push(destination as Href), 200);
      return;
    }

    updateActionTurn(action.id, {
      actionState: 'running',
      actionError: undefined,
    });
    if (action.type !== 'complete_event') {
      try {
        const result = await decideCopilotCommand(action, 'confirm');
        updateActionTurn(action.id, {
          actionState: 'completed',
          actionLink: result?.navigateTo,
          actionUndoable: result?.undoable ?? false,
        });
        void Promise.all([
          ...recordQueryInvalidations(action.type),
          queryClient.invalidateQueries({ queryKey: ['appointments'] }),
          queryClient.invalidateQueries({ queryKey: ['todos'] }),
          queryClient.invalidateQueries({ queryKey: ['overview'] }),
          queryClient.invalidateQueries({ queryKey: ['focus'] }),
          queryClient.invalidateQueries({ queryKey: ['contact-appointments'] }),
          queryClient.invalidateQueries({ queryKey: ['home-widget'] }),
        ]);
        haptic.success();
      } catch (error) {
        updateActionTurn(action.id, {
          actionState: 'failed',
          actionError: friendlyError(
            error instanceof Error ? error.message : String(error)
          ),
        });
        haptic.warn();
      } finally {
        executingActionIdsRef.current.delete(action.id);
      }
      return;
    }
    try {
      const result = await executeCopilotAction(action);
      updateActionTurn(action.id, {
        actionState: 'completed',
        actionOutcome: result.outcome,
      });
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: ['appointments'] }),
        queryClient.invalidateQueries({
          queryKey: ['appointment', action.entity.id],
        }),
        queryClient.invalidateQueries({ queryKey: ['overview'] }),
        queryClient.invalidateQueries({ queryKey: ['focus'] }),
        queryClient.invalidateQueries({ queryKey: ['contact-appointments'] }),
        queryClient.invalidateQueries({ queryKey: ['home-widget'] }),
      ]);
      haptic.success();
    } catch (error) {
      updateActionTurn(action.id, {
        actionState: 'failed',
        actionError: friendlyError(
          error instanceof Error ? error.message : String(error)
        ),
      });
      haptic.warn();
    } finally {
      executingActionIdsRef.current.delete(action.id);
    }
  };

  const actionChip = (
    label: string,
    icon: keyof typeof Ionicons.glyphMap,
    onPress: () => void,
    key?: string,
    subtitle?: string
  ) => (
    <Pressable
      key={key}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={subtitle ? `${label}, ${subtitle}` : label}
      style={[styles.actionChip, { backgroundColor: colors.primarySoft }]}
    >
      <Ionicons name={icon} size={14} color={colors.primary} />
      <View style={styles.actionChipText}>
        <Text
          style={[
            styles.actionChipLabel,
            { fontFamily: f.semibold, color: colors.primary },
          ]}
        >
          {label}
        </Text>
        {subtitle ? (
          <Text
            style={[
              styles.actionChipSubtitle,
              { fontFamily: f.medium, color: colors.primary },
            ]}
          >
            {subtitle}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );

  const copyTurn = async (turnIndex: number, text: string) => {
    await Clipboard.setStringAsync(text);
    haptic.tap();
    setCopiedTurn(turnIndex);
    setTimeout(() => {
      setCopiedTurn((current) => (current === turnIndex ? null : current));
    }, 1500);
  };

  const openDesktopWeb = async (url?: string) => {
    try {
      await openCopilotDesktopWeb(url);
    } catch {
      haptic.warn();
    }
  };

  return (
    <BottomSheet visible={visible} onClose={onClose} title={t('copilot.title')}>
      <ScrollView
        ref={scrollRef}
        style={sheetScrollArea}
        contentContainerStyle={styles.body}
        keyboardShouldPersistTaps="handled"
      >
        <View
          style={[
            styles.bubble,
            styles.assistantBubble,
            { backgroundColor: colors.surfaceSunken },
          ]}
        >
          <Text style={[type.bodySmall, { color: colors.text }]}>
            {t('copilot.greeting')}
          </Text>
        </View>

        {liveEnabled === true ? (
          <Pressable
            onPress={() => {
              haptic.tap();
              onStartLive();
            }}
            accessibilityRole="button"
            testID="copilot-live-start"
            style={[styles.liveStart, { borderColor: colors.primary }]}
          >
            <Ionicons name="mic" size={16} color={colors.primary} />
            <View style={styles.liveStartText}>
              <Text
                style={{
                  color: colors.text,
                  fontFamily: f.bold,
                  fontSize: 13.5,
                }}
              >
                Helper Live
              </Text>
              <Text style={[type.caption, { color: colors.textMuted }]}>
                Say what you need and watch it happen
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color={colors.primary} />
          </Pressable>
        ) : null}

        {turns.length === 0 ? (
          <View style={styles.chips}>
            {SUGGESTIONS.map((s) => (
              <Pressable
                key={s}
                onPress={() => void send(s)}
                accessibilityRole="button"
                style={[styles.chip, { borderColor: colors.border }]}
              >
                <Text
                  style={[
                    styles.chipLabel,
                    { fontFamily: f.medium, color: colors.textMuted },
                  ]}
                >
                  {s}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : null}

        {turns.length === 0 && commandsEnabled === true ? (
          <View
            style={[
              styles.hintBox,
              {
                borderColor: colors.border,
                backgroundColor: colors.surfaceSunken,
              },
            ]}
          >
            <View style={styles.hintHeading}>
              <Ionicons name="mic-outline" size={14} color={colors.primary} />
              <Text
                style={[
                  styles.chipLabel,
                  { fontFamily: f.semibold, color: colors.text },
                ]}
              >
                {hint.heading}
              </Text>
            </View>
            {hint.hints.map((text) => (
              <Text
                key={text}
                style={[
                  styles.chipLabel,
                  { fontFamily: f.regular, color: colors.textMuted },
                ]}
              >
                “{text}”
              </Text>
            ))}
            <Text
              style={[
                styles.hintNote,
                { fontFamily: f.regular, color: colors.textMuted },
              ]}
            >
              {hint.note}
            </Text>
          </View>
        ) : null}

        {turns.map((turn, i) => {
          const a = turn.answer;
          const coverage: CopilotCoverage | undefined = a?.coverage;
          const appHref = a?.navigateTo
            ? appHrefForWebRoute(a.navigateTo)
            : null;
          const showSupport =
            turn.role === 'assistant' &&
            !!turn.question &&
            !turn.supportRef &&
            (coverage === 'none' || coverage === 'partial');
          return (
            <View
              key={i}
              style={
                turn.role === 'user' ? styles.userWrap : styles.assistantWrap
              }
            >
              <View
                style={[
                  styles.bubble,
                  turn.role === 'user'
                    ? [styles.userBubble, { backgroundColor: colors.primary }]
                    : [
                        styles.assistantBubble,
                        { backgroundColor: colors.surfaceSunken },
                      ],
                ]}
              >
                <TourBodyText
                  text={turn.text}
                  color={turn.role === 'user' ? colors.onPrimary : colors.text}
                  boldColor={
                    turn.role === 'user' ? colors.onPrimary : colors.text
                  }
                  selectable
                />
                {turn.heard ? (
                  <Text
                    selectable
                    style={[
                      styles.heardCaption,
                      { color: colors.onPrimary, fontFamily: f.regular },
                    ]}
                  >
                    {turn.heard}
                  </Text>
                ) : null}
              </View>

              <Pressable
                onPress={() => void copyTurn(i, turn.text)}
                accessibilityRole="button"
                accessibilityLabel={
                  copiedTurn === i ? t('copilot.copied') : t('copilot.copy')
                }
                style={styles.copyAction}
              >
                <Ionicons
                  name={copiedTurn === i ? 'checkmark' : 'copy-outline'}
                  size={13}
                  color={copiedTurn === i ? colors.success : colors.textFaint}
                />
                <Text
                  style={[
                    styles.copyLabel,
                    {
                      color:
                        copiedTurn === i ? colors.success : colors.textFaint,
                      fontFamily: f.medium,
                    },
                  ]}
                >
                  {copiedTurn === i ? t('copilot.copied') : t('copilot.copy')}
                </Text>
              </Pressable>

              {turn.role === 'assistant' && a?.action ? (
                <View
                  style={[
                    styles.actionCard,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.glassBorder,
                    },
                  ]}
                >
                  <View style={styles.actionHeader}>
                    <View
                      style={[
                        styles.actionIcon,
                        { backgroundColor: colors.primarySoft },
                      ]}
                    >
                      <Ionicons
                        name={
                          a.action.type === 'complete_event' ||
                          a.action.type === 'create_event'
                            ? 'calendar-outline'
                            : a.action.type === 'create_task'
                              ? 'checkbox-outline'
                              : a.action.type === 'create_property'
                                ? 'business-outline'
                                : a.action.type === 'create_contact'
                                  ? 'person-add-outline'
                                  : isUpdateCommandType(a.action.type)
                                    ? 'create-outline'
                                    : 'share-social-outline'
                        }
                        size={17}
                        color={colors.primary}
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text
                        style={[
                          styles.actionTitle,
                          { color: colors.text, fontFamily: f.bold },
                        ]}
                      >
                        {a.action.title}
                      </Text>
                      <Text
                        style={[
                          styles.actionDescription,
                          { color: colors.textMuted, fontFamily: f.regular },
                        ]}
                      >
                        {a.action.description}
                      </Text>
                    </View>
                  </View>

                  {'event' in a.action && a.action.event ? (
                    <CopilotEventCardFields
                      action={a.action}
                      event={a.action.event}
                      locked={
                        turn.actionState !== 'pending' &&
                        turn.actionState !== 'failed'
                      }
                      onChange={changeCard}
                      onEditing={(actionEditing) =>
                        updateActionTurn(a.action!.id, { actionEditing })
                      }
                    />
                  ) : 'fields' in a.action ? (
                    <View
                      style={[
                        styles.commandFields,
                        { backgroundColor: colors.background },
                      ]}
                    >
                      {a.action.fields.map((field) => (
                        <View key={field.label} style={styles.commandField}>
                          <Text
                            style={[
                              styles.commandFieldLabel,
                              {
                                color: colors.textFaint,
                                fontFamily: f.semibold,
                              },
                            ]}
                          >
                            {field.label}
                          </Text>
                          <Text
                            selectable
                            style={[
                              styles.commandFieldValue,
                              { color: colors.text, fontFamily: f.medium },
                            ]}
                          >
                            {field.previous !== undefined ? (
                              <Text
                                style={{
                                  color: colors.textFaint,
                                  textDecorationLine: 'line-through',
                                }}
                              >
                                {field.previous}
                              </Text>
                            ) : null}
                            {field.previous !== undefined ? ' → ' : null}
                            {field.value}
                          </Text>
                        </View>
                      ))}
                    </View>
                  ) : null}

                  {turn.actionState === 'completed' && 'fields' in a.action ? (
                    <View style={styles.actionResult}>
                      <Ionicons
                        name="checkmark-circle"
                        size={16}
                        color={colors.success}
                      />
                      <Text
                        style={[
                          styles.actionResultText,
                          { color: colors.success, fontFamily: f.semibold },
                        ]}
                      >
                        {turn.undoState === 'done'
                          ? commandCardCopy(a.action.type).undone
                          : commandCardCopy(a.action.type).saved}
                      </Text>
                      {appHrefForWebRoute(turn.actionLink) ? (
                        <Pressable
                          accessibilityRole="link"
                          onPress={() => {
                            const destination = appHrefForWebRoute(
                              turn.actionLink
                            );
                            if (!destination) return;
                            onClose();
                            setTimeout(
                              () => router.push(destination as Href),
                              200
                            );
                          }}
                        >
                          <Text
                            style={[
                              styles.actionResultText,
                              { color: colors.primary, fontFamily: f.bold },
                            ]}
                          >
                            {commandCardCopy(a.action.type).open}
                          </Text>
                        </Pressable>
                      ) : null}
                      {turn.actionUndoable && turn.undoState !== 'done' ? (
                        <Pressable
                          accessibilityRole="button"
                          disabled={turn.undoState === 'running'}
                          onPress={() => void undoAction(a.action!.id)}
                        >
                          <Text
                            style={[
                              styles.actionResultText,
                              { color: colors.text, fontFamily: f.bold },
                            ]}
                          >
                            {turn.undoState === 'running' ? 'Undoing…' : 'Undo'}
                          </Text>
                        </Pressable>
                      ) : null}
                    </View>
                  ) : null}
                  {turn.actionState === 'completed' &&
                  turn.undoState === 'failed' ? (
                    <Text
                      style={[
                        styles.actionResultText,
                        { color: colors.danger, fontFamily: f.semibold },
                      ]}
                    >
                      {turn.undoError || 'Could not undo this.'}
                    </Text>
                  ) : null}
                  {turn.actionState === 'completed' &&
                  'fields' in a.action ? null : turn.actionState ===
                    'completed' ? (
                    <View style={styles.actionResult}>
                      <Ionicons
                        name="checkmark-circle"
                        size={16}
                        color={colors.success}
                      />
                      <Text
                        style={[
                          styles.actionResultText,
                          { color: colors.success, fontFamily: f.semibold },
                        ]}
                      >
                        {a.action.type === 'share_property'
                          ? 'The property share flow is ready. Nothing was sent automatically.'
                          : turn.actionOutcome === 'already_completed'
                            ? 'This event was already completed. No duplicate change was made.'
                            : 'Done — the calendar event is marked completed.'}
                      </Text>
                    </View>
                  ) : turn.actionState === 'cancelled' ? (
                    <Text
                      style={[
                        styles.actionResultText,
                        { color: colors.textFaint, fontFamily: f.medium },
                      ]}
                    >
                      Cancelled — nothing changed.
                    </Text>
                  ) : (
                    <>
                      {turn.actionState === 'failed' ? (
                        <View style={styles.actionResult}>
                          <Ionicons
                            name="warning-outline"
                            size={16}
                            color={colors.danger}
                          />
                          <Text
                            style={[
                              styles.actionResultText,
                              { color: colors.danger, fontFamily: f.medium },
                            ]}
                          >
                            {turn.actionError || 'Could not run this action.'}
                          </Text>
                        </View>
                      ) : null}
                      <View style={styles.actionButtons}>
                        <Pressable
                          onPress={() => void confirmAction(a.action!.id)}
                          disabled={
                            turn.actionState === 'running' || turn.actionEditing
                          }
                          accessibilityRole="button"
                          style={[
                            styles.actionConfirm,
                            {
                              backgroundColor: colors.primary,
                              opacity:
                                turn.actionState === 'running' ||
                                turn.actionEditing
                                  ? 0.5
                                  : 1,
                            },
                          ]}
                        >
                          {turn.actionState === 'running' ? (
                            <Ionicons
                              name="sync"
                              size={14}
                              color={colors.onPrimary}
                            />
                          ) : null}
                          <Text
                            style={[
                              styles.actionButtonLabel,
                              { color: colors.onPrimary, fontFamily: f.bold },
                            ]}
                          >
                            {turn.actionState === 'failed' &&
                            !(
                              'event' in a.action && a.action.event?.timeAssumed
                            )
                              ? 'Try again'
                              : a.action.confirmLabel}
                          </Text>
                        </Pressable>
                        <Pressable
                          onPress={() => cancelAction(a.action!.id)}
                          disabled={turn.actionState === 'running'}
                          accessibilityRole="button"
                          style={[
                            styles.actionCancel,
                            {
                              borderColor: colors.border,
                              opacity: turn.actionState === 'running' ? 0.5 : 1,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.actionButtonLabel,
                              {
                                color: colors.textMuted,
                                fontFamily: f.semibold,
                              },
                            ]}
                          >
                            {t('common.cancel')}
                          </Text>
                        </Pressable>
                      </View>
                    </>
                  )}
                </View>
              ) : null}

              {turn.role === 'assistant' && a ? (
                <View style={styles.actions}>
                  {(a.choices ?? [])
                    .filter(
                      (choice) =>
                        !turn.choiceMade || turn.choiceMade === choice.id
                    )
                    .map((choice) =>
                      actionChip(
                        choice.label,
                        choice.kind === 'contact'
                          ? 'person-outline'
                          : 'business-outline',
                        () => chooseRecord(i, choice),
                        `choice:${choice.kind}:${choice.id}`,
                        choice.subtitle || undefined
                      )
                    )}
                  {(a.links ?? []).map((link) => {
                    const destination = appHrefForWebRoute(link.navigateTo);
                    return destination
                      ? actionChip(
                          link.label,
                          'arrow-forward-outline',
                          () => {
                            onClose();
                            router.push(destination as Href);
                          },
                          `${link.label}:${link.navigateTo ?? link.appUrl}`,
                          link.subtitle
                        )
                      : null;
                  })}
                  {a.tourId
                    ? actionChip(
                        t('copilot.startTour'),
                        'navigate-outline',
                        () => {
                          onStartTour(a.tourId!);
                        }
                      )
                    : null}
                  {coverage === 'web_only'
                    ? actionChip(
                        t('copilot.openDesktop'),
                        'laptop-outline',
                        () => {
                          void openDesktopWeb(a.webUrl);
                        }
                      )
                    : null}
                  {!a.tourId && coverage !== 'web_only' && appHref
                    ? actionChip(
                        t('copilot.takeMeThere'),
                        'arrow-forward-outline',
                        () => {
                          onClose();
                          router.push(appHref as Href);
                        }
                      )
                    : null}
                </View>
              ) : null}

              {turn.role === 'assistant' && coverage === 'web_only' ? (
                <Text
                  style={[
                    styles.hint,
                    { fontFamily: f.medium, color: colors.textFaint },
                  ]}
                >
                  {t('copilot.webOnlyHint')}
                </Text>
              ) : null}

              {turn.role === 'assistant' && a?.unsupported ? (
                <Text
                  style={[
                    styles.hint,
                    { fontFamily: f.medium, color: colors.textFaint },
                  ]}
                >
                  {`\u{1F4A1} ${t('copilot.featureNoted')}`}
                </Text>
              ) : null}

              {turn.supportRef ? (
                <Text
                  style={[
                    styles.hint,
                    { fontFamily: f.semibold, color: colors.success },
                  ]}
                >
                  {`✅ ${t('copilot.supportSent')} ${turn.supportRef}. ${t('copilot.supportReply')} ${turn.supportChannel === 'email' ? 'email' : 'WhatsApp'}.`}
                </Text>
              ) : null}

              {showSupport && supportFor !== i ? (
                <View style={styles.actions}>
                  {coverage === 'partial' ? (
                    <Text
                      style={[
                        styles.hint,
                        { fontFamily: f.medium, color: colors.textFaint },
                      ]}
                    >
                      {t('copilot.partialHint')}
                    </Text>
                  ) : null}
                  {actionChip(
                    t('copilot.askSupport'),
                    'help-buoy-outline',
                    () => openSupport(i)
                  )}
                </View>
              ) : null}

              {showSupport && supportFor === i ? (
                <View
                  style={[
                    styles.supportCard,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.glassBorder,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.supportTitle,
                      { fontFamily: f.bold, color: colors.text },
                    ]}
                  >
                    {t('copilot.supportWhere')}
                  </Text>
                  <View style={styles.channelRow}>
                    {(['whatsapp', 'email'] as const).map((ch) => (
                      <Pressable
                        key={ch}
                        onPress={() => pickChannel(ch)}
                        accessibilityRole="button"
                        style={[
                          styles.channelChip,
                          {
                            borderColor:
                              supportChannel === ch
                                ? colors.primary
                                : colors.border,
                            backgroundColor:
                              supportChannel === ch
                                ? colors.primarySoft
                                : 'transparent',
                          },
                        ]}
                      >
                        <Ionicons
                          name={
                            ch === 'whatsapp' ? 'logo-whatsapp' : 'mail-outline'
                          }
                          size={14}
                          color={
                            supportChannel === ch
                              ? colors.primary
                              : colors.textMuted
                          }
                        />
                        <Text
                          style={[
                            styles.channelLabel,
                            {
                              fontFamily: f.semibold,
                              color:
                                supportChannel === ch
                                  ? colors.primary
                                  : colors.textMuted,
                            },
                          ]}
                        >
                          {ch === 'whatsapp' ? 'WhatsApp' : 'Email'}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                  <ClearableTextInput
                    value={supportDest}
                    onChangeText={setSupportDest}
                    placeholder={
                      supportChannel === 'whatsapp'
                        ? t('copilot.supportPhone')
                        : t('copilot.supportEmail')
                    }
                    placeholderTextColor={colors.textFaint}
                    keyboardType={
                      supportChannel === 'whatsapp'
                        ? 'phone-pad'
                        : 'email-address'
                    }
                    autoCapitalize="none"
                    style={[
                      styles.supportInput,
                      {
                        fontFamily: f.regular,
                        color: colors.text,
                        borderColor: colors.border,
                        backgroundColor: colors.surfaceSunken,
                      },
                    ]}
                  />
                  <View style={styles.supportActions}>
                    <Pressable
                      onPress={() => void fileTicket(i)}
                      disabled={supportBusy || !supportDest.trim()}
                      accessibilityRole="button"
                      style={[
                        styles.supportSend,
                        {
                          backgroundColor: colors.primary,
                          opacity: supportBusy || !supportDest.trim() ? 0.5 : 1,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.supportSendLabel,
                          { fontFamily: f.bold, color: colors.onPrimary },
                        ]}
                      >
                        {supportBusy
                          ? t('copilot.supportSending')
                          : t('copilot.supportSend')}
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={() => setSupportFor(null)}
                      accessibilityRole="button"
                      hitSlop={8}
                    >
                      <Text
                        style={[
                          styles.hint,
                          { fontFamily: f.semibold, color: colors.textFaint },
                        ]}
                      >
                        {t('common.cancel')}
                      </Text>
                    </Pressable>
                  </View>
                </View>
              ) : null}

              {turn.role === 'assistant' && a?.cacheId ? (
                <View style={styles.feedbackRow}>
                  {turn.voted ? (
                    <Text
                      style={[
                        styles.hint,
                        { fontFamily: f.medium, color: colors.textFaint },
                      ]}
                    >
                      {t('copilot.thanks')}
                    </Text>
                  ) : (
                    <>
                      <Text
                        style={[
                          styles.hint,
                          { fontFamily: f.medium, color: colors.textFaint },
                        ]}
                      >
                        {t('copilot.helpful')}
                      </Text>
                      {(['up', 'down'] as const).map((vote) => (
                        <Pressable
                          key={vote}
                          hitSlop={8}
                          accessibilityRole="button"
                          accessibilityLabel={
                            vote === 'up' ? 'Helpful' : 'Not helpful'
                          }
                          onPress={() => {
                            haptic.tap();
                            setTurns((x) =>
                              x.map((turn, j) =>
                                j === i ? { ...turn, voted: vote } : turn
                              )
                            );
                            sendCopilotFeedback(a.cacheId!, vote);
                          }}
                        >
                          <Ionicons
                            name={
                              vote === 'up'
                                ? 'thumbs-up-outline'
                                : 'thumbs-down-outline'
                            }
                            size={14}
                            color={colors.textFaint}
                          />
                        </Pressable>
                      ))}
                    </>
                  )}
                </View>
              ) : null}
            </View>
          );
        })}

        {busy ? (
          <View
            style={[
              styles.bubble,
              styles.assistantBubble,
              { backgroundColor: colors.surfaceSunken },
            ]}
          >
            <Text style={[type.bodySmall, { color: colors.textFaint }]}>
              {t('copilot.typing')}
            </Text>
          </View>
        ) : null}

        {showGuides ? (
          <View style={styles.guides}>
            <Text
              style={[
                styles.guidesLabel,
                { fontFamily: f.bold, color: colors.textFaint },
              ]}
            >
              {t('copilot.guides').toUpperCase()}
            </Text>
            {MOBILE_TOURS.map((raw) => {
              const tour = localizeMobileTour(raw, language);
              return (
                <Pressable
                  key={tour.id}
                  onPress={() => onStartTour(tour.id)}
                  accessibilityRole="button"
                  style={[
                    styles.guideRow,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.glassBorder,
                    },
                  ]}
                >
                  <View style={{ flex: 1 }}>
                    <Text
                      style={[
                        styles.guideTitle,
                        { fontFamily: f.semibold, color: colors.text },
                      ]}
                    >
                      {tour.title}
                    </Text>
                    <Text
                      style={[
                        styles.guideDesc,
                        { fontFamily: f.regular, color: colors.textMuted },
                      ]}
                    >
                      {tour.description}
                    </Text>
                  </View>
                  <Ionicons
                    name="chevron-forward"
                    size={16}
                    color={colors.textFaint}
                  />
                </Pressable>
              );
            })}
            <Pressable
              testID="copilot-help-centre"
              onPress={() => {
                haptic.tap();
                void openHelpCentre().catch(() => haptic.warn());
              }}
              accessibilityRole="link"
              style={[
                styles.guideRow,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.glassBorder,
                  borderStyle: 'dashed',
                },
              ]}
            >
              <Ionicons name="book-outline" size={18} color={colors.primary} />
              <View style={{ flex: 1 }}>
                <Text
                  style={[
                    styles.guideTitle,
                    { fontFamily: f.semibold, color: colors.text },
                  ]}
                >
                  {t('copilot.helpCentre')}
                </Text>
                <Text
                  style={[
                    styles.guideDesc,
                    { fontFamily: f.regular, color: colors.textMuted },
                  ]}
                >
                  {t('copilot.helpCentreHint')}
                </Text>
              </View>
              <Ionicons
                name="open-outline"
                size={16}
                color={colors.textFaint}
              />
            </Pressable>
          </View>
        ) : null}
      </ScrollView>

      {activeEntity ? (
        <CopilotEntityPicker active={activeEntity} onSelect={selectEntity} />
      ) : null}

      <View style={[styles.composer, { borderTopColor: colors.border }]}>
        {entities.length > 0 ? (
          <View style={styles.entityChips}>
            {entities.map((entity) => (
              <Pressable
                key={`${entity.kind}:${entity.id}`}
                onPress={() => {
                  const token = `${copilotEntitySymbol(entity.kind)}${entity.label}`;
                  updateInput(input.replace(token, '').replace(/\s{2,}/g, ' '));
                }}
                accessibilityRole="button"
                accessibilityLabel={`Remove ${entity.label}`}
                style={[
                  styles.entityChip,
                  { backgroundColor: colors.primarySoft },
                ]}
              >
                <Text
                  numberOfLines={1}
                  style={[
                    styles.entityChipLabel,
                    { color: colors.primary, fontFamily: f.semibold },
                  ]}
                >
                  {copilotEntitySymbol(entity.kind)}
                  {entity.label}
                </Text>
                <Ionicons name="close" size={13} color={colors.primary} />
              </Pressable>
            ))}
          </View>
        ) : null}
        <View style={styles.composerRow}>
          <ClearableTextInput
            value={input}
            onChangeText={updateInput}
            placeholder="Ask… Use # properties, @ contacts, & events"
            placeholderTextColor={colors.textFaint}
            maxLength={500}
            editable={voicePhase === 'idle'}
            accessibilityLabel="Ask the helper"
            onSubmitEditing={() => void send(input)}
            returnKeyType="send"
            style={[
              styles.input,
              {
                fontFamily: f.regular,
                color: colors.text,
                borderColor: colors.border,
                backgroundColor: colors.surfaceSunken,
              },
            ]}
          />
          <Pressable
            onPress={() =>
              voicePhase === 'recording' ? void stopVoice() : void startVoice()
            }
            disabled={busy || voicePhase === 'transcribing'}
            accessibilityRole="button"
            accessibilityLabel={
              voicePhase === 'recording'
                ? 'Stop voice instruction'
                : 'Speak an instruction'
            }
            style={[
              styles.voiceBtn,
              {
                borderColor:
                  voicePhase === 'recording' ? colors.danger : colors.border,
                backgroundColor:
                  voicePhase === 'recording'
                    ? colors.dangerSoft
                    : colors.surfaceSunken,
                opacity: busy || voicePhase === 'transcribing' ? 0.4 : 1,
              },
            ]}
          >
            {voicePhase === 'transcribing' ? (
              <ActivityIndicator size="small" color={colors.primary} />
            ) : (
              <Ionicons
                name={voicePhase === 'recording' ? 'stop' : 'mic-outline'}
                size={17}
                color={
                  voicePhase === 'recording' ? colors.danger : colors.primary
                }
              />
            )}
          </Pressable>
          <Pressable
            onPress={() => void send(input)}
            disabled={busy || !input.trim()}
            accessibilityRole="button"
            accessibilityLabel="Send"
            style={[
              styles.sendBtn,
              {
                backgroundColor: colors.primary,
                opacity: busy || !input.trim() ? 0.4 : 1,
              },
            ]}
          >
            <Ionicons name="send" size={16} color={colors.onPrimary} />
          </Pressable>
        </View>
        {voicePhase === 'recording' ? (
          <Text
            style={[
              styles.voiceStatus,
              { color: colors.danger, fontFamily: f.semibold },
            ]}
          >
            Listening… tap stop when you finish.
          </Text>
        ) : voicePhase === 'transcribing' ? (
          <Text
            style={[
              styles.voiceStatus,
              { color: colors.primary, fontFamily: f.semibold },
            ]}
          >
            Transcribing…
          </Text>
        ) : voiceError ? (
          <Text
            style={[
              styles.voiceStatus,
              { color: colors.danger, fontFamily: f.medium },
            ]}
          >
            {voiceError}
          </Text>
        ) : voiceNote ? (
          <Text
            style={[
              styles.voiceStatus,
              { color: colors.warning, fontFamily: f.medium },
            ]}
          >
            {voiceNote}
          </Text>
        ) : null}
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  liveStart: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderWidth: 1,
    borderRadius: radius.lg,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    marginTop: spacing.sm,
  },
  liveStartText: { flex: 1 },
  body: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.md,
    gap: spacing.sm,
  },
  bubble: {
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
  },
  assistantBubble: {
    alignSelf: 'flex-start',
    maxWidth: '88%',
    borderTopLeftRadius: 4,
  },
  userBubble: {
    alignSelf: 'flex-end',
    maxWidth: '88%',
    borderBottomRightRadius: 4,
  },
  userWrap: { alignItems: 'flex-end', gap: 4 },
  assistantWrap: { alignItems: 'flex-start', gap: 4 },
  copyAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 4,
    paddingVertical: 2,
  },
  copyLabel: { fontSize: 10.5 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  chip: {
    borderWidth: 1,
    borderRadius: radius.full,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
  },
  chipLabel: { fontSize: 12 },
  hintBox: {
    marginTop: spacing.md,
    borderWidth: 1,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: 6,
  },
  hintHeading: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  hintNote: { fontSize: 11, marginTop: 2 },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    alignItems: 'center',
  },
  actionChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: radius.full,
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
  },
  actionChipText: { flexShrink: 1 },
  actionChipLabel: { fontSize: 12.5 },
  actionChipSubtitle: { fontSize: 10.5, opacity: 0.8 },
  hint: { fontSize: 11.5, lineHeight: 15 },
  supportCard: {
    alignSelf: 'stretch',
    borderWidth: 1,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.sm,
  },
  supportTitle: { fontSize: 13.5 },
  channelRow: { flexDirection: 'row', gap: spacing.sm },
  channelChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: radius.full,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
  },
  channelLabel: { fontSize: 12 },
  supportInput: {
    borderWidth: 1,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    fontSize: 13.5,
  },
  supportActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  supportSend: {
    borderRadius: radius.full,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  supportSendLabel: { fontSize: 12.5 },
  feedbackRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  actionCard: {
    alignSelf: 'stretch',
    borderWidth: 1,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.sm,
  },
  actionHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
  },
  actionIcon: {
    width: 34,
    height: 34,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionTitle: { fontSize: 13.5 },
  actionDescription: { marginTop: 3, fontSize: 11.5, lineHeight: 16 },
  actionResult: { flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  commandFields: { borderRadius: radius.sm, padding: spacing.sm, gap: 6 },
  commandField: { flexDirection: 'row', gap: spacing.sm },
  commandFieldLabel: { width: 78, fontSize: 11.5, lineHeight: 16 },
  commandFieldValue: { flex: 1, fontSize: 12, lineHeight: 16 },
  actionResultText: { flex: 1, fontSize: 11.5, lineHeight: 16 },
  actionButtons: { flexDirection: 'row', gap: spacing.sm },
  actionConfirm: {
    minHeight: 36,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.md,
  },
  actionCancel: {
    minHeight: 36,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.md,
  },
  actionButtonLabel: { fontSize: 12 },
  guides: { gap: spacing.sm, marginTop: spacing.sm },
  guidesLabel: { fontSize: 10, letterSpacing: 1.2 },
  guideRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
  },
  guideTitle: { fontSize: 13.5 },
  guideDesc: { fontSize: 12, marginTop: 1 },
  composer: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm + 2,
    gap: spacing.sm,
  },
  composerRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  entityChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 5 },
  entityChip: {
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    borderRadius: radius.full,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
  },
  entityChipLabel: { maxWidth: 250, fontSize: 11.5 },
  input: {
    flex: 1,
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 9,
    fontSize: 14,
  },
  voiceBtn: {
    width: 40,
    height: 40,
    borderWidth: 1,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  voiceStatus: { fontSize: 11.5 },
  heardCaption: { fontSize: 11.5, marginTop: 4, opacity: 0.85 },
  sendBtn: {
    width: 40,
    height: 40,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
