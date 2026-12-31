'use client';

import { QuickAddContact } from '@/components/contacts/quick-add-contact';
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { recountOutcome } from '@/lib/broadcasts/recount';
import { format } from 'date-fns';
import {
  ExternalLink,
  ImageOff,
  Loader2,
  Maximize2,
  MessageCircle,
  Minimize2,
  PartyPopper,
  Pencil,
  Plus,
  Send,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { useCan } from '@/hooks/useCan';
import { replaceUrl } from '@/lib/navigation';
import { cn } from '@/lib/utils';
import { AI_FEATURE_COSTS } from '@/lib/credits/types';
import {
  GREETING_MESSAGE_MAX,
  GREETING_TONES,
  type GreetingTone,
} from '@/lib/greetings/generate';
import {
  OCCASIONS,
  daysUntil,
  occasionById,
  upcomingOccasions,
} from '@/lib/greetings/occasions';
import {
  GREETING_COMPOSE_BUSY,
  GREETING_COMPOSING,
  takeGreetingCompose,
} from '@/lib/greetings/live-compose';
import type { OccasionGreeting } from '@/lib/greetings/types';
import {
  GREETING_IN_FLIGHT_POLL_MS,
  greetingInFlightWarning,
  greetingStatusDisplay,
  isGreetingDeliveryInFlight,
  type GreetingStatusTone,
} from '@/lib/greetings/delivery';
import { buildPersonalGreetingMessage } from '@/lib/greetings/personal-share';
import { storagePublicUrl } from '@/lib/storage/url';
import { ClearInputButton } from '@/components/ui/clear-input-button';
import { Button } from '@/components/ui/button';
import { GatedButton } from '@/components/ui/gated-button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { ConvoRealLoader } from '@/components/ui/convoreal-loader';
import { InfoHint } from '@/components/ui/info-hint';
import { LoadError } from '@/components/ui/load-error';
import {
  useAudienceCount,
  type AudienceConfig,
} from '@/hooks/useBroadcastSending';

const CUSTOM_OCCASION = 'custom';

interface TemplateState {
  status: string | null;
  category: string | null;
  rejectionReason: string | null;
  planBlockReason?: string | null;
}

interface TagRow {
  id: string;
  name: string;
}

interface ContactRow {
  id: string;
  name: string | null;
  phone: string | null;
}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...init?.headers },
  });
  const json = (await res.json().catch(() => ({}))) as {
    data?: T;
    error?: string;
  };
  if (!res.ok) throw new Error(json.error || 'Request failed');
  return json.data as T;
}

const STATUS_STYLES: Record<GreetingStatusTone, string> = {
  draft: 'bg-slate-500/10 text-slate-300 border-slate-500/30',
  sending: 'bg-amber-500/10 text-amber-300 border-amber-500/30 animate-pulse',
  sent: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30',
  failed: 'bg-red-500/10 text-red-400 border-red-500/30',
};

/** A new object each time the composer is asked to start on an occasion. */
interface ComposePreset {
  occasionId: string | null;
}

