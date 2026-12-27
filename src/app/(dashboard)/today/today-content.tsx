'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import {
  BarChart3,
  CalendarDays,
  Check,
  Clock,
  Flame,
  Link2,
  MessageSquare,
  MessagesSquare,
  RefreshCw,
  Reply,
  Smartphone,
  Timer,
  UserPlus,
} from 'lucide-react';

import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button, buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { InfoHint } from '@/components/ui/info-hint';
import { ContactPhoto } from '@/components/contacts/contact-photo';
import { NameTagBadge } from '@/components/contacts/name-tag-badge';
import { LoadError } from '@/components/ui/load-error';
import {
  endOfLocalDay,
  loadExpiringSessions,
  loadHotGoingQuiet,
  loadRangeInsights,
  loadTodaysAgenda,
  type AgendaAppointment,
  type AgendaTodo,
  type ExpiringSessionItem,
  type QuietHotLead,
  type RangeInsights,
  type TodaysAgenda,
} from '@/lib/today/queries';
import {
  deadlineLabel,
  groupDeadlinesByDeal,
  loadDealDeadlines,
  todayDateKey,
  type DealDeadline,
} from '@/lib/deals/deadlines';
import {
  customRangeError,
  daysAgoStart,
  startOfLocalDay,
} from '@/lib/dashboard/date-utils';
import { hasPhone } from '@/lib/contacts/reachability';
import type { Contact } from '@/types';
import { resolveRequirementSource } from '@/lib/requirements/profiles';
import { COPILOT_APPOINTMENT_COMPLETED_EVENT } from '@/lib/copilot/actions';
import { formatDate } from '@/lib/format/date';
import { formatInrCompact } from '@/lib/format/currency';

const HOUR_MS = 3_600_000;

type RangePreset = 'today' | 'yesterday' | '7d' | '30d' | 'custom';

const RANGE_CHIPS: { key: RangePreset; label: string }[] = [
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
  { key: '7d', label: '7 days' },
  { key: '30d', label: '30 days' },
  { key: 'custom', label: 'Custom' },
];

/** [start, end] of the selected insights range in local time, or null
 *  while a custom range is still incomplete/invalid. */
function resolveRange(
  preset: RangePreset,
  customStart: string,
  customEnd: string
): [Date, Date] | null {
  switch (preset) {
    case 'today':
      return [startOfLocalDay(), endOfLocalDay()];
    case 'yesterday':
      return [daysAgoStart(1), endOfLocalDay(daysAgoStart(1))];
    case '7d':
      return [daysAgoStart(6), endOfLocalDay()];
    case '30d':
      return [daysAgoStart(29), endOfLocalDay()];
    case 'custom': {
      if (!customStart || !customEnd) return null;
      const start = new Date(`${customStart}T00:00:00`);
      const end = new Date(`${customEnd}T00:00:00`);
      if (isNaN(start.getTime()) || isNaN(end.getTime()) || start > end)
        return null;
      return [start, endOfLocalDay(end)];
    }
  }
}

type LoadKey = 'expiring' | 'hot' | 'agenda' | 'deadlines' | 'insights';

const NO_FAILURES: Record<LoadKey, boolean> = {
  expiring: false,
  hot: false,
  agenda: false,
  deadlines: false,
  insights: false,
};

type SectionFilter =
  'all' | 'windows' | 'hot' | 'replies' | 'agenda' | 'deadlines';

const FILTER_CHIPS: { key: SectionFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'windows', label: 'Windows' },
  { key: 'hot', label: 'Hot leads' },
  { key: 'replies', label: 'Replies' },
  { key: 'agenda', label: 'Agenda' },
  { key: 'deadlines', label: 'Deadlines' },
];

interface TodayPageProps {
  /**
   * Rendered inside the Focus tab rather than as a page of its own.
   * Focus supplies the heading and owns the day's agenda and deal
   * deadlines through its Tasks & visits and Deal deadlines cards, so
   * those are dropped here, as are the stat tiles that repeat the
   * section counts — what remains are the signals Focus has no card
   * for: reply windows, cooling leads, and the activity numbers.
   */
  embedded?: boolean;
}

// ------------------------------------------------------------
// Formatting helpers
// ------------------------------------------------------------

function countdownLabel(expiresAt: string, nowMs: number) {
  const diff = new Date(expiresAt).getTime() - nowMs;
  if (diff <= 0) return 'Expired';
  const h = Math.floor(diff / HOUR_MS);
  const m = Math.floor((diff % HOUR_MS) / 60_000);
  return h > 0 ? `${h}h ${m}m left` : `${m}m left`;
}

function agoLabel(at: string, nowMs: number) {
  const diff = Math.max(0, nowMs - new Date(at).getTime());
  const h = Math.floor(diff / HOUR_MS);
  if (h < 1) return `${Math.max(1, Math.floor(diff / 60_000))}m ago`;
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

function silentLabel(days: number) {
  if (days <= 0) return 'quiet today';
  return days === 1 ? '1 day silent' : `${days} days silent`;
}

function timeChip(iso: string) {
  return new Date(iso).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });
}

