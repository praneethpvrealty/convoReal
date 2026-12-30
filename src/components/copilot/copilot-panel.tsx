'use client';

// ============================================================
// The helper chat panel: greeting, quick-suggestion chips, the
// guided-tour list, and a free-form chat wired to POST /api/copilot.
// History is held in component state only (last 6 turns are sent to
// the API) — nothing is persisted.
// ============================================================

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  ArrowRight,
  AudioLines,
  BookOpen,
  Building2,
  CalendarCheck2,
  CalendarPlus,
  Check,
  CheckCircle2,
  Compass,
  Copy,
  ExternalLink,
  LifeBuoy,
  Lightbulb,
  ListTodo,
  PencilLine,
  Undo2,
  UserPlus,
  Loader2,
  Mic,
  Send,
  Share2,
  Sparkles,
  Square,
  ThumbsDown,
  ThumbsUp,
  UserRound,
  TriangleAlert,
  X,
} from 'lucide-react';
import { ClearableInput } from '@/components/ui/clearable-field';
import { cn } from '@/lib/utils';
import { TOURS } from '@/lib/copilot/tours';
import { localizeTour } from '@/lib/copilot/tour-copy';
import { useCopilot } from './copilot-context';
import { useLocale } from '@/hooks/useLocale';
import {
  activeEntityQuery,
  entitySymbolForKind,
  insertEntityReference,
  type EntityReference,
  type EntitySuggestion,
} from '@/lib/copilot/entities';
import { CopilotEntityPicker } from './copilot-entity-picker';
import { CopilotEventCardFields } from './copilot-event-card';
import {
  COPILOT_APPOINTMENT_COMPLETED_EVENT,
  COPILOT_COMMAND_SAVED_EVENT,
  type CopilotActionExecutionResult,
  type CopilotActionProposal,
  type CopilotCommandExecutionResult,
  type CopilotCommandUndoResult,
} from '@/lib/copilot/actions';
import { commandHints } from '@/lib/copilot/command-hints';
import {
  COPILOT_COMMANDS_ENABLED,
  COPILOT_LIVE_ENABLED,
} from '@/lib/copilot/config';
import {
  commandCardCopy,
  isCommandType,
  isUpdateCommandType,
} from '@/lib/copilot/commands';
import {
  heardCaption,
  type CopilotVoiceTranscript,
} from '@/lib/copilot/voice-quality';
import type { CopilotNavigationLink } from '@/lib/copilot/engine';
import type { RecordChoice } from '@/lib/copilot/record-reference';
import { microphoneErrorMessage } from '@/components/calendar/mic-error';

type ActionState = 'pending' | 'running' | 'completed' | 'cancelled' | 'failed';
type VoicePhase = 'idle' | 'recording' | 'transcribing';

interface ChatTurn {
  role: 'user' | 'assistant';
  text: string;
  heard?: string;
  /** Present when the answer lives in the shared learning cache —
   *  enables the 👍/👎 feedback row under the bubble. */
  cacheId?: string;
  /** Local one-vote-per-bubble state. */
  voted?: 'up' | 'down';
  /** The ask was for something ConvoReal can't do — the server logged
   *  it as a feature request, so tell the user it landed somewhere. */
  unsupported?: boolean;
  /** The question this answer replied to — carried on the turn so the
   *  support form doesn't have to walk back through the history. */
  question?: string;
  /** Set once a support ticket was filed from this turn. */
  supportRef?: string;
  action?: CopilotActionProposal;
  actionState?: ActionState;
  /** A change to the card is open, so confirming waits for it. */
  actionEditing?: boolean;
  actionOutcome?: CopilotActionExecutionResult['outcome'];
  actionError?: string;
  actionLink?: string;
  actionUndoable?: boolean;
  undoState?: 'running' | 'done' | 'failed';
  undoError?: string;
  links?: CopilotNavigationLink[];
  choices?: RecordChoice[];
  choiceMade?: string;
}

interface HelperAnswer {
  reply: string;
  tourId?: string;
  navigateTo?: string;
  cacheId?: string;
  unsupported?: boolean;
  action?: CopilotActionProposal;
  actions?: CopilotActionProposal[];
  links?: CopilotNavigationLink[];
  choices?: RecordChoice[];
}

const SUGGESTIONS = [
  'How do I add a contact?',
  'Send message to many people',
  'Property views kaise dekhu?',
];