export default function GreetingsContent() {
  const canManage = useCan('send-messages');
  const queryClient = useQueryClient();
  const [composePreset, setComposePreset] = useState<ComposePreset>({
    occasionId: null,
  });
  const [composeOpen, setComposeOpen] = useState(false);
  const router = useRouter();
  const searchParams = useSearchParams();
  const askedGreeting = searchParams.get('greeting');
  const ask =
    canManage && askedGreeting
      ? (searchParams.get('copilotAction') ?? askedGreeting)
      : null;
  const [seenAsk, setSeenAsk] = useState<string | null>(null);
  const [editTarget, setEditTarget] = useState<OccasionGreeting | null>(null);
  const [sendTarget, setSendTarget] = useState<OccasionGreeting | null>(null);
  const [cardPreview, setCardPreview] = useState<OccasionGreeting | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<OccasionGreeting | null>(
    null
  );

  if (ask !== seenAsk) {
    setSeenAsk(ask);
    if (askedGreeting && ask) {
      setComposePreset({
        occasionId: occasionById(askedGreeting)?.id ?? null,
      });
      setComposeOpen(true);
    }
  }

  const handleComposeOpenChange = (open: boolean) => {
    setComposeOpen(open);
    if (!open && askedGreeting) {
      replaceUrl(router, '/broadcasts?tab=greetings');
    }
  };

  const greetingsQuery = useQuery({
    queryKey: ['occasion-greetings'],
    queryFn: () => api<OccasionGreeting[]>('/api/greetings'),
    refetchInterval: (query) =>
      query.state.data?.some((g) => isGreetingDeliveryInFlight(g.delivery))
        ? GREETING_IN_FLIGHT_POLL_MS
        : false,
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) =>
      api(`/api/greetings/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['occasion-greetings'] });
      setDeleteTarget(null);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const today = useMemo(() => new Date(), []);
  const upcoming = useMemo(() => upcomingOccasions(today).slice(0, 6), [today]);

  const greetings = greetingsQuery.data ?? [];

  if (greetingsQuery.isPending) {
    return (
      <div className="flex items-center justify-center py-24">
        <ConvoRealLoader />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-slate-400">
          Festival and occasion greetings, written in your agency&apos;s voice
          and broadcast to your clients with a festive card image.
          <InfoHint
            text={`AI composing costs ${AI_FEATURE_COSTS.greetings_generate} credits per greeting (text + card image, refunded if the text fails). The card carries your brand card from Settings → Showcase, or your agency name when you have not added one. Sends go out on the shared occasion_greeting WhatsApp template — Meta reviews it once per account, then every occasion reuses it. Contacts who replied STOP ALERTS are excluded automatically.`}
          />
        </p>
        <GatedButton
          canAct={canManage}
          gateReason="create greetings"
          onClick={() => {
            setComposePreset({ occasionId: null });
            setComposeOpen(true);
          }}
        >
          <Plus className="h-4 w-4" />
          New Greeting
        </GatedButton>
      </div>

      {upcoming.length > 0 && (
        <div className="flex gap-2 overflow-x-auto pb-1">
          {upcoming.map(({ occasion, date }) => {
            const days = daysUntil(date, today);
            return (
              <button
                key={occasion.id}
                disabled={!canManage}
                onClick={() => {
                  setComposePreset({ occasionId: occasion.id });
                  setComposeOpen(true);
                }}
                className="hover:border-primary/50 flex min-w-36 shrink-0 flex-col items-start gap-0.5 rounded-xl border border-slate-800 bg-slate-900/50 px-3.5 py-2.5 text-left transition-colors disabled:cursor-default"
              >
                <span className="text-lg">{occasion.emoji}</span>
                <span className="text-sm font-medium text-white">
                  {occasion.label}
                </span>
                <span className="text-xs text-slate-500">
                  {format(date, 'd MMM')} ·{' '}
                  {days === 0
                    ? 'today'
                    : `in ${days} day${days === 1 ? '' : 's'}`}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {greetingsQuery.isError ? (
        <LoadError
          what="greetings"
          onRetry={() => greetingsQuery.refetch()}
          retrying={greetingsQuery.isFetching}
        />
      ) : greetings.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-slate-800 bg-slate-900/50 py-16 text-center">
          <PartyPopper className="h-8 w-8 text-slate-600" />
          <p className="text-sm font-medium text-slate-300">No greetings yet</p>
          <p className="max-w-md text-xs text-slate-500">
            Pick an upcoming occasion above — the AI writes the greeting in your
            agency&apos;s name and designs the card, ready to broadcast to your
            clients.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {greetings.map((g) => (
            <div
              key={g.id}
              className="rounded-xl border border-slate-800 bg-slate-900/50 p-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex min-w-0 flex-1 gap-3">
                  {g.image_path && (
                    <button
                      type="button"
                      onClick={() => setCardPreview(g)}
                      aria-label={`View the ${g.occasion_label} card full size`}
                      className="h-16 w-16 shrink-0 cursor-zoom-in overflow-hidden rounded-lg border border-slate-800 bg-slate-900 hover:border-slate-600"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={storagePublicUrl(g.image_path)}
                        alt={g.occasion_label}
                        className="h-full w-full object-contain"
                      />
                    </button>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate font-medium text-white">
                        {g.occasion_label}
                      </span>
                      <span
                        className={cn(
                          'inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold',
                          STATUS_STYLES[
                            greetingStatusDisplay(g.status, g.delivery).tone
                          ]
                        )}
                      >
                        {greetingStatusDisplay(g.status, g.delivery).label}
                      </span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-xs text-slate-400">
                      {g.message_text}
                    </p>
                    <p className="mt-1.5 text-xs text-slate-500">
                      {g.sent_at
                        ? `Sent ${format(new Date(g.sent_at), 'd MMM yyyy, h:mm a')}`
                        : `Created ${format(new Date(g.created_at), 'd MMM yyyy')}`}
                      {g.broadcast_id && (
                        <Link
                          href={`/broadcasts/${g.broadcast_id}`}
                          className="text-primary ml-2 inline-flex items-center gap-1 hover:underline"
                        >
                          View delivery
                          <ExternalLink className="h-3 w-3" />
                        </Link>
                      )}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <GatedButton
                    canAct={canManage}
                    gateReason="send greetings"
                    size="sm"
                    onClick={() => setSendTarget(g)}
                  >
                    <Send className="h-3.5 w-3.5" />
                    {g.status === 'sent' ? 'Send again' : 'Send'}
                  </GatedButton>
                  <GatedButton
                    canAct={canManage}
                    gateReason="edit greetings"
                    size="sm"
                    variant="ghost"
                    aria-label={`Edit the ${g.occasion_label} greeting`}
                    title="Edit greeting"
                    onClick={() => setEditTarget(g)}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </GatedButton>
                  <GatedButton
                    canAct={canManage}
                    gateReason="delete greetings"
                    size="sm"
                    variant="ghost"
                    disabled={deleteMutation.isPending}
                    aria-label={`Delete the ${g.occasion_label} greeting`}
                    title="Delete greeting"
                    onClick={() => setDeleteTarget(g)}
                  >
                    <Trash2 className="h-3.5 w-3.5 text-rose-400" />
                  </GatedButton>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <ComposeGreetingDialog
        open={composeOpen}
        preset={composePreset}
        ask={ask}
        onOpenChange={handleComposeOpenChange}
      />
      <EditGreetingDialog
        greeting={editTarget}
        onClose={() => setEditTarget(null)}
      />
      <SendGreetingDialog
        greeting={
          sendTarget
            ? (greetings.find((g) => g.id === sendTarget.id) ?? sendTarget)
            : null
        }
        onClose={() => setSendTarget(null)}
      />
      <Dialog
        open={!!deleteTarget}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete greeting?</DialogTitle>
            <DialogDescription>
              The “{deleteTarget?.occasion_label}” greeting will be removed.
              Broadcasts already sent are not affected.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={deleteMutation.isPending}
              onClick={() =>
                deleteTarget && deleteMutation.mutate(deleteTarget.id)
              }
            >
              {deleteMutation.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Trash2 className="h-3.5 w-3.5" />
              )}
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={!!cardPreview}
        onOpenChange={(o) => !o && setCardPreview(null)}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{cardPreview?.occasion_label}</DialogTitle>
          </DialogHeader>
          {cardPreview?.image_path && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={storagePublicUrl(cardPreview.image_path)}
              alt={`${cardPreview.occasion_label} card`}
              className="max-h-[70vh] w-full rounded-lg border border-slate-800 bg-slate-950 object-contain"
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

const DISCARD_GREETING_DRAFT =
  'Discard draft? The greeting you composed will be lost.';
const DISCARD_GREETING_CHANGES =
  'Discard changes? Your edits to this greeting will be lost.';

function ComposeGreetingDialog({
  open,
  preset,
  ask,
  onOpenChange,
}: {
  open: boolean;
  preset: ComposePreset;
  ask: string | null;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const [occasionId, setOccasionId] = useState<string>(
    preset.occasionId ?? OCCASIONS[0].id
  );
  const [customLabel, setCustomLabel] = useState('');
  const [tone, setTone] = useState<GreetingTone>('warm');
  const [notes, setNotes] = useState('');
  const [withImage, setWithImage] = useState(true);
  const [message, setMessage] = useState('');
  const [imagePath, setImagePath] = useState<string | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [cardStatus, setCardStatus] = useState<'loading' | 'ready' | 'error'>(
    'loading'
  );
  const [cardExpanded, setCardExpanded] = useState(false);
  const [lastPreset, setLastPreset] = useState<ComposePreset | null>(null);

  const isCustom = occasionId === CUSTOM_OCCASION;
  const occasionLabel = isCustom
    ? customLabel.trim()
    : (OCCASIONS.find((o) => o.id === occasionId)?.label ?? '');

  const hasDraft =
    message.trim() !== '' || notes.trim() !== '' || customLabel.trim() !== '';

  // Closing the composer discards the greeting it was still composing.
  const runRef = useRef(0);
  const generateMutation = useMutation<
    { text: string; imagePath: string | null; imageUrl: string | null },
    Error,
    number
  >({
    mutationFn: () =>
      api('/api/greetings/generate', {
        method: 'POST',
        body: JSON.stringify({
          occasion: occasionLabel,
          tone,
          notes: notes.trim() || undefined,
          generateImage: withImage,
        }),
      }),
    onSuccess: (result, run) => {
      if (run !== runRef.current) return;
      setMessage(result.text);
      // Always replace, never merge: a second compose with images off —
      // or one whose image failed — would otherwise keep the previous
      // occasion's card and attach it to the new greeting.
      setImagePath(result.imagePath);
      setImageUrl(result.imageUrl);
      setCardStatus('loading');
      setCardExpanded(ask != null);
      if (withImage && !result.imagePath) {
        toast.info('Card image could not be generated — the text is ready.');
      }
    },
    onError: (err: Error) => toast.error(err.message),
  });

  if (open && preset !== lastPreset) {
    setLastPreset(preset);
    if (preset.occasionId && !hasDraft && !generateMutation.isPending) {
      setOccasionId(preset.occasionId);
    }
  }

  const reset = () => {
    runRef.current += 1;
    generateMutation.reset();
    setMessage('');
    setImagePath(null);
    setImageUrl(null);
    setCardStatus('loading');
    setCardExpanded(false);
    setNotes('');
    setCustomLabel('');
  };

  const requestClose = () => {
    if (hasDraft && !window.confirm(DISCARD_GREETING_DRAFT)) return;
    onOpenChange(false);
    reset();
  };

  useEffect(() => {
    if (!open || !ask || !takeGreetingCompose(ask)) return;
    if (hasDraft || generateMutation.isPending) {
      toast.info(GREETING_COMPOSE_BUSY);
      return;
    }
    generateMutation.mutate(runRef.current);
  }, [open, ask, hasDraft, generateMutation]);

  const saveMutation = useMutation({
    mutationFn: () =>
      api<OccasionGreeting>('/api/greetings', {
        method: 'POST',
        body: JSON.stringify({
          occasionId: isCustom ? undefined : occasionId,
          occasionLabel,
          messageText: message,
          imagePath: imagePath ?? undefined,
        }),
      }),
    onSuccess: () => {
      toast.success('Greeting saved — send it whenever you are ready.');
      queryClient.invalidateQueries({ queryKey: ['occasion-greetings'] });
      onOpenChange(false);
      reset();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) onOpenChange(true);
        else requestClose();
      }}
    >
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>New occasion greeting</DialogTitle>
          <DialogDescription>
            The AI writes it in your agency&apos;s name and designs a festive
            card with your agency branding — costs{' '}
            {AI_FEATURE_COSTS.greetings_generate} credits per compose. You can
            also write it yourself for free.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {generateMutation.isPending && (
            <p
              role="status"
              className="flex items-center gap-2 text-sm text-slate-300"
            >
              <Loader2 className="text-primary h-4 w-4 shrink-0 animate-spin" />
              {GREETING_COMPOSING}
            </p>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="gr-occasion">Occasion</Label>
              <select
                id="gr-occasion"
                value={occasionId}
                onChange={(e) => setOccasionId(e.target.value)}
                className="focus:border-primary w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:outline-none"
              >
                {OCCASIONS.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.emoji} {o.label}
                  </option>
                ))}
                <option value={CUSTOM_OCCASION}>✍️ Custom occasion…</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="gr-tone">Tone</Label>
              <select
                id="gr-tone"
                value={tone}
                onChange={(e) => setTone(e.target.value as GreetingTone)}
                className="focus:border-primary w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white capitalize focus:outline-none"
              >
                {GREETING_TONES.map((t) => (
                  <option key={t} value={t} className="capitalize">
                    {t}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {isCustom && (
            <div className="space-y-1.5">
              <Label htmlFor="gr-custom">Occasion name</Label>
              <Input
                id="gr-custom"
                value={customLabel}
                onChange={(e) => setCustomLabel(e.target.value)}
                placeholder="e.g. Our 10th Anniversary"
              />
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="gr-notes">Anything to include? (optional)</Label>
            <Input
              id="gr-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. mention that our office is closed on the day"
            />
          </div>
          <div className="flex items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-sm text-slate-300">
              <input
                type="checkbox"
                checked={withImage}
                onChange={(e) => setWithImage(e.target.checked)}
                className="accent-primary h-4 w-4"
              />
              Design a festive card image
            </label>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!occasionLabel || generateMutation.isPending}
              onClick={() => generateMutation.mutate(runRef.current)}
            >
              <Sparkles className="h-3.5 w-3.5" />
              {generateMutation.isPending
                ? 'Composing…'
                : message
                  ? 'Compose again'
                  : 'Compose with AI'}
            </Button>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="gr-message">Greeting message</Label>
            <Textarea
              id="gr-message"
              value={message}
              onChange={(e) =>
                setMessage(e.target.value.slice(0, GREETING_MESSAGE_MAX))
              }
              rows={4}
              placeholder="Wishing you and your family a joyous festival…"
            />
            <p className="text-right text-xs text-slate-500">
              {message.length}/{GREETING_MESSAGE_MAX}
            </p>
          </div>
          {imageUrl && (
            <div className="space-y-2">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setCardExpanded((v) => !v)}
                  disabled={cardStatus !== 'ready'}
                  aria-label={
                    cardExpanded ? 'Collapse card' : 'View card full size'
                  }
                  className={cn(
                    'relative h-24 w-24 shrink-0 overflow-hidden rounded-lg border border-slate-800 bg-slate-900',
                    cardStatus === 'ready' &&
                      'cursor-zoom-in hover:border-slate-600'
                  )}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={imageUrl}
                    alt="Greeting card"
                    onLoad={() => setCardStatus('ready')}
                    onError={() => setCardStatus('error')}
                    className={cn(
                      'h-full w-full object-contain transition-opacity',
                      cardStatus === 'ready' ? 'opacity-100' : 'opacity-0'
                    )}
                  />
                  {cardStatus === 'loading' && (
                    <Loader2 className="absolute inset-0 m-auto h-5 w-5 animate-spin text-slate-500" />
                  )}
                  {cardStatus === 'error' && (
                    <ImageOff className="absolute inset-0 m-auto h-5 w-5 text-slate-600" />
                  )}
                </button>
                <div className="min-w-0 space-y-1">
                  <p className="text-xs text-slate-400">
                    {cardStatus === 'loading'
                      ? 'Loading card…'
                      : cardStatus === 'error'
                        ? 'The card image could not be loaded. Compose again or remove it.'
                        : 'Card attached to this greeting.'}
                  </p>
                  <div className="flex flex-wrap gap-1">
                    {cardStatus === 'ready' && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setCardExpanded((v) => !v)}
                      >
                        {cardExpanded ? (
                          <Minimize2 className="mr-1.5 h-3.5 w-3.5" />
                        ) : (
                          <Maximize2 className="mr-1.5 h-3.5 w-3.5" />
                        )}
                        {cardExpanded ? 'Collapse' : 'View full size'}
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setImagePath(null);
                        setImageUrl(null);
                        setCardExpanded(false);
                      }}
                    >
                      Remove card
                    </Button>
                  </div>
                </div>
              </div>
              {cardExpanded && cardStatus === 'ready' && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={imageUrl}
                  alt="Greeting card, full size"
                  className="max-h-80 w-full rounded-lg border border-slate-800 bg-slate-950 object-contain"
                />
              )}
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={requestClose}>
            Cancel
          </Button>
          <Button
            disabled={
              !occasionLabel || !message.trim() || saveMutation.isPending
            }
            onClick={() => saveMutation.mutate()}
          >
            Save greeting
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EditGreetingDialog({
  greeting,
  onClose,
}: {
  greeting: OccasionGreeting | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [message, setMessage] = useState('');
  const [loadedId, setLoadedId] = useState<string | null>(null);

  if (greeting && greeting.id !== loadedId) {
    setLoadedId(greeting.id);
    setMessage(greeting.message_text);
  }

  const requestClose = () => {
    if (
      greeting &&
      message !== greeting.message_text &&
      !window.confirm(DISCARD_GREETING_CHANGES)
    )
      return;
    setLoadedId(null);
    onClose();
  };

  const saveMutation = useMutation({
    mutationFn: () =>
      api<OccasionGreeting>(`/api/greetings/${greeting!.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ messageText: message }),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['occasion-greetings'] });
      setLoadedId(null);
      onClose();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  return (
    <Dialog
      open={Boolean(greeting)}
      onOpenChange={(open) => {
        if (!open) requestClose();
      }}
    >
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Edit “{greeting?.occasion_label}” greeting</DialogTitle>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="gr-edit">Greeting message</Label>
          <Textarea
            id="gr-edit"
            value={message}
            onChange={(e) =>
              setMessage(e.target.value.slice(0, GREETING_MESSAGE_MAX))
            }
            rows={4}
          />
          <p className="text-right text-xs text-slate-500">
            {message.length}/{GREETING_MESSAGE_MAX}
          </p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={requestClose}>
            Cancel
          </Button>
          <Button
            disabled={!message.trim() || saveMutation.isPending}
            onClick={() => saveMutation.mutate()}
          >
            Save changes
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SendGreetingDialog({
  greeting,
  onClose,
}: {
  greeting: OccasionGreeting | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const { accountId, profile, user } = useAuth();
  const [sendChannel, setSendChannel] = useState<'engine' | 'personal'>(
    'engine'
  );
  const [audienceType, setAudienceType] = useState<
    'all' | 'tags' | 'contacts' | null
  >(null);
  const [tagIds, setTagIds] = useState<string[]>([]);
  const [selectedContacts, setSelectedContacts] = useState<ContactRow[]>([]);
  const [contactSearch, setContactSearch] = useState('');
  const deferredContactSearch = useDeferredValue(contactSearch.trim());
  const [optedInOnly, setOptedInOnly] = useState(false);

  const templateQuery = useQuery({
    queryKey: ['occasion-greeting-template'],
    queryFn: () => api<TemplateState>('/api/greetings/template'),
    enabled: Boolean(greeting) && sendChannel === 'engine',
  });

  // Counted in SQL (migration 284), not with a client-side
  // count: 'exact' over the account's contacts — see AGENTS.md §2.6.
  const optedInCountQuery = useQuery({
    queryKey: ['contacts', 'consent-counts'],
    queryFn: async () =>
      (await api<{ granted: number }>('/api/contacts/consent-counts')).granted,
    enabled: Boolean(greeting) && sendChannel === 'engine',
  });

  const tagsQuery = useQuery({
    queryKey: ['occasion-greetings', 'tags', accountId],
    queryFn: async () => {
      const supabase = createClient();
      const { data } = await supabase
        .from('tags')
        .select('id, name')
        .order('name');
      return (data ?? []) as TagRow[];
    },
    enabled:
      Boolean(greeting) && Boolean(accountId) && sendChannel === 'engine',
  });

  const contactsQuery = useQuery({
    queryKey: [
      'occasion-greetings',
      'contacts',
      accountId,
      deferredContactSearch,
    ],
    queryFn: async () => {
      const supabase = createClient();
      const term = `%${deferredContactSearch}%`;
      const digits = deferredContactSearch.replace(/\D/g, '');
      const or =
        digits.length >= 4
          ? `name.ilike.${term},phone.ilike.${term},phone.ilike.%${digits}%`
          : `name.ilike.${term},phone.ilike.${term}`;
      const { data, error } = await supabase
        .from('contacts')
        .select('id, name, phone')
        .eq('account_id', accountId!)
        .eq('is_merged', false)
        .not('phone', 'is', null)
        .or(or)
        .order('name', { ascending: true, nullsFirst: false })
        .limit(50);
      if (error) throw error;
      return (data ?? []) as ContactRow[];
    },
    enabled:
      Boolean(greeting) &&
      Boolean(accountId) &&
      audienceType === 'contacts' &&
      deferredContactSearch.length >= 2,
  });

  const setupMutation = useMutation({
    mutationFn: () =>
      api<{ status: string | null }>('/api/greetings/template', {
        method: 'POST',
      }),
    onSuccess: (result) => {
      queryClient.invalidateQueries({
        queryKey: ['occasion-greeting-template'],
      });
      toast.success(
        result.status === 'PENDING'
          ? 'Greeting template submitted to Meta for approval.'
          : 'Greeting template checked.'
      );
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const audience = useMemo<AudienceConfig | null>(() => {
    if (audienceType === 'all') return { type: 'all' };
    if (audienceType === 'tags' && tagIds.length > 0) {
      return { type: 'tags', tagIds };
    }
    if (audienceType === 'contacts' && selectedContacts.length > 0) {
      return {
        type: 'contacts',
        contactIds: selectedContacts.map((contact) => contact.id),
      };
    }
    return null;
  }, [audienceType, tagIds, selectedContacts]);

  const countQuery = useAudienceCount(
    greeting && sendChannel === 'engine' ? audience : null,
    { optedInOnly }
  );
  const recipientCount =
    audience && !countQuery.isFetching && !countQuery.isError
      ? countQuery.data
      : undefined;

  const resetAudience = () => {
    setAudienceType(null);
    setTagIds([]);
    setSelectedContacts([]);
    setContactSearch('');
  };

  const close = () => {
    resetAudience();
    onClose();
  };

  const sendMutation = useMutation({
    mutationFn: (payload: {
      audience: typeof audience;
      optedInOnly: boolean;
    }) =>
      api<{ broadcastId: string; recipientsCount: number }>(
        `/api/greetings/${greeting!.id}/send`,
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      ),
    onSuccess: (result) => {
      toast.success(
        `Greeting is going out to ${result.recipientsCount} contact${result.recipientsCount === 1 ? '' : 's'}.`
      );
      queryClient.invalidateQueries({ queryKey: ['occasion-greetings'] });
      close();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const latestSelection = useRef({ audience, optedInOnly });
  useEffect(() => {
    latestSelection.current = { audience, optedInOnly };
  }, [audience, optedInOnly]);

  const sendAfterRecount = async () => {
    const shown = recipientCount;
    const snapshot = { audience, optedInOnly };
    const outcome = recountOutcome(await countQuery.refetch(), shown);
    if (
      latestSelection.current.audience !== snapshot.audience ||
      latestSelection.current.optedInOnly !== snapshot.optedInOnly
    ) {
      toast.info(
        'You changed the audience while it was being counted. Nothing was sent. Check it and send again.'
      );
    } else if (outcome.kind === 'failed') {
      toast.error(
        "Couldn't recount the audience, so nothing was sent. Try again."
      );
    } else if (outcome.kind === 'empty') {
      toast.error(
        'Nobody in this audience can receive the greeting now. Nothing was sent.'
      );
    } else if (outcome.kind === 'changed') {
      toast.info(
        `The audience changed to ${outcome.label}. Check the number and send again.`
      );
    } else {
      sendMutation.mutate(snapshot);
    }
  };

  const openPersonalWhatsApp = () => {
    const contact = selectedContacts[0];
    const phone = contact?.phone?.replace(/\D/g, '') ?? '';
    if (!greeting || !contact || !phone) return;

    const message = buildPersonalGreetingMessage({
      messageText: greeting.message_text,
      contactName: contact.name,
      senderName: profile?.full_name,
      cardUrl: greeting.image_path
        ? storagePublicUrl(greeting.image_path)
        : null,
    });
    window.open(
      `https://wa.me/${phone}?text=${encodeURIComponent(message)}`,
      '_blank'
    );

    if (accountId && user?.id) {
      const supabase = createClient();
      void supabase.from('contact_notes').insert({
        contact_id: contact.id,
        account_id: accountId,
        user_id: user.id,
        note_text: `Opened ${greeting.occasion_label} greeting in personal WhatsApp.`,
      });
    }

    toast.success(
      `Opened personal WhatsApp for ${contact.name || contact.phone}.`
    );
    close();
  };

  const template = templateQuery.data;
  const approved = template?.status === 'APPROVED';
  const planBlock = template?.planBlockReason ?? null;

  const canSend =
    sendChannel === 'personal'
      ? selectedContacts.length === 1 && Boolean(selectedContacts[0]?.phone)
      : approved &&
        !planBlock &&
        recipientCount !== undefined &&
        recipientCount > 0;

  return (
    <Dialog open={Boolean(greeting)} onOpenChange={(open) => !open && close()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Send “{greeting?.occasion_label}” greeting</DialogTitle>
          <DialogDescription>
            {sendChannel === 'engine'
              ? 'Delivered from your ConvoReal business number as an approved WhatsApp template. Contacts who opted out are excluded automatically.'
              : 'Opens one personalized chat in your personal WhatsApp. You review and tap Send inside WhatsApp.'}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>Send from</Label>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className={cn(
                  sendChannel === 'engine' &&
                    'border-primary/60 bg-primary/15 text-primary hover:bg-primary/20 hover:text-primary'
                )}
                onClick={() => setSendChannel('engine')}
              >
                ConvoReal WhatsApp
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className={cn(
                  sendChannel === 'personal' &&
                    'border-primary/60 bg-primary/15 text-primary hover:bg-primary/20 hover:text-primary'
                )}
                onClick={() => {
                  setSendChannel('personal');
                  setAudienceType('contacts');
                  setSelectedContacts((contacts) => contacts.slice(0, 1));
                }}
              >
                <MessageCircle className="h-3.5 w-3.5" />
                Personal WhatsApp
              </Button>
            </div>
            <p className="text-xs text-slate-500">
              {sendChannel === 'engine'
                ? 'Automated delivery supports all contacts, tags, or a selected group.'
                : 'Personal WhatsApp opens one contact at a time and does not depend on a Meta template. Use it only with contacts who expect your message.'}
            </p>
          </div>
          {sendChannel === 'engine' && greeting?.status === 'sent' && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-300">
              {greetingInFlightWarning(greeting.delivery) ?? (
                <>
                  This greeting was already sent
                  {greeting.sent_at
                    ? ` on ${format(new Date(greeting.sent_at), 'd MMM yyyy')}`
                    : ''}
                  . Recipients who already received it will get it again.
                </>
              )}
            </div>
          )}
          {sendChannel === 'engine' && planBlock && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-300">
              {planBlock}
            </div>
          )}
          {sendChannel === 'engine' && template && !planBlock && !approved && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-300">
              {template.status === null && (
                <>
                  Your account doesn&apos;t have the greeting template yet. It
                  is submitted to Meta once and reused for every occasion.
                  <Button
                    size="sm"
                    className="mt-2 block"
                    disabled={setupMutation.isPending}
                    onClick={() => setupMutation.mutate()}
                  >
                    Set up greeting template
                  </Button>
                </>
              )}
              {template.status === 'PENDING' && (
                <>
                  The greeting template is awaiting Meta approval — sends unlock
                  the moment it is approved.
                </>
              )}
              {template.status === 'REJECTED' && (
                <>
                  Meta rejected the greeting template
                  {template.rejectionReason
                    ? `: ${template.rejectionReason}`
                    : ''}
                  . Edit and resubmit it from Settings → Templates.
                </>
              )}
              {template.status !== null &&
                !['PENDING', 'REJECTED'].includes(template.status) && (
                  <>
                    The greeting template is not usable right now (status:{' '}
                    {template.status}).
                  </>
                )}
            </div>
          )}
          <div className="space-y-1.5">
            <Label>
              {sendChannel === 'personal' ? 'Recipient' : 'Audience'}
            </Label>
            <div className="flex flex-wrap gap-2">
              {sendChannel === 'engine' && (
                <>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className={cn(
                      audienceType === 'all' &&
                        'border-primary/60 bg-primary/15 text-primary hover:bg-primary/20 hover:text-primary'
                    )}
                    onClick={() => setAudienceType('all')}
                  >
                    All contacts
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className={cn(
                      audienceType === 'tags' &&
                        'border-primary/60 bg-primary/15 text-primary hover:bg-primary/20 hover:text-primary'
                    )}
                    onClick={() => setAudienceType('tags')}
                  >
                    By tags
                  </Button>
                </>
              )}
              <Button
                type="button"
                size="sm"
                variant="outline"
                className={cn(
                  audienceType === 'contacts' &&
                    'border-primary/60 bg-primary/15 text-primary hover:bg-primary/20 hover:text-primary'
                )}
                onClick={() => setAudienceType('contacts')}
              >
                {sendChannel === 'personal'
                  ? 'Choose contact'
                  : 'Select contacts'}
              </Button>
            </div>
          </div>
          {sendChannel === 'engine' && audienceType === 'tags' && (
            <div className="flex flex-wrap gap-1.5">
              {(tagsQuery.data ?? []).map((tag) => {
                const active = tagIds.includes(tag.id);
                return (
                  <button
                    key={tag.id}
                    type="button"
                    onClick={() =>
                      setTagIds((prev) =>
                        active
                          ? prev.filter((id) => id !== tag.id)
                          : [...prev, tag.id]
                      )
                    }
                    className={cn(
                      'rounded-full border px-3 py-1 text-xs transition-colors',
                      active
                        ? 'border-primary bg-primary/15 text-white'
                        : 'border-slate-700 bg-slate-800/60 text-slate-300 hover:border-slate-500'
                    )}
                  >
                    {tag.name}
                  </button>
                );
              })}
              {tagsQuery.data?.length === 0 && (
                <p className="text-xs text-slate-500">
                  No tags yet — tag contacts first, or send to all.
                </p>
              )}
            </div>
          )}
          {audienceType === 'contacts' && (
            <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-900/40 p-3">
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="gr-contact-search">
                  {sendChannel === 'personal'
                    ? 'Choose contact'
                    : 'Choose contacts'}
                </Label>
                <span className="text-xs text-slate-400">
                  {selectedContacts.length} selected
                </span>
              </div>
              {selectedContacts.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {selectedContacts.map((contact) => (
                    <button
                      key={contact.id}
                      type="button"
                      onClick={() =>
                        setSelectedContacts((previous) =>
                          previous.filter((item) => item.id !== contact.id)
                        )
                      }
                      aria-label={`Remove ${contact.name || contact.phone}`}
                      className="border-primary/40 bg-primary/10 rounded-full border px-2.5 py-1 text-xs text-white"
                    >
                      {contact.name || contact.phone} ×
                    </button>
                  ))}
                </div>
              )}
              <div className="relative">
                <Input
                  clearable={false}
                  id="gr-contact-search"
                  value={contactSearch}
                  onChange={(event) => setContactSearch(event.target.value)}
                  placeholder="Search by name or phone"
                  autoComplete="off"
                  className="pr-9"
                />
                <ClearInputButton
                  value={contactSearch}
                  onClear={() => setContactSearch('')}
                />
              </div>
              <QuickAddContact
                query={contactSearch}
                onCreated={(contact) => {
                  const phone = contact.phone;
                  if (!phone) return;
                  const row = { id: contact.id, name: contact.name, phone };
                  setSelectedContacts((previous) =>
                    previous.some((item) => item.id === row.id)
                      ? previous
                      : sendChannel === 'personal'
                        ? [row]
                        : [...previous, row]
                  );
                  setContactSearch('');
                }}
              />
              {deferredContactSearch.length < 2 ? (
                <p className="text-xs text-slate-500">
                  Type at least 2 characters to find contacts.
                </p>
              ) : contactsQuery.isFetching ? (
                <div className="flex items-center gap-2 py-2 text-xs text-slate-500">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Searching contacts…
                </div>
              ) : contactsQuery.isError ? (
                <p className="text-xs text-rose-400">
                  Contacts could not be loaded. Try the search again.
                </p>
              ) : contactsQuery.data?.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No contacts match “{deferredContactSearch}”.
                </p>
              ) : (
                <div className="max-h-52 space-y-1 overflow-y-auto">
                  {(contactsQuery.data ?? []).map((contact) => {
                    const active = selectedContacts.some(
                      (selected) => selected.id === contact.id
                    );
                    return (
                      <button
                        key={contact.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() =>
                          setSelectedContacts((previous) =>
                            active
                              ? previous.filter(
                                  (item) => item.id !== contact.id
                                )
                              : sendChannel === 'personal'
                                ? [contact]
                                : [...previous, contact]
                          )
                        }
                        className={cn(
                          'flex w-full items-center gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors',
                          active
                            ? 'border-primary bg-primary/10'
                            : 'border-slate-800 bg-slate-950/40 hover:border-slate-600'
                        )}
                      >
                        <span
                          aria-hidden
                          className={cn(
                            'flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[10px]',
                            active
                              ? 'border-primary bg-primary text-primary-foreground'
                              : 'border-slate-600'
                          )}
                        >
                          {active ? '✓' : ''}
                        </span>
                        <span className="min-w-0">
                          <span className="block truncate text-sm text-white">
                            {contact.name || contact.phone}
                          </span>
                          {contact.name && (
                            <span className="block truncate text-xs text-slate-500">
                              {contact.phone}
                            </span>
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
          {sendChannel === 'engine' && (
            <div className="space-y-1">
              <label className="flex items-center gap-2 text-sm text-slate-300">
                <input
                  type="checkbox"
                  checked={optedInOnly}
                  onChange={(e) => setOptedInOnly(e.target.checked)}
                  className="accent-primary h-4 w-4"
                />
                Only clients who explicitly opted in
                {typeof optedInCountQuery.data === 'number' && (
                  <span className="text-xs text-slate-500">
                    ({optedInCountQuery.data} opted in)
                  </span>
                )}
              </label>
              <p className="text-xs text-slate-500">
                Clients are asked to opt in the first time they message you on
                WhatsApp, and portal enquiry forms record consent too. Without
                this, the greeting goes to everyone except contacts who replied
                STOP ALERTS.
              </p>
            </div>
          )}
          {sendChannel === 'engine' && (
            <div
              className="flex items-center gap-2 text-xs text-slate-400"
              aria-live="polite"
            >
              {!audience ? (
                'Choose an audience to see how many contacts it reaches.'
              ) : countQuery.isError ? (
                <>
                  <span className="text-rose-400">
                    Couldn&apos;t count the audience.
                  </span>
                  <Button
                    variant="outline"
                    size="xs"
                    onClick={() => countQuery.refetch()}
                  >
                    Retry
                  </Button>
                </>
              ) : recipientCount === undefined ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Counting recipients…
                </>
              ) : recipientCount === 0 ? (
                'Nobody in this audience can receive the greeting.'
              ) : (
                `Reaches ${recipientCount.toLocaleString()} contact${recipientCount === 1 ? '' : 's'}.`
              )}
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button
            disabled={!canSend || sendMutation.isPending}
            onClick={() =>
              sendChannel === 'personal'
                ? openPersonalWhatsApp()
                : void sendAfterRecount()
            }
          >
            {sendChannel === 'personal' ? (
              <MessageCircle className="h-4 w-4" />
            ) : (
              <Send className="h-4 w-4" />
            )}
            {sendChannel === 'personal'
              ? 'Open personal WhatsApp'
              : recipientCount
                ? `${greeting?.status === 'sent' ? 'Send again' : 'Send'} to ${recipientCount.toLocaleString()} contact${recipientCount === 1 ? '' : 's'}`
                : greeting?.status === 'sent'
                  ? 'Send again'
                  : 'Send greeting'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