function refreshedLabel(refreshedAtMs: number, nowMs: number) {
  const mins = Math.floor((nowMs - refreshedAtMs) / 60_000);
  if (mins < 1) return 'Refreshed just now';
  return `Refreshed ${mins}m ago`;
}

function classificationBadge(c: Contact | null) {
  if (!c?.classification) return null;
  const cls =
    c.classification === 'Buyer'
      ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
      : c.classification === 'Agent'
        ? 'bg-sky-500/10 text-sky-400 border-sky-500/20'
        : 'bg-slate-800 text-slate-400 border-slate-700';
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[9px] font-bold ${cls}`}
    >
      {c.classification}
    </span>
  );
}

// ------------------------------------------------------------
// Page
// ------------------------------------------------------------

export default function TodayPage({ embedded = false }: TodayPageProps = {}) {
  const router = useRouter();
  const { user, accountId } = useAuth();

  const [expiring, setExpiring] = useState<ExpiringSessionItem[] | null>(null);
  const [expiringLoading, setExpiringLoading] = useState(true);

  const [hotLeads, setHotLeads] = useState<QuietHotLead[] | null>(null);
  const [hotLoading, setHotLoading] = useState(true);

  const [agenda, setAgenda] = useState<TodaysAgenda | null>(null);
  const [agendaLoading, setAgendaLoading] = useState(true);

  const [deadlines, setDeadlines] = useState<DealDeadline[] | null>(null);
  const [deadlinesLoading, setDeadlinesLoading] = useState(true);

  const [insights, setInsights] = useState<RangeInsights | null>(null);
  const [insightsLoading, setInsightsLoading] = useState(true);
  const [rangePreset, setRangePreset] = useState<RangePreset>('today');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');

  const [failed, setFailed] = useState<Record<LoadKey, boolean>>(NO_FAILURES);
  const markFailed = useCallback((key: LoadKey, value: boolean) => {
    setFailed((current) =>
      current[key] === value ? current : { ...current, [key]: value }
    );
  }, []);

  const [filter, setFilter] = useState<SectionFilter>('all');
  /** Agenda rows mid-way through their optimistic strikethrough. */
  const [completing, setCompleting] = useState<Set<string>>(new Set());

  const [refreshedAt, setRefreshedAt] = useState(() => Date.now());
  // 30s tick drives the countdown chips and the "Refreshed Xm ago"
  // label without re-fetching anything.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const loadAll = useCallback(() => {
    const db = createClient();
    setExpiringLoading(true);
    setHotLoading(true);
    setAgendaLoading(true);
    setDeadlinesLoading(true);

    // Fire everything in parallel; each section owns its skeleton so a
    // slow loader never blocks the others (same as the dashboard page).
    void loadExpiringSessions(db)
      .then((items) => {
        setExpiring(items);
        markFailed('expiring', false);
      })
      .catch((err) => {
        console.error('[today] expiring sessions failed:', err);
        markFailed('expiring', true);
      })
      .finally(() => setExpiringLoading(false));

    void loadHotGoingQuiet(db)
      .then((leads) => {
        setHotLeads(leads);
        markFailed('hot', false);
      })
      .catch((err) => {
        console.error('[today] hot leads failed:', err);
        markFailed('hot', true);
      })
      .finally(() => setHotLoading(false));

    void loadTodaysAgenda(db)
      .then((a) => {
        setAgenda(a);
        markFailed('agenda', false);
      })
      .catch((err) => {
        console.error('[today] agenda failed:', err);
        markFailed('agenda', true);
      })
      .finally(() => setAgendaLoading(false));

    if (accountId && !embedded) {
      void loadDealDeadlines(db, accountId, todayDateKey())
        .then((rows) => {
          setDeadlines(rows);
          markFailed('deadlines', false);
        })
        .catch((err) => {
          console.error('[today] deal deadlines failed:', err);
          markFailed('deadlines', true);
        })
        .finally(() => setDeadlinesLoading(false));
    } else {
      setDeadlinesLoading(false);
    }

    setRefreshedAt(Date.now());
    setNow(Date.now());
  }, [accountId, embedded, markFailed]);

  useEffect(() => {
    // Microtask defer keeps the synchronous loading-flag setters out of
    // the effect body (react-hooks/set-state-in-effect) — same pattern
    // as the pipelines page's fetchCurrency effect.
    if (accountId) Promise.resolve().then(() => loadAll());
  }, [accountId, loadAll]);

  useEffect(() => {
    const removeCompletedAppointment = (event: Event) => {
      const appointmentId = (event as CustomEvent<{ appointmentId?: string }>)
        .detail?.appointmentId;
      if (!appointmentId) return;
      setAgenda((current) =>
        current
          ? {
              ...current,
              appointments: current.appointments.filter(
                (appointment) => appointment.id !== appointmentId
              ),
            }
          : current
      );
      setCompleting((current) => {
        const key = `appointment-${appointmentId}`;
        if (!current.has(key)) return current;
        const next = new Set(current);
        next.delete(key);
        return next;
      });
    };
    window.addEventListener(
      COPILOT_APPOINTMENT_COMPLETED_EVENT,
      removeCompletedAppointment
    );
    return () =>
      window.removeEventListener(
        COPILOT_APPOINTMENT_COMPLETED_EVENT,
        removeCompletedAppointment
      );
  }, []);

  // Insights refetch on range change and on manual refresh (refreshedAt
  // bumps whenever loadAll runs). A stale-guard drops out-of-order
  // responses when the user flips ranges quickly.
  useEffect(() => {
    if (!accountId) return;
    const range = resolveRange(rangePreset, customStart, customEnd);
    if (!range) return; // incomplete custom range — keep showing the last numbers
    let cancelled = false;
    Promise.resolve().then(() => {
      setInsightsLoading(true);
      loadRangeInsights(createClient(), accountId, range[0], range[1])
        .then((data) => {
          if (cancelled) return;
          setInsights(data);
          markFailed('insights', false);
        })
        .catch((err) => {
          console.error('[today] insights failed:', err);
          if (!cancelled) markFailed('insights', true);
        })
        .finally(() => {
          if (!cancelled) setInsightsLoading(false);
        });
    });
    return () => {
      cancelled = true;
    };
  }, [accountId, rangePreset, customStart, customEnd, refreshedAt, markFailed]);

  // --- Split loader 1's list into the two visible sections ------------
  const { windowsClosing, awaitingReply } = useMemo(() => {
    const closing: ExpiringSessionItem[] = [];
    const awaiting: ExpiringSessionItem[] = [];
    for (const item of expiring ?? []) {
      const expiresIn = new Date(item.expiresAt).getTime() - now;
      if (expiresIn <= 6 * HOUR_MS) {
        closing.push(item);
      } else if (now - new Date(item.lastCustomerAt).getTime() > 2 * HOUR_MS) {
        awaiting.push(item); // recent (<2h) chats are excluded entirely
      }
    }
    return { windowsClosing: closing, awaitingReply: awaiting };
  }, [expiring, now]);

  const agendaCount =
    (agenda?.appointments.length ?? 0) + (agenda?.todos.length ?? 0);
  const deadlineGroups = useMemo(
    () => groupDeadlinesByDeal(deadlines ?? []),
    [deadlines]
  );
  const deadlineCount = deadlineGroups.length;

  // --- Row actions ------------------------------------------------------

  const handleHandled = (conversationId: string) => {
    setExpiring((prev) =>
      prev ? prev.filter((i) => i.conversation.id !== conversationId) : prev
    );
  };

  const handleMarkContacted = async (contact: Contact) => {
    const db = createClient();
    const { error } = await db
      .from('contacts')
      .update({ last_contacted_at: new Date().toISOString() })
      .eq('id', contact.id);
    if (error) {
      console.error('[today] mark contacted failed:', error);
      toast.error('Failed to mark as contacted');
      return;
    }
    setHotLeads((prev) =>
      prev ? prev.filter((l) => l.contact.id !== contact.id) : prev
    );
    toast.success(`${contact.name || contact.phone} marked as contacted`);
  };

  const handleOpenChatForContact = async (contact: Contact) => {
    if (!hasPhone(contact)) {
      toast.error('This contact has no phone number');
      return;
    }
    const db = createClient();
    const { data, error } = await db
      .from('conversations')
      .select('id')
      .eq('contact_id', contact.id)
      .order('updated_at', { ascending: false })
      .limit(1);
    if (error) console.error('[today] conversation lookup failed:', error);
    const conversationId = (data as { id: string }[] | null)?.[0]?.id;
    if (conversationId) {
      router.push(`/inbox?c=${conversationId}`);
    } else {
      // No thread yet — fall back to WhatsApp directly.
      window.open(
        `https://wa.me/${contact.phone.replace(/\D/g, '')}`,
        '_blank'
      );
    }
  };

  /** Open native WhatsApp, mark contacted, and log a note in one click. */
  const handleWhatsAppDirect = async (contact: Contact) => {
    if (!hasPhone(contact)) {
      toast.error('This contact has no phone number');
      return;
    }
    // 1. Open WhatsApp immediately (must be synchronous for popup blocker)
    window.open(`https://wa.me/${contact.phone.replace(/\D/g, '')}`, '_blank');

    // 2. Mark contacted + log note in the background
    const db = createClient();
    const now = new Date().toISOString();

    const [contactRes, noteRes] = await Promise.allSettled([
      db
        .from('contacts')
        .update({ last_contacted_at: now })
        .eq('id', contact.id),
      db.from('contact_notes').insert({
        contact_id: contact.id,
        user_id: user?.id,
        account_id: accountId,
        note_text: '📱 Contacted via personal WhatsApp',
      }),
    ]);

    const contactErr =
      contactRes.status === 'fulfilled'
        ? contactRes.value.error
        : contactRes.reason;
    const noteErr =
      noteRes.status === 'fulfilled' ? noteRes.value.error : noteRes.reason;

    if (contactErr)
      console.error('[today] whatsapp mark contacted failed:', contactErr);
    if (noteErr) console.error('[today] whatsapp note insert failed:', noteErr);

    // 3. Optimistically remove the card
    setHotLeads((prev) =>
      prev ? prev.filter((l) => l.contact.id !== contact.id) : prev
    );
    toast.success(`Opened WhatsApp for ${contact.name || contact.phone}`);
  };

  const completeAgendaItem = (
    kind: 'appointment' | 'todo',
    item: AgendaAppointment | AgendaTodo
  ) => {
    const key = `${kind}-${item.id}`;
    setCompleting((prev) => new Set(prev).add(key));

    // Optimistic: strikethrough now, drop the row 400ms later.
    window.setTimeout(() => {
      setAgenda((prev) => {
        if (!prev) return prev;
        return kind === 'appointment'
          ? {
              ...prev,
              appointments: prev.appointments.filter((a) => a.id !== item.id),
            }
          : { ...prev, todos: prev.todos.filter((t) => t.id !== item.id) };
      });
      setCompleting((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }, 400);

    const db = createClient();
    const update =
      kind === 'appointment'
        ? db
            .from('appointments')
            .update({ status: 'completed' })
            .eq('id', item.id)
        : db.from('todos').update({ completed: true }).eq('id', item.id);

    void update.then(({ error }) => {
      if (!error) return;
      console.error(`[today] complete ${kind} failed:`, error);
      toast.error(
        `Failed to complete ${kind === 'appointment' ? 'appointment' : 'to-do'}`
      );
      // Revert: un-strike and put the row back in order.
      setCompleting((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
      setAgenda((prev) => {
        if (!prev) return prev;
        if (kind === 'appointment') {
          const appt = item as AgendaAppointment;
          if (prev.appointments.some((a) => a.id === appt.id)) return prev;
          const appointments = [...prev.appointments, appt].sort((a, b) =>
            a.start_time.localeCompare(b.start_time)
          );
          return { ...prev, appointments };
        }
        const todo = item as AgendaTodo;
        if (prev.todos.some((t) => t.id === todo.id)) return prev;
        const todos = [...prev.todos, todo].sort((a, b) =>
          a.due_date.localeCompare(b.due_date)
        );
        return { ...prev, todos };
      });
    });
  };

  const anyLoading =
    expiringLoading || hotLoading || agendaLoading || deadlinesLoading;
  const embeddedHidden = (key: SectionFilter) =>
    embedded && (key === 'agenda' || key === 'deadlines');
  const show = (key: Exclude<SectionFilter, 'all'>) =>
    !embeddedHidden(key) && (filter === 'all' || filter === key);
  const collapsed = (loading: boolean, count: number, key: LoadKey) =>
    embedded && !loading && !failed[key] && count === 0;
  const rangeError =
    rangePreset === 'custom' ? customRangeError(customStart, customEnd) : null;

  return (
    <div className="space-y-6">
      {/* Header */}
      {!embedded && (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h1 className="text-3xl font-extrabold tracking-tight text-white">
              Today
            </h1>
            <p className="mt-1.5 text-xs leading-relaxed font-medium text-slate-400 sm:text-sm">
              Everything that needs your attention right now — reply windows,
              cooling leads, today&apos;s schedule, and your activity numbers.
            </p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={loadAll}
            disabled={anyLoading}
            className="shrink-0 cursor-pointer rounded-xl text-xs font-bold text-slate-400 hover:bg-slate-900/40 hover:text-white"
          >
            <RefreshCw
              className={`size-3.5 ${anyLoading ? 'animate-spin' : ''}`}
            />
            {refreshedLabel(refreshedAt, now)} · Refresh
          </Button>
        </div>
      )}

      {!embedded && (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <StatCard
            label="Windows closing"
            value={windowsClosing.length}
            loading={expiringLoading}
            failed={failed.expiring}
            icon={<Timer className="size-4 text-rose-400" />}
            valueClass="text-rose-400"
            hint="WhatsApp reply windows expire 24h after the customer's last message. Cards here have < 6h left — reply before the window shuts."
          />
          <StatCard
            label="Hot going quiet"
            value={hotLeads?.length ?? 0}
            loading={hotLoading}
            failed={failed.hot}
            icon={<Flame className="size-4 text-amber-400" />}
            valueClass="text-amber-400"
            hint="Leads tagged as 'Hot' who haven't been contacted in several days. Reach out before they lose interest."
          />
          <StatCard
            label="Awaiting reply"
            value={awaitingReply.length}
            loading={expiringLoading}
            failed={failed.expiring}
            icon={<MessagesSquare className="size-4 text-sky-400" />}
            valueClass="text-sky-400"
            hint="Active WhatsApp threads where the customer messaged you but you haven't responded in over 2 hours."
          />
          <StatCard
            label="Today's agenda"
            value={agendaCount}
            loading={agendaLoading}
            failed={failed.agenda}
            icon={<CalendarDays className="size-4 text-emerald-400" />}
            valueClass="text-emerald-400"
            hint="Your appointments and to-do items due today. Complete or reschedule them from here."
          />
        </div>
      )}

      {/* Activity insights */}
      <section className="space-y-4 rounded-xl border border-slate-800 bg-slate-900 p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="flex items-center gap-2 text-sm font-black tracking-wider text-white uppercase">
            <BarChart3 className="text-primary size-4" />
            Activity insights
            <InfoHint text="Your working numbers for the selected period — inquiries, contacts, message volume, replies, and showcase link opens." />
          </h2>
          <div className="flex flex-wrap items-center gap-1.5">
            {RANGE_CHIPS.map((chip) => (
              <button
                key={chip.key}
                type="button"
                onClick={() => setRangePreset(chip.key)}
                className={`cursor-pointer rounded-full border px-3 py-1 text-[11px] font-bold transition-colors ${
                  rangePreset === chip.key
                    ? 'border-primary/50 bg-primary/10 text-primary'
                    : 'border-slate-800 bg-slate-950/40 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                }`}
              >
                {chip.label}
              </button>
            ))}
          </div>
        </div>

        {rangePreset === 'custom' && (
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="date"
              value={customStart}
              max={customEnd || undefined}
              onChange={(e) => setCustomStart(e.target.value)}
              className="focus:ring-primary h-8 rounded-lg border border-slate-800 bg-slate-950 px-2.5 text-xs text-slate-200 [color-scheme:dark] focus:ring-1 focus:outline-none"
            />
            <span className="text-xs font-bold text-slate-500">to</span>
            <input
              type="date"
              value={customEnd}
              min={customStart || undefined}
              onChange={(e) => setCustomEnd(e.target.value)}
              className="focus:ring-primary h-8 rounded-lg border border-slate-800 bg-slate-950 px-2.5 text-xs text-slate-200 [color-scheme:dark] focus:ring-1 focus:outline-none"
            />
            {(!customStart || !customEnd) && (
              <span className="text-[11px] font-medium text-slate-500">
                Pick both dates to load the range
              </span>
            )}
            {rangeError && (
              <span
                role="alert"
                className="text-[11px] font-medium text-red-400"
              >
                {rangeError}
              </span>
            )}
          </div>
        )}

        {failed.insights &&
        !insightsLoading &&
        resolveRange(rangePreset, customStart, customEnd) ? (
          <LoadError
            what="activity insights"
            onRetry={() => setRefreshedAt(Date.now())}
          />
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
            <InsightTile
              label="New inquiries"
              value={insights?.newInquiries ?? 0}
              loading={insightsLoading}
              icon={<MessagesSquare className="size-3.5 text-sky-400" />}
              hint="New WhatsApp conversations opened in this period."
            />
            <InsightTile
              label="New contacts"
              value={insights?.newContacts ?? 0}
              loading={insightsLoading}
              icon={<UserPlus className="size-3.5 text-emerald-400" />}
              hint="Contacts added to your Engine in this period — from inbound chats, imports, or manual entry."
            />
            <InsightTile
              label="Msgs received"
              value={insights?.messagesReceived ?? 0}
              loading={insightsLoading}
              icon={<MessageSquare className="size-3.5 text-violet-400" />}
              hint="Inbound customer messages across all conversations."
            />
            <InsightTile
              label="Msgs sent"
              value={insights?.messagesSent ?? 0}
              loading={insightsLoading}
              icon={<Reply className="size-3.5 text-amber-400" />}
              hint="Outbound messages in this period, including AI bot replies."
            />
            <InsightTile
              label="Responded"
              value={insights?.respondedConversations ?? 0}
              suffix={
                insights && insights.inboundConversations > 0
                  ? `/ ${insights.inboundConversations}`
                  : undefined
              }
              loading={insightsLoading}
              icon={<Check className="size-3.5 text-teal-400" />}
              hint="Of the conversations where a customer wrote to you in this period, how many got a reply (you or the bot)."
            />
            <InsightTile
              label="Showcase opens"
              value={insights?.showcaseOpens ?? 0}
              loading={insightsLoading}
              icon={<Link2 className="size-3.5 text-rose-400" />}
              hint="How many times your shared showcase links were opened (from Showcase Pulse)."
            />
          </div>
        )}
      </section>

      {/* Filter chips */}
      <div className="flex flex-wrap gap-2">
        {FILTER_CHIPS.filter((chip) => !embeddedHidden(chip.key)).map(
          (chip) => (
            <button
              key={chip.key}
              type="button"
              onClick={() => setFilter(chip.key)}
              className={`cursor-pointer rounded-full border px-3.5 py-1.5 text-xs font-bold transition-colors ${
                filter === chip.key
                  ? 'border-primary/50 bg-primary/10 text-primary'
                  : 'border-slate-800 bg-slate-900 text-slate-400 hover:border-slate-700 hover:text-slate-200'
              }`}
            >
              {chip.label}
            </button>
          )
        )}
      </div>

      <div className="flex flex-col gap-6">
        {/* a) Windows closing */}
        {show('windows') && (
          <Section
            title="⏳ WhatsApp windows closing"
            count={windowsClosing.length}
            collapsed={collapsed(
              expiringLoading,
              windowsClosing.length,
              'expiring'
            )}
            hint="WhatsApp only lets you reply within 24h of the customer's last message. These conversations are about to expire — reply now or lose the window."
          >
            {expiringLoading ? (
              <SkeletonRows />
            ) : failed.expiring ? (
              <LoadError what="reply windows" onRetry={loadAll} />
            ) : windowsClosing.length === 0 ? (
              <EmptyState />
            ) : (
              <div className="flex flex-col gap-3">
                {windowsClosing.map((item) => (
                  <SessionCard
                    key={item.conversation.id}
                    item={item}
                    now={now}
                    mode="countdown"
                    onHandled={handleHandled}
                  />
                ))}
              </div>
            )}
          </Section>
        )}

        {/* b) Hot leads going quiet */}
        {show('hot') && (
          <Section
            title="🔥 Hot leads going quiet"
            count={hotLeads?.length ?? 0}
            collapsed={collapsed(hotLoading, hotLeads?.length ?? 0, 'hot')}
            hint="Contacts marked as 'Hot' in your pipeline who haven't heard from you recently. A quick WhatsApp or call can re-engage them."
          >
            {hotLoading ? (
              <SkeletonRows />
            ) : failed.hot ? (
              <LoadError what="hot leads" onRetry={loadAll} />
            ) : !hotLeads || hotLeads.length === 0 ? (
              <EmptyState />
            ) : (
              <div className="flex flex-col gap-3">
                {hotLeads.map(({ contact, daysSilent }) => {
                  const source = resolveRequirementSource(contact);
                  const areaHints = Array.from(
                    new Set([
                      ...(source.areas_of_interest ?? []),
                      ...(source.pref_areas ?? []),
                    ])
                  );
                  const budgetMax = source.pref_budget_max ?? source.max_budget;
                  return (
                    <div
                      key={contact.id}
                      className="flex flex-col gap-3 rounded-xl border border-slate-800 bg-slate-900 p-4 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="flex min-w-0 items-start gap-3">
                        <Avatar className="size-9 shrink-0 border border-slate-800">
                          <AvatarFallback className="bg-amber-500/10 text-xs font-black text-amber-400">
                            {(contact.name || contact.phone || '?')
                              .charAt(0)
                              .toUpperCase()}
                          </AvatarFallback>
                        </Avatar>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="truncate text-sm font-black text-white">
                              {contact.name || contact.phone}
                            </span>
                            <NameTagBadge tag={contact.name_tag} />
                            <span className="inline-flex items-center rounded-full border border-amber-500/25 bg-amber-500/10 px-2 py-0.5 text-[9px] font-bold text-amber-400">
                              {silentLabel(daysSilent)}
                            </span>
                          </div>
                          <p className="mt-0.5 text-xs font-medium text-slate-400">
                            {source.no_budget
                              ? 'Budget: no limit'
                              : budgetMax
                                ? `Budget: ${formatInrCompact(budgetMax)}`
                                : 'Budget: not specified'}
                          </p>
                          {areaHints.length > 0 && (
                            <div className="mt-1.5 flex flex-wrap gap-1.5">
                              {areaHints.slice(0, 3).map((area) => (
                                <span
                                  key={area}
                                  className="inline-flex items-center rounded-lg border border-slate-800 bg-slate-950/40 px-2 py-0.5 text-[9px] font-bold text-slate-400"
                                >
                                  {area}
                                </span>
                              ))}
                              {areaHints.length > 3 && (
                                <span className="self-center text-[9px] font-bold text-slate-500">
                                  +{areaHints.length - 3}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <Button
                          size="sm"
                          onClick={() => void handleOpenChatForContact(contact)}
                          className="cursor-pointer rounded-xl text-xs font-bold"
                        >
                          <MessageSquare className="size-3.5" />
                          Open chat
                        </Button>
                        <Button
                          size="sm"
                          onClick={() => void handleWhatsAppDirect(contact)}
                          className="cursor-pointer rounded-xl bg-emerald-600 text-xs font-bold text-white hover:bg-emerald-700"
                        >
                          <Smartphone className="size-3.5" />
                          WhatsApp
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => void handleMarkContacted(contact)}
                          className="cursor-pointer rounded-xl text-xs font-bold text-slate-400 hover:bg-slate-800/60 hover:text-white"
                        >
                          <Check className="size-3.5" />
                          Mark contacted
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Section>
        )}

        {/* c) Awaiting your reply */}
        {show('replies') && (
          <Section
            title="💬 Awaiting your reply"
            count={awaitingReply.length}
            collapsed={collapsed(
              expiringLoading,
              awaitingReply.length,
              'expiring'
            )}
            hint="Conversations where the customer sent a message and is waiting for your response. Older unanswered threads appear first."
          >
            {expiringLoading ? (
              <SkeletonRows />
            ) : failed.expiring ? (
              <LoadError
                what="conversations awaiting reply"
                onRetry={loadAll}
              />
            ) : awaitingReply.length === 0 ? (
              <EmptyState />
            ) : (
              <div className="flex flex-col gap-3">
                {awaitingReply.map((item) => (
                  <SessionCard
                    key={item.conversation.id}
                    item={item}
                    now={now}
                    mode="ago"
                    onHandled={handleHandled}
                  />
                ))}
              </div>
            )}
          </Section>
        )}

        {/* d) Today's agenda */}
        {show('agenda') && (
          <Section
            title="📅 Today's agenda"
            count={agendaCount}
            hint="Site visits, follow-up calls, and to-do items scheduled for today. Check them off as you go."
          >
            {agendaLoading ? (
              <SkeletonRows />
            ) : failed.agenda ? (
              <LoadError what="today's agenda" onRetry={loadAll} />
            ) : agendaCount === 0 ? (
              <EmptyState />
            ) : (
              <div className="flex flex-col gap-3">
                {agenda?.appointments.map((appt) => {
                  const striking = completing.has(`appointment-${appt.id}`);
                  return (
                    <div
                      key={appt.id}
                      className="flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-900 p-4"
                    >
                      <button
                        type="button"
                        onClick={() => completeAgendaItem('appointment', appt)}
                        disabled={striking}
                        aria-label={`Mark appointment "${appt.title}" completed`}
                        className={`flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-full border transition-colors ${
                          striking
                            ? 'border-emerald-500 bg-emerald-500/20 text-emerald-400'
                            : 'border-slate-600 text-transparent hover:border-emerald-400 hover:text-emerald-400/60'
                        }`}
                      >
                        <Check className="size-3" />
                      </button>
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold text-emerald-400">
                        <Clock className="size-3" />
                        {timeChip(appt.start_time)}
                      </span>
                      <div
                        className={`min-w-0 flex-1 ${striking ? 'line-through opacity-50' : ''}`}
                      >
                        <p className="truncate text-sm font-bold text-white">
                          {appt.title}
                        </p>
                        <p className="truncate text-xs font-medium text-slate-400">
                          {[
                            appt.contact?.name || appt.contact?.phone,
                            appt.property?.title,
                            appt.property?.location || appt.location,
                          ]
                            .filter(Boolean)
                            .join(' · ') || 'No details'}
                        </p>
                      </div>
                    </div>
                  );
                })}
                {agenda?.todos.map((todo) => {
                  const striking = completing.has(`todo-${todo.id}`);
                  const overdue = new Date(todo.due_date).getTime() < now;
                  return (
                    <div
                      key={todo.id}
                      className="flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-900 p-4"
                    >
                      <button
                        type="button"
                        onClick={() => completeAgendaItem('todo', todo)}
                        disabled={striking}
                        aria-label={`Mark to-do "${todo.title}" completed`}
                        className={`flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-full border transition-colors ${
                          striking
                            ? 'border-emerald-500 bg-emerald-500/20 text-emerald-400'
                            : 'border-slate-600 text-transparent hover:border-emerald-400 hover:text-emerald-400/60'
                        }`}
                      >
                        <Check className="size-3" />
                      </button>
                      <span
                        className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                          overdue
                            ? 'border-rose-500/25 bg-rose-500/10 text-rose-400'
                            : 'border-slate-700 bg-slate-800/60 text-slate-300'
                        }`}
                      >
                        <Clock className="size-3" />
                        {overdue ? 'Overdue' : `Due ${timeChip(todo.due_date)}`}
                      </span>
                      <div
                        className={`min-w-0 flex-1 ${striking ? 'line-through opacity-50' : ''}`}
                      >
                        <p className="truncate text-sm font-bold text-white">
                          {todo.title}
                        </p>
                        {(todo.contact || todo.property) && (
                          <p className="truncate text-xs font-medium text-slate-400">
                            {[
                              todo.contact?.name || todo.contact?.phone,
                              todo.property?.title,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Section>
        )}

        {/* e) Deal deadlines */}
        {show('deadlines') && (
          <Section
            title="🧾 Deal deadlines"
            count={deadlineCount}
            hint="Milestone target dates and expected close dates on live deals, due in the next two weeks or already past. Open the record to update the date or tick the milestone."
          >
            {deadlinesLoading ? (
              <SkeletonRows />
            ) : failed.deadlines ? (
              <LoadError what="deal deadlines" onRetry={loadAll} />
            ) : deadlineCount === 0 ? (
              <EmptyState />
            ) : (
              <div className="flex flex-col gap-3">
                {deadlineGroups.map((d) => (
                  <Link
                    key={d.dealId}
                    href={`/deals/${d.dealId}`}
                    className="flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-900 p-4 transition-colors hover:border-slate-600"
                  >
                    <span
                      className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                        d.urgency === 'overdue'
                          ? 'border-rose-500/25 bg-rose-500/10 text-rose-400'
                          : d.urgency === 'today'
                            ? 'border-amber-500/25 bg-amber-500/10 text-amber-300'
                            : 'border-slate-700 bg-slate-800/60 text-slate-300'
                      }`}
                    >
                      <Clock className="size-3" />
                      {deadlineLabel(d.daysLeft)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-bold text-white">
                        {d.subject}
                      </p>
                      <p className="truncate text-xs font-medium text-slate-400">
                        {d.titles.join(' · ')} · {formatDate(d.dueDate)}
                      </p>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </Section>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------
// Building blocks
// ------------------------------------------------------------

function InsightTile({
  label,
  value,
  suffix,
  loading,
  icon,
  hint,
}: {
  label: string;
  value: number;
  suffix?: string;
  loading: boolean;
  icon: React.ReactNode;
  hint?: string;
}) {
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-950/40 p-3">
      <div className="flex items-center justify-between gap-1">
        <span className="flex min-w-0 items-center truncate text-[10px] font-bold tracking-wider text-slate-400 uppercase">
          {label}
          {hint && <InfoHint text={hint} />}
        </span>
        <span className="shrink-0">{icon}</span>
      </div>
      <div className="mt-1.5 text-xl font-black text-white">
        {loading ? (
          <div className="h-7 w-9 animate-pulse rounded-md bg-slate-800" />
        ) : (
          <>
            {value}
            {suffix && (
              <span className="ml-1 text-xs font-bold text-slate-500">
                {suffix}
              </span>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function StatCard({
  label,
  value,
  loading,
  icon,
  valueClass,
  hint,
  failed = false,
}: {
  label: string;
  value: number;
  loading: boolean;
  icon: React.ReactNode;
  valueClass: string;
  hint?: string;
  failed?: boolean;
}) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900 p-5">
      <div className="flex items-center justify-between">
        <span className="flex items-center text-xs font-bold tracking-wider text-slate-400 uppercase">
          {label}
          {hint && <InfoHint text={hint} />}
        </span>
        {icon}
      </div>
      <div className={`mt-2.5 text-2xl font-black ${valueClass}`}>
        {loading ? (
          <div className="h-8 w-10 animate-pulse rounded-lg bg-slate-800" />
        ) : failed ? (
          '—'
        ) : (
          value
        )}
      </div>
    </div>
  );
}

function Section({
  title,
  count,
  children,
  hint,
  collapsed = false,
}: {
  title: string;
  count: number;
  children: React.ReactNode;
  hint?: string;
  collapsed?: boolean;
}) {
  if (collapsed)
    return (
      <section className="order-last flex items-center gap-2 rounded-xl border border-dashed border-slate-800 px-4 py-2.5">
        <h2 className="text-sm font-black text-slate-400">{title}</h2>
        <span className="flex items-center gap-1 text-xs font-medium text-slate-500">
          <Check className="size-3.5 text-emerald-400" />
          All clear
        </span>
      </section>
    );
  return (
    <section className="space-y-3">
      <h2 className="flex items-center gap-2 text-sm font-black text-white">
        <span className="flex items-center">
          {title}
          {hint && <InfoHint text={hint} />}
        </span>
        <span className="inline-flex items-center rounded-full border border-slate-700 bg-slate-800/60 px-2 py-0.5 text-[10px] font-bold text-slate-300">
          {count}
        </span>
      </h2>
      {children}
    </section>
  );
}

function SkeletonRows({ rows = 3 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-3">
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="rounded-xl border border-slate-800 bg-slate-900 p-4"
        >
          <div className="flex items-center gap-3">
            <div className="size-9 shrink-0 animate-pulse rounded-full bg-slate-800" />
            <div className="flex-1 space-y-2">
              <div className="h-3.5 w-1/3 animate-pulse rounded bg-slate-800" />
              <div className="h-3 w-2/3 animate-pulse rounded bg-slate-800" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

function EmptyState() {
  return (
    <div className="rounded-xl border border-dashed border-slate-800 py-8 text-center">
      <p className="text-xs font-medium text-slate-500">All clear here ✓</p>
    </div>
  );
}

function SessionCard({
  item,
  now,
  mode,
  onHandled,
}: {
  item: ExpiringSessionItem;
  now: number;
  mode: 'countdown' | 'ago';
  onHandled: (conversationId: string) => void;
}) {
  const { conversation, contact, lastCustomerAt, expiresAt } = item;
  const displayName = contact?.name || contact?.phone || 'Unknown contact';
  const urgent = new Date(expiresAt).getTime() - now < 2 * HOUR_MS;

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-slate-800 bg-slate-900 p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-start gap-3">
        <Avatar className="size-9 shrink-0 border border-slate-800">
          <AvatarFallback className="bg-primary/10 text-primary text-xs font-black">
            {displayName.charAt(0).toUpperCase()}
          </AvatarFallback>
          <ContactPhoto contact={contact} />
        </Avatar>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="truncate text-sm font-black text-white">
              {displayName}
            </span>
            {classificationBadge(contact)}
            {mode === 'countdown' ? (
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                  urgent
                    ? 'border-rose-500/25 bg-rose-500/10 text-rose-400'
                    : 'border-amber-500/25 bg-amber-500/10 text-amber-400'
                }`}
              >
                <Timer className="size-3" />
                {countdownLabel(expiresAt, now)}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full border border-sky-500/25 bg-sky-500/10 px-2 py-0.5 text-[10px] font-bold text-sky-400">
                <Clock className="size-3" />
                {agoLabel(lastCustomerAt, now)}
              </span>
            )}
          </div>
          {conversation.last_message_text && (
            <p className="mt-1 max-w-md truncate text-xs font-medium text-slate-400">
              {conversation.last_message_text}
            </p>
          )}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Link
          href={`/inbox?c=${conversation.id}`}
          className={cn(
            buttonVariants({ size: 'sm' }),
            'rounded-xl text-xs font-bold'
          )}
        >
          <MessageSquare className="size-3.5" />
          Open chat
        </Link>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => onHandled(conversation.id)}
          className="cursor-pointer rounded-xl text-xs font-bold text-slate-500 hover:bg-slate-800/60 hover:text-white"
        >
          Handled ✓
        </Button>
      </div>
    </div>
  );
}