function CommandHintList({ hint }: { hint: ReturnType<typeof commandHints> }) {
  return (
    <div className="mt-3 rounded-xl border border-slate-800 bg-slate-900/40 p-3">
      <p className="flex items-center gap-1.5 text-xs font-bold text-slate-300">
        <Mic className="text-primary h-3.5 w-3.5" />
        {hint.heading}
      </p>
      <ul className="mt-2 flex flex-col gap-1.5">
        {hint.hints.map((text) => (
          <li key={text} className="text-xs text-slate-400">
            “{text}”
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[11px] text-slate-500">{hint.note}</p>
    </div>
  );
}

export function CopilotPanel() {
  const { panelOpen, closePanel, startTour, startLive, handoff, clearHandoff } =
    useCopilot();
  const pathname = usePathname();
  const router = useRouter();
  const { language, t } = useLocale();

  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [input, setInput] = useState('');
  const [entities, setEntities] = useState<EntityReference[]>([]);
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
  const scrollRef = useRef<HTMLDivElement>(null);
  const executingActionIdsRef = useRef(new Set<string>());
  const recorderRef = useRef<MediaRecorder | null>(null);
  const voiceDraftRef = useRef(false);
  const voiceChunksRef = useRef<Blob[]>([]);
  const voiceStreamRef = useRef<MediaStream | null>(null);
  const discardVoiceRef = useRef(false);
  const voicePrefixRef = useRef('');
  const handledHandoffRef = useRef<unknown>(null);
  const applyAnswerRef = useRef<
    ((message: string, data: HelperAnswer) => void) | null
  >(null);
  const latestSendRef = useRef<{
    send: (raw: string, heard?: string | null) => Promise<void>;
    busy: boolean;
  } | null>(null);
  const activeEntity = activeEntityQuery(input, entities);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [turns.length, busy, panelOpen]);

  useEffect(() => {
    if (panelOpen) return;
    discardVoiceRef.current = true;
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop();
    voiceStreamRef.current?.getTracks().forEach((track) => track.stop());
    voiceStreamRef.current = null;
    setVoicePhase('idle');
  }, [panelOpen]);

  useEffect(() => {
    if (!handoff || handledHandoffRef.current === handoff) return;
    handledHandoffRef.current = handoff;
    clearHandoff();
    setShowGuides(false);
    setTurns((t) => [...t, { role: 'user', text: handoff.message }]);
    applyAnswerRef.current?.(handoff.message, handoff.answer as HelperAnswer);
  }, [handoff, clearHandoff]);

  if (!panelOpen) return null;

  const sendFeedback = (turnIndex: number, vote: 'up' | 'down') => {
    setTurns((t) =>
      t.map((turn, i) => (i === turnIndex ? { ...turn, voted: vote } : turn))
    );
    const cacheId = turns[turnIndex]?.cacheId;
    if (!cacheId) return;
    // Fire-and-forget — feedback must never interrupt the chat.
    void fetch('/api/copilot/feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cacheId, vote }),
    }).catch(() => {});
  };

  const updateActionTurn = (
    actionId: string,
    update: Partial<
      Pick<
        ChatTurn,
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
        turn.action?.id === actionId ? { ...turn, ...update } : turn
      )
    );
  };

  /** Shows a changed card. A failure was about the card before the change. */
  const changeCard = (action: CopilotActionProposal) =>
    setTurns((current) =>
      current.map((turn) =>
        turn.action?.id === action.id
          ? {
              ...turn,
              action,
              ...(turn.actionState === 'failed'
                ? { actionState: 'pending' as const, actionError: undefined }
                : {}),
            }
          : turn
      )
    );

  const cancelAction = (actionId: string) => {
    if (executingActionIdsRef.current.has(actionId)) return;
    const action = turns.find((item) => item.action?.id === actionId)?.action;
    updateActionTurn(actionId, {
      actionState: 'cancelled',
      actionError: undefined,
    });
    if (action && isCommandType(action.type)) {
      void fetch('/api/copilot/actions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          actionId: action.id,
          type: action.type,
          platform: 'web',
          decision: 'cancel',
        }),
      }).catch(() => {});
    }
  };

  const undoAction = async (actionId: string) => {
    const turn = turns.find((item) => item.action?.id === actionId);
    const action = turn?.action;
    if (
      !action ||
      !isUpdateCommandType(action.type) ||
      turn.undoState === 'running' ||
      turn.undoState === 'done'
    ) {
      return;
    }
    updateActionTurn(actionId, { undoState: 'running', undoError: undefined });
    try {
      const response = await fetch('/api/copilot/actions/undo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          actionId: action.id,
          type: action.type,
          platform: 'web',
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        data?: CopilotCommandUndoResult;
        error?: string;
      };
      if (!response.ok || !payload.data) {
        throw new Error(payload.error || 'Could not undo this');
      }
      updateActionTurn(actionId, { undoState: 'done' });
      window.dispatchEvent(new CustomEvent(COPILOT_COMMAND_SAVED_EVENT));
    } catch (error) {
      updateActionTurn(actionId, {
        undoState: 'failed',
        undoError:
          error instanceof Error ? error.message : 'Could not undo this',
      });
    }
  };

  const confirmAction = async (actionId: string) => {
    const turn = turns.find((item) => item.action?.id === actionId);
    const action = turn?.action;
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
      updateActionTurn(action.id, { actionState: 'completed' });
      closePanel();
      router.push(action.navigateTo);
      return;
    }

    updateActionTurn(action.id, {
      actionState: 'running',
      actionError: undefined,
    });
    if (action.type !== 'complete_event') {
      try {
        const response = await fetch('/api/copilot/actions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            actionId: action.id,
            type: action.type,
            platform: 'web',
            decision: 'confirm',
          }),
        });
        const payload = (await response.json().catch(() => ({}))) as {
          data?: CopilotCommandExecutionResult;
          error?: string;
        };
        if (!response.ok || !payload.data) {
          throw new Error(payload.error || 'Could not save this');
        }
        updateActionTurn(action.id, {
          actionState: 'completed',
          actionLink: payload.data.navigateTo,
          actionUndoable: payload.data.undoable,
        });
        window.dispatchEvent(new CustomEvent(COPILOT_COMMAND_SAVED_EVENT));
      } catch (error) {
        updateActionTurn(action.id, {
          actionState: 'failed',
          actionError:
            error instanceof Error ? error.message : 'Could not save this',
        });
      } finally {
        executingActionIdsRef.current.delete(action.id);
      }
      return;
    }
    try {
      const response = await fetch('/api/copilot/actions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          actionId: action.id,
          type: action.type,
          entityId: action.entity.id,
          platform: 'web',
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        data?: CopilotActionExecutionResult;
        error?: string;
      };
      if (!response.ok || !payload.data) {
        throw new Error(payload.error || 'Could not complete the event');
      }
      updateActionTurn(action.id, {
        actionState: 'completed',
        actionOutcome: payload.data.outcome,
      });
      window.dispatchEvent(
        new CustomEvent(COPILOT_APPOINTMENT_COMPLETED_EVENT, {
          detail: { appointmentId: payload.data.entityId },
        })
      );
    } catch (error) {
      updateActionTurn(action.id, {
        actionState: 'failed',
        actionError:
          error instanceof Error
            ? error.message
            : 'Could not complete the event',
      });
    } finally {
      executingActionIdsRef.current.delete(action.id);
    }
  };

  const fileSupportTicket = async (turnIndex: number) => {
    const turn = turns[turnIndex];
    if (!turn?.question || supportBusy) return;
    setSupportBusy(true);
    try {
      const res = await fetch('/api/copilot/support-ticket', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: turn.question,
          helper_reply: turn.text,
          platform: 'web',
          pathname,
          channel: supportChannel,
          destination: supportDest,
        }),
      });
      const data: { reference?: string; error?: string } = await res.json();
      if (!res.ok || !data.reference) {
        throw new Error(data.error || 'Failed');
      }
      setTurns((t) =>
        t.map((x, i) =>
          i === turnIndex ? { ...x, supportRef: data.reference } : x
        )
      );
      setSupportFor(null);
      setSupportDest('');
    } catch {
      setTurns((t) => [
        ...t,
        {
          role: 'assistant',
          text: "Couldn't reach the support desk just now — please try again in a minute.",
        },
      ]);
    } finally {
      setSupportBusy(false);
    }
  };

  const applyAnswer = (message: string, data: HelperAnswer) => {
    const [firstAction, ...moreActions] = data.action
      ? [data.action]
      : (data.actions ?? []);
    setTurns((t) => [
      ...t,
      {
        role: 'assistant',
        text: data.reply,
        cacheId: data.cacheId,
        unsupported: data.unsupported,
        question: message,
        action: firstAction,
        actionState: firstAction ? 'pending' : undefined,
        links: data.links,
        choices: data.choices,
      },
      ...moreActions.map((action, index): ChatTurn => ({
        role: 'assistant',
        text: `Item ${index + 2} of ${moreActions.length + 1}`,
        action,
        actionState: 'pending',
      })),
    ]);
    if (data.tourId) {
      startTour(data.tourId); // closes the panel via startTour
    } else if (data.navigateTo) {
      router.push(data.navigateTo);
    }
  };

  const send = async (
    raw: string,
    heard?: string | null,
    chosen?: EntityReference[]
  ) => {
    const message = raw.trim();
    if (!message || busy) return;
    if (!chosen) setInput('');
    setVoiceNote(null);
    const messageEntities = chosen ?? entities;
    const viaVoice = chosen ? false : voiceDraftRef.current;
    if (!chosen) {
      voiceDraftRef.current = false;
      setEntities([]);
    }
    setShowGuides(false);
    setTurns((t) => [
      ...t,
      { role: 'user', text: message, ...(heard ? { heard } : {}) },
    ]);
    setBusy(true);
    try {
      const res = await fetch('/api/copilot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message,
          pathname,
          history: turns.slice(-6),
          entities: messageEntities,
          commands: true,
          viaVoice,
        }),
      });
      if (res.status === 429) {
        setTurns((t) => [
          ...t,
          {
            role: 'assistant',
            text: "You're asking very fast! Give me a minute and try again \u{1F60A}",
          },
        ]);
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      applyAnswer(message, (await res.json()) as HelperAnswer);
    } catch {
      setTurns((t) => [
        ...t,
        {
          role: 'assistant',
          text: 'Sorry, something went wrong. Please try again — or pick a guide below.',
        },
      ]);
      setShowGuides(true);
    } finally {
      setBusy(false);
    }
  };

  const chooseRecord = (turnIndex: number, choice: RecordChoice) => {
    const question = turns[turnIndex]?.question;
    if (!question || busy) return;
    setTurns((current) =>
      current.map((turn, index) =>
        index === turnIndex ? { ...turn, choiceMade: choice.id } : turn
      )
    );
    void send(question, null, [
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
            `${entitySymbolForKind(entity.kind)}${entity.label}`.toLocaleLowerCase()
          )
      )
    );
  };

  const copyTurn = async (turnIndex: number, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      textarea.remove();
    }
    setCopiedTurn(turnIndex);
    window.setTimeout(() => {
      setCopiedTurn((current) => (current === turnIndex ? null : current));
    }, 1500);
  };

  const selectEntity = (entity: EntitySuggestion) => {
    if (!activeEntity) return;
    setInput((value) => insertEntityReference(value, activeEntity, entity));
    setEntities((current) => [
      ...current.filter(
        (item) => !(item.kind === entity.kind && item.id === entity.id)
      ),
      { kind: entity.kind, id: entity.id, label: entity.label },
    ]);
  };

  latestSendRef.current = { send, busy };
  applyAnswerRef.current = applyAnswer;

  const transcribeVoice = async (blob: Blob) => {
    if (blob.size < 1000) {
      setVoiceError('That recording was too short. Tap the mic and try again.');
      setVoicePhase('idle');
      return;
    }
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () =>
          resolve(String(reader.result).split(',')[1] ?? '');
        reader.onerror = () =>
          reject(new Error('Could not read the recording.'));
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
      const voice = payload.data;
      if (!response.ok || !voice?.transcript) {
        throw new Error(payload.error || 'Could not understand the recording.');
      }
      const prefix = voicePrefixRef.current;
      const text = prefix ? `${prefix} ${voice.transcript}` : voice.transcript;
      const latest = latestSendRef.current;
      voiceDraftRef.current = true;
      setVoiceError(null);
      if (voice.autoSend === true && latest && !latest.busy) {
        void latest.send(text, heardCaption(voice));
      } else {
        updateInput(text);
        setVoiceNote(voice.reviewNote ?? 'Check the text below and tap send.');
      }
    } catch (error) {
      setVoiceError(
        error instanceof Error
          ? error.message
          : 'Could not understand the recording.'
      );
    } finally {
      setVoicePhase('idle');
    }
  };

  const startVoice = async () => {
    setVoiceError(null);
    setVoiceNote(null);
    if (
      typeof MediaRecorder === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      setVoiceError('Voice input is not supported in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
      ].find((type) => MediaRecorder.isTypeSupported(type));
      const recorder = new MediaRecorder(
        stream,
        mimeType ? { mimeType } : undefined
      );
      voiceChunksRef.current = [];
      voiceStreamRef.current = stream;
      voicePrefixRef.current = input.trim();
      discardVoiceRef.current = false;
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) voiceChunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        voiceStreamRef.current = null;
        if (discardVoiceRef.current) return;
        const blob = new Blob(voiceChunksRef.current, {
          type: recorder.mimeType || 'audio/webm',
        });
        void transcribeVoice(blob);
      };
      recorderRef.current = recorder;
      recorder.start();
      setVoicePhase('recording');
    } catch (error) {
      voiceStreamRef.current?.getTracks().forEach((track) => track.stop());
      voiceStreamRef.current = null;
      setVoicePhase('idle');
      setVoiceError(microphoneErrorMessage(error));
    }
  };

  const stopVoice = () => {
    if (recorderRef.current?.state !== 'recording') return;
    setVoicePhase('transcribing');
    recorderRef.current.stop();
  };

  return (
    <div
      role="dialog"
      aria-label="ConvoReal helper"
      className={cn(
        'fixed z-[60] flex flex-col overflow-hidden border border-slate-800 bg-slate-950/95 shadow-2xl shadow-black/50 backdrop-blur-xl',
        // Mobile: bottom sheet. Desktop: floating card above the button.
        'inset-x-0 bottom-0 max-h-[80vh] rounded-t-2xl',
        'sm:inset-x-auto sm:right-5 sm:bottom-24 sm:max-h-[78vh] sm:w-[440px] sm:rounded-2xl'
      )}
    >
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-800/80 px-4 py-3">
        <div className="flex items-center gap-2">
          <div className="from-primary to-indigo-650 flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br text-white">
            <Sparkles className="h-3.5 w-3.5" />
          </div>
          <p className="text-sm font-bold text-white">{t('copilot.title')}</p>
        </div>
        {COPILOT_LIVE_ENABLED && (
          <button
            type="button"
            onClick={startLive}
            data-tour="copilot-live"
            className="border-primary/40 text-primary hover:bg-primary/10 ml-auto flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-bold"
          >
            <AudioLines className="h-3.5 w-3.5" />
            Live
          </button>
        )}
        <button
          type="button"
          onClick={closePanel}
          aria-label="Close helper"
          className="flex h-8 w-8 items-center justify-center rounded-md text-slate-400 hover:bg-slate-800 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Scrollable body */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-3">
        <div className="rounded-xl rounded-tl-sm bg-slate-900 px-3 py-2 text-sm text-slate-200">
          {t('copilot.greeting')}
        </div>

        {/* Suggestion chips — these hit the deterministic intent
            matcher server-side, so the most common questions never
            reach the AI. */}
        {turns.length === 0 && (
          <div className="mt-3 flex flex-wrap gap-2">
            {SUGGESTIONS.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => send(s)}
                className="hover:border-primary/40 rounded-full border border-slate-700 bg-slate-900/60 px-3 py-1.5 text-xs font-medium text-slate-300 hover:text-white"
              >
                {s}
              </button>
            ))}
          </div>
        )}

        {turns.length === 0 && COPILOT_COMMANDS_ENABLED && (
          <CommandHintList hint={commandHints(pathname, language)} />
        )}

        {/* Chat turns */}
        <div className="mt-3 flex flex-col gap-2">
          {turns.map((turn, i) => (
            <div
              key={i}
              className={cn(
                'max-w-[85%]',
                turn.role === 'user' ? 'self-end' : 'self-start'
              )}
            >
              <div
                className={cn(
                  'rounded-xl px-3 py-2 text-sm leading-relaxed whitespace-pre-line select-text',
                  turn.role === 'user'
                    ? 'bg-primary text-primary-foreground rounded-br-sm'
                    : 'rounded-tl-sm bg-slate-900 text-slate-200'
                )}
              >
                {turn.text}
                {turn.heard ? (
                  <span className="mt-1 block text-[11px] opacity-80">
                    {turn.heard}
                  </span>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => void copyTurn(i, turn.text)}
                aria-label={
                  copiedTurn === i ? t('copilot.copied') : t('copilot.copy')
                }
                className={cn(
                  'mt-0.5 flex items-center gap-1 px-1 py-0.5 text-[10px] transition-colors',
                  turn.role === 'user' ? 'ml-auto' : '',
                  copiedTurn === i
                    ? 'text-emerald-400'
                    : 'text-slate-500 hover:text-slate-300'
                )}
              >
                {copiedTurn === i ? (
                  <Check className="h-3 w-3" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
                {copiedTurn === i ? t('copilot.copied') : t('copilot.copy')}
              </button>
              {turn.role === 'assistant' && turn.links?.length ? (
                <div className="mt-2 flex flex-wrap gap-2">
                  {turn.links.map((link) =>
                    link.navigateTo ? (
                      <Link
                        key={`${link.label}:${link.navigateTo}`}
                        href={link.navigateTo}
                        onClick={closePanel}
                        className="bg-primary/15 text-primary hover:bg-primary/25 flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-bold"
                      >
                        <span className="flex flex-col items-start">
                          <span>{link.label}</span>
                          {link.subtitle ? (
                            <span className="text-[10px] font-medium opacity-80">
                              {link.subtitle}
                            </span>
                          ) : null}
                        </span>
                        <ArrowRight className="h-3 w-3 shrink-0" />
                      </Link>
                    ) : link.appUrl ? (
                      <a
                        key={`${link.label}:${link.appUrl}`}
                        href={link.appUrl}
                        className="bg-primary/15 text-primary hover:bg-primary/25 flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-bold"
                      >
                        {link.label}
                        <ArrowRight className="h-3 w-3" />
                      </a>
                    ) : null
                  )}
                </div>
              ) : null}
              {turn.role === 'assistant' &&
              turn.choices?.length &&
              turn.question ? (
                <div className="mt-2 flex flex-col gap-1.5">
                  {turn.choices.map((choice) => (
                    <button
                      key={`${choice.kind}:${choice.id}`}
                      type="button"
                      disabled={busy || !!turn.choiceMade}
                      onClick={() => chooseRecord(i, choice)}
                      className={cn(
                        'flex items-center gap-2 rounded-lg border px-3 py-2 text-left text-[11px] transition-colors disabled:cursor-default',
                        turn.choiceMade === choice.id
                          ? 'border-primary bg-primary/15 text-primary'
                          : 'hover:border-primary/60 border-slate-700 bg-slate-900/60 text-slate-200 disabled:opacity-50'
                      )}
                    >
                      {choice.kind === 'contact' ? (
                        <UserRound className="h-3.5 w-3.5 shrink-0" />
                      ) : (
                        <Building2 className="h-3.5 w-3.5 shrink-0" />
                      )}
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate font-bold">
                          {choice.label}
                        </span>
                        {choice.subtitle ? (
                          <span className="truncate text-[10px] opacity-75">
                            {choice.subtitle}
                          </span>
                        ) : null}
                      </span>
                    </button>
                  ))}
                </div>
              ) : null}
              {turn.role === 'assistant' && turn.action && (
                <div className="mt-2 rounded-xl border border-slate-700 bg-slate-900/70 p-3">
                  <div className="flex items-start gap-2.5">
                    <span className="bg-primary/15 text-primary flex h-8 w-8 shrink-0 items-center justify-center rounded-lg">
                      {turn.action.type === 'complete_event' ? (
                        <CalendarCheck2 className="h-4 w-4" />
                      ) : turn.action.type === 'create_event' ? (
                        <CalendarPlus className="h-4 w-4" />
                      ) : turn.action.type === 'create_task' ? (
                        <ListTodo className="h-4 w-4" />
                      ) : turn.action.type === 'create_property' ? (
                        <Building2 className="h-4 w-4" />
                      ) : turn.action.type === 'create_contact' ? (
                        <UserPlus className="h-4 w-4" />
                      ) : isUpdateCommandType(turn.action.type) ? (
                        <PencilLine className="h-4 w-4" />
                      ) : (
                        <Share2 className="h-4 w-4" />
                      )}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-xs font-bold text-white">
                        {turn.action.title}
                      </span>
                      <span className="mt-1 block text-[11px] leading-relaxed text-slate-400">
                        {turn.action.description}
                      </span>
                    </span>
                  </div>

                  {'event' in turn.action && turn.action.event ? (
                    <CopilotEventCardFields
                      action={turn.action}
                      event={turn.action.event}
                      locked={
                        turn.actionState !== 'pending' &&
                        turn.actionState !== 'failed'
                      }
                      onChange={changeCard}
                      onEditing={(actionEditing) =>
                        updateActionTurn(turn.action!.id, { actionEditing })
                      }
                    />
                  ) : 'fields' in turn.action ? (
                    <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 rounded-lg bg-slate-950/60 p-2.5 text-[11px]">
                      {turn.action.fields.map((field) => (
                        <div key={field.label} className="contents">
                          <dt className="font-semibold text-slate-500">
                            {field.label}
                          </dt>
                          <dd className="min-w-0 break-words text-slate-200">
                            {field.previous !== undefined && (
                              <>
                                <span className="text-slate-500 line-through">
                                  {field.previous}
                                </span>
                                <ArrowRight className="mx-1 inline h-3 w-3 text-slate-500" />
                              </>
                            )}
                            {field.value}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  ) : null}

                  {turn.actionState === 'completed' &&
                  'fields' in turn.action ? (
                    <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-emerald-400">
                      <span className="flex items-center gap-1.5">
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        {turn.undoState === 'done'
                          ? commandCardCopy(turn.action.type).undone
                          : commandCardCopy(turn.action.type).saved}
                      </span>
                      {turn.actionLink && (
                        <Link
                          href={turn.actionLink}
                          onClick={closePanel}
                          className="text-primary flex items-center gap-1 font-bold"
                        >
                          {commandCardCopy(turn.action.type).open}
                          <ArrowRight className="h-3 w-3" />
                        </Link>
                      )}
                      {turn.actionUndoable && turn.undoState !== 'done' && (
                        <button
                          type="button"
                          disabled={turn.undoState === 'running'}
                          onClick={() => void undoAction(turn.action!.id)}
                          className="flex items-center gap-1 font-bold text-slate-300 disabled:opacity-50"
                        >
                          {turn.undoState === 'running' ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Undo2 className="h-3 w-3" />
                          )}
                          Undo
                        </button>
                      )}
                      {turn.undoState === 'failed' && (
                        <span className="flex w-full items-start gap-1.5 text-rose-400">
                          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                          {turn.undoError || 'Could not undo this.'}
                        </span>
                      )}
                    </p>
                  ) : turn.actionState === 'completed' ? (
                    <p className="mt-2 flex items-start gap-1.5 text-[11px] text-emerald-400">
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      {turn.action.type === 'share_property'
                        ? 'The property share flow is ready. Nothing was sent automatically.'
                        : turn.actionOutcome === 'already_completed'
                          ? 'This event was already completed. No duplicate change was made.'
                          : 'Done — the calendar event is marked completed.'}
                    </p>
                  ) : turn.actionState === 'cancelled' ? (
                    <p className="mt-2 text-[11px] text-slate-500">
                      Cancelled — nothing changed.
                    </p>
                  ) : (
                    <>
                      {turn.actionState === 'failed' && (
                        <p className="mt-2 flex items-start gap-1.5 text-[11px] text-rose-400">
                          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                          {turn.actionError || 'Could not run this action.'}
                        </p>
                      )}
                      <div className="mt-3 flex gap-2">
                        <button
                          type="button"
                          disabled={
                            turn.actionState === 'running' || turn.actionEditing
                          }
                          onClick={() => void confirmAction(turn.action!.id)}
                          className="bg-primary text-primary-foreground flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-bold disabled:opacity-50"
                        >
                          {turn.actionState === 'running' && (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          )}
                          {turn.actionState === 'failed' &&
                          !(
                            'event' in turn.action &&
                            turn.action.event?.timeAssumed
                          )
                            ? 'Try again'
                            : turn.action.confirmLabel}
                        </button>
                        <button
                          type="button"
                          disabled={turn.actionState === 'running'}
                          onClick={() => cancelAction(turn.action!.id)}
                          className="rounded-lg border border-slate-700 px-3 py-1.5 text-[11px] font-semibold text-slate-400 disabled:opacity-50"
                        >
                          {t('common.cancel')}
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}
              {/* Closes the loop on a "we can't do that" answer: the
                  request was logged for the product team. */}
              {turn.role === 'assistant' && turn.unsupported && (
                <p className="mt-1 flex items-center gap-1 pl-1 text-[10px] text-slate-500">
                  <Lightbulb className="h-3 w-3 shrink-0" />
                  {t('copilot.featureNoted')}
                </p>
              )}
              {/* Escalation to a human: an unanswered (or unsupported)
                  question can be handed to the help desk, answered
                  back on WhatsApp or email. */}
              {turn.role === 'assistant' &&
                turn.unsupported &&
                turn.question &&
                (turn.supportRef ? (
                  <p className="mt-1 flex items-center gap-1 pl-1 text-[10px] text-emerald-400">
                    <LifeBuoy className="h-3 w-3 shrink-0" />
                    {t('copilot.supportSent')} {turn.supportRef}.{' '}
                    {t('copilot.supportReply')} {supportChannel}.
                  </p>
                ) : supportFor === i ? (
                  <div className="mt-2 flex flex-col gap-2 rounded-xl border border-slate-800 bg-slate-900/60 p-3">
                    <p className="text-xs font-semibold text-white">
                      {t('copilot.supportWhere')}
                    </p>
                    <div className="flex gap-1.5">
                      {(['whatsapp', 'email'] as const).map((ch) => (
                        <button
                          key={ch}
                          type="button"
                          onClick={() => setSupportChannel(ch)}
                          className={cn(
                            'rounded-full border px-2.5 py-1 text-[11px] font-medium capitalize',
                            supportChannel === ch
                              ? 'border-primary/50 bg-primary/15 text-white'
                              : 'border-slate-700 text-slate-400'
                          )}
                        >
                          {ch}
                        </button>
                      ))}
                    </div>
                    <ClearableInput
                      value={supportDest}
                      onChange={(e) => setSupportDest(e.target.value)}
                      placeholder={
                        supportChannel === 'whatsapp'
                          ? t('copilot.supportPhone')
                          : t('copilot.supportEmail')
                      }
                      className="focus:border-primary/50 h-8 rounded-lg border border-slate-800 bg-slate-950/60 px-2.5 text-xs text-white placeholder:text-slate-600 focus:outline-none"
                    />
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={supportBusy || !supportDest.trim()}
                        onClick={() => void fileSupportTicket(i)}
                        className="bg-primary text-primary-foreground rounded-lg px-2.5 py-1.5 text-[11px] font-semibold disabled:opacity-40"
                      >
                        {supportBusy
                          ? t('copilot.supportSending')
                          : t('copilot.supportSend')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setSupportFor(null)}
                        className="rounded-lg border border-slate-700 px-2.5 py-1.5 text-[11px] text-slate-400"
                      >
                        {t('common.cancel')}
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setSupportFor(i)}
                    className="text-primary mt-1 flex items-center gap-1 pl-1 text-[11px] font-medium hover:underline"
                  >
                    <LifeBuoy className="h-3 w-3 shrink-0" />
                    {t('copilot.askSupport')}
                  </button>
                ))}
              {/* Feedback row — the community signal that teaches the
                  helper which learned answers to keep serving. */}
              {turn.role === 'assistant' && turn.cacheId && (
                <div className="mt-1 flex items-center gap-1 pl-1">
                  {turn.voted ? (
                    <span className="text-[10px] text-slate-500">
                      {t('copilot.thanks')}
                    </span>
                  ) : (
                    <>
                      <span className="text-[10px] text-slate-500">
                        {t('copilot.helpful')}
                      </span>
                      {(['up', 'down'] as const).map((vote) => (
                        <button
                          key={vote}
                          type="button"
                          aria-label={vote === 'up' ? 'Helpful' : 'Not helpful'}
                          onClick={() => sendFeedback(i, vote)}
                          className="flex h-6 w-6 items-center justify-center rounded-md text-slate-500 hover:bg-slate-800 hover:text-white"
                        >
                          {vote === 'up' ? (
                            <ThumbsUp className="h-3 w-3" />
                          ) : (
                            <ThumbsDown className="h-3 w-3" />
                          )}
                        </button>
                      ))}
                    </>
                  )}
                </div>
              )}
            </div>
          ))}
          {busy && (
            <div className="self-start rounded-xl rounded-tl-sm bg-slate-900 px-3 py-2 text-sm text-slate-400">
              <span className="motion-safe:animate-pulse">
                {t('copilot.typing')}
              </span>
            </div>
          )}
        </div>

        {/* Guides list */}
        {showGuides && (
          <div className="mt-4">
            <p className="mb-2 flex items-center gap-1.5 text-[10px] font-black tracking-widest text-slate-500 uppercase">
              <Compass className="h-3 w-3" /> {t('copilot.guides')}
            </p>
            <div className="flex flex-col gap-1.5">
              {TOURS.map((raw) => {
                const tour = localizeTour(raw, language);
                return (
                  <button
                    key={tour.id}
                    type="button"
                    onClick={() => startTour(tour.id)}
                    className="hover:border-primary/40 rounded-xl border border-slate-800 bg-slate-900/40 px-3 py-2.5 text-left transition-colors hover:bg-slate-900"
                  >
                    <p className="text-sm font-semibold text-white">
                      {tour.title}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-400">
                      {tour.description}
                    </p>
                  </button>
                );
              })}
              <a
                href="/help"
                target="_blank"
                rel="noopener noreferrer"
                className="hover:border-primary/40 flex items-center gap-3 rounded-xl border border-dashed border-slate-800 bg-slate-900/20 px-3 py-2.5 text-left transition-colors hover:bg-slate-900"
              >
                <BookOpen className="text-primary h-4 w-4 shrink-0" />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-white">
                    {t('copilot.helpCentre')}
                  </span>
                  <span className="mt-0.5 block text-xs text-slate-400">
                    {t('copilot.helpCentreHint')}
                  </span>
                </span>
                <ExternalLink className="h-3.5 w-3.5 shrink-0 text-slate-500" />
              </a>
            </div>
          </div>
        )}
      </div>

      {activeEntity && (
        <CopilotEntityPicker active={activeEntity} onSelect={selectEntity} />
      )}

      <div className="shrink-0 border-t border-slate-800/80 p-3">
        {entities.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {entities.map((entity) => (
              <button
                key={`${entity.kind}:${entity.id}`}
                type="button"
                onClick={() => {
                  const token = `${entitySymbolForKind(entity.kind)}${entity.label}`;
                  updateInput(input.replace(token, '').replace(/\s{2,}/g, ' '));
                }}
                className="bg-primary/10 text-primary flex max-w-full items-center gap-1 rounded-full px-2 py-1 text-[11px] font-semibold"
              >
                <span className="truncate">
                  {entitySymbolForKind(entity.kind)}
                  {entity.label}
                </span>
                <X className="h-3 w-3 shrink-0" />
              </button>
            ))}
          </div>
        )}
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void send(input);
          }}
        >
          <ClearableInput
            value={input}
            onChange={(e) => updateInput(e.target.value)}
            disabled={voicePhase !== 'idle'}
            placeholder="Ask anything… Use # properties, @ contacts, & events"
            maxLength={500}
            aria-label="Ask the helper"
            data-tour="copilot-composer"
            className="focus:border-primary/50 h-10 flex-1 rounded-xl border border-slate-800 bg-slate-900/60 px-3 text-sm text-white placeholder:text-slate-500 focus:outline-none"
          />
          <button
            type="button"
            onClick={() =>
              voicePhase === 'recording' ? stopVoice() : void startVoice()
            }
            disabled={busy || voicePhase === 'transcribing'}
            data-tour="copilot-mic"
            aria-label={
              voicePhase === 'recording'
                ? 'Stop voice instruction'
                : 'Speak an instruction'
            }
            title={
              voicePhase === 'recording'
                ? 'Stop recording'
                : 'Speak an instruction'
            }
            className={cn(
              'flex h-10 w-10 items-center justify-center rounded-xl border disabled:opacity-40',
              voicePhase === 'recording'
                ? 'border-rose-500/50 bg-rose-500/15 text-rose-400'
                : 'hover:border-primary/50 hover:text-primary border-slate-800 bg-slate-900/60 text-slate-400'
            )}
          >
            {voicePhase === 'transcribing' ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : voicePhase === 'recording' ? (
              <Square className="h-3.5 w-3.5 fill-current" />
            ) : (
              <Mic className="h-4 w-4" />
            )}
          </button>
          <button
            type="submit"
            disabled={busy || !input.trim()}
            aria-label="Send"
            className="bg-primary text-primary-foreground hover:bg-primary/90 flex h-10 w-10 items-center justify-center rounded-xl disabled:opacity-40"
          >
            <Send className="h-4 w-4" />
          </button>
        </form>
        {voicePhase === 'recording' ? (
          <p className="mt-1.5 text-[11px] font-medium text-rose-400">
            Listening… tap stop when you finish.
          </p>
        ) : voicePhase === 'transcribing' ? (
          <p className="text-primary mt-1.5 text-[11px] font-medium">
            Transcribing…
          </p>
        ) : voiceError ? (
          <p className="mt-1.5 text-[11px] font-medium text-rose-400">
            {voiceError}
          </p>
        ) : voiceNote ? (
          <p className="mt-1.5 text-[11px] font-medium text-amber-400">
            {voiceNote}
          </p>
        ) : null}
      </div>
    </div>
  );
}
