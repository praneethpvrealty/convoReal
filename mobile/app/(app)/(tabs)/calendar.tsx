import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import {
  Link,
  router,
  useFocusEffect,
  useLocalSearchParams,
} from 'expo-router';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ActivityIndicator,
  AppState,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { TAB_BAR_CLEARANCE } from '@/app/(app)/(tabs)/_layout';
import { QuickAddContact } from '@/components/quick-add-contact';
import {
  AppDialog,
  showAppDialog,
  useAppDialog,
} from '@/components/app-dialog';
import { TourTarget } from '@/components/copilot-tour';
import { InlineDateTimePicker } from '@/components/datetime-field';
import { ConvoRealLoader } from '@/components/loader';
import { PopIn } from '@/components/motion';
import { BottomSheet, sheetScrollArea } from '@/components/sheet';
import { ContactPeekCard } from '@/components/contact-peek-card';
import { EventDealLink } from '@/components/event-deal-link';
import {
  ClearableTextInput,
  ChoiceChip,
  EmptyState,
  FilterChip,
  Tag,
  fullName,
  nameRow,
  nameTagCap,
} from '@/components/ui';
import { useUndoBar, type UndoBarHandle } from '@/components/undo-bar';
import { apiFetch, ApiError } from '@/lib/api';
import { CALL_BACKS_QUERY_KEY, fetchCallBacks } from '@/lib/call-backs';
import { callBackBucket } from '@shared/lib/calendar/call-backs';
import { agendaPdfPath } from '@/lib/agenda-pdf';
import { useAuthStore } from '@/lib/auth-store';
import {
  DEAL_DATE_HORIZON_DAYS,
  DEAL_DATE_KIND_LABELS,
  DEAL_DATE_PAGE_ORDER,
  DEAL_DATE_PAGE_SIZE,
  dealDateHref,
  dealDateKey,
  dealDateLocalDay,
  dealDatesInRange,
  localDateKey,
  rollCalendarDay,
  sortDealDates,
  toDealDate,
  todayDateKey,
  type DealDate,
  type DealDateRow,
} from '@/lib/deal-calendar';
import { updateDealMilestone } from '@/lib/deal-workspace-api';
import { deadlineLabel } from '@/lib/focus';
import {
  appointmentStatusActions,
  ARCHIVED_VIEW_LABELS,
  ARCHIVED_VIEWS,
  archivableAppointmentIds,
  archivedInLists,
  archivedOnCalendar,
  canArchiveAppointment,
  chunkIds,
  isArchivedAppointment,
  sortTasksByTime,
  TASK_SORT_LABELS,
  TASK_SORT_MODES,
  toArchivedView,
  withoutArchivedAppointments,
  type ArchivedView,
  type TaskSortMode,
} from '@/lib/calendar-tasks';
import {
  buildUpcomingCalendarItems,
  loadEveryPage,
} from '@/lib/calendar-upcoming';
import { haptic } from '@/lib/haptics';
import { openContactChat } from '@/lib/open-chat';
import { queryClient } from '@/lib/query';
import { buildTodoParticipantCheckIn } from '@/lib/todo-check-in';
import { supabase } from '@/lib/supabase';
import {
  classificationColors,
  radius,
  spacing,
  useTheme,
  fonts,
} from '@/lib/theme';
import { eventTypeFields, type EventFieldKey } from '@/lib/event-fields';
import {
  addTodo,
  deleteCompletedTodos,
  deleteTodo,
  fetchTodos,
  restoreTodo,
  setTodoCompleted,
  sortTodos,
  updateTodo,
  type Todo,
  type TodoPriority,
} from '@/lib/todos';
import type { Appointment, AppointmentType, Contact } from '@/lib/types';
import {
  CLEAR_COMPLETED_LABEL,
  clearCompletedPrompt,
  completedTodoIds,
  DEAL_TASK_LABEL,
  DONE_TODOS_LABEL,
  isTodoOverdue,
  OVERDUE_TODO_LABEL,
  splitTodosByCompletion,
  TODO_PRIORITY_LABELS,
} from '@shared/lib/calendar/todo-groups';
import {
  hasUnsavedChanges,
  todoEditDraft,
  type TodoEditDraft,
} from '@/lib/unsaved-changes';
import { usePullRefresh } from '@/lib/use-pull-refresh';
import { useDebounced } from '@/lib/use-debounced';
import { CONTACT_LIST_COLUMNS } from '@shared/lib/contacts/list-columns';
import { EVENT_TYPE_LABELS } from '@shared/lib/calendar/event-type-defaults';
import { APPOINTMENT_SELECT } from '@shared/lib/calendar/calendar-data';
import {
  CLIENT_RESPONSE_LABELS,
  clientResponse,
  clientResponseNotice,
  type ClientResponse,
} from '@shared/lib/calendar/client-response';
import { clockTime } from '@shared/lib/format/list-time';
import {
  movedEventEnd,
  PAST_START_CONFIRM,
  startsInPast,
} from '@/lib/event-timing';
import { LoadErrorState } from '@/components/load-error';

const TYPE_META: Record<
  AppointmentType,
  { icon: keyof typeof Ionicons.glyphMap; label: string }
> = {
  site_visit: { icon: 'location', label: EVENT_TYPE_LABELS.site_visit },
  call: { icon: 'call', label: EVENT_TYPE_LABELS.call },
  follow_up: { icon: 'repeat', label: EVENT_TYPE_LABELS.follow_up },
  document: { icon: 'document-text', label: EVENT_TYPE_LABELS.document },
  meeting: { icon: 'people', label: EVENT_TYPE_LABELS.meeting },
  other: { icon: 'ellipse', label: EVENT_TYPE_LABELS.other },
};

const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

const UndoBarContext = createContext<UndoBarHandle['show']>(() => {});

function monthStart(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), 1);
}
function sameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}
function dayKey(d: Date): string {
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

async function fetchMonth(month: Date): Promise<Appointment[]> {
  const from = monthStart(month);
  const to = new Date(month.getFullYear(), month.getMonth() + 1, 1);
  return loadEveryPage(async (start, end) => {
    const { data, error } = await supabase
      .from('appointments')
      .select(APPOINTMENT_SELECT)
      .gte('start_time', from.toISOString())
      .lt('start_time', to.toISOString())
      .order('start_time', { ascending: true })
      .order('id', { ascending: true })
      .range(start, end);
    if (error) throw error;
    return (data ?? []) as unknown as Appointment[];
  });
}

async function fetchAppointment(id: string): Promise<Appointment | null> {
  const { data, error } = await supabase
    .from('appointments')
    .select(APPOINTMENT_SELECT)
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  return data as unknown as Appointment | null;
}

async function fetchUpcomingAppointments(now: Date): Promise<Appointment[]> {
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(0, 0, 0, 0);
  return loadEveryPage(async (from, to) => {
    const { data, error } = await supabase
      .from('appointments')
      .select(APPOINTMENT_SELECT)
      .gte('start_time', tomorrow.toISOString())
      .order('start_time', { ascending: true })
      .order('id', { ascending: true })
      .range(from, to);
    if (error) throw error;
    return (data ?? []) as unknown as Appointment[];
  });
}

/**
 * Deal dates (CAL-008): the milestone target dates, unpaid payment
 * tranches and expected close dates the deal_deadlines rule decides are
 * live (TXW-020), read a year ahead through the member-guarded function
 * — the same rule Focus, Today and the digest read. The calendar never
 * writes one; each row opens the deal record.
 */
async function fetchDealDates(
  accountId: string,
  today: string,
  horizonDays: number
): Promise<DealDate[]> {
  const rows = await loadEveryPage<DealDateRow>(async (from, to) => {
    let query = supabase.rpc('deal_deadlines', {
      target_account_id: accountId,
      p_today: today,
      p_horizon_days: horizonDays,
    });
    for (const column of DEAL_DATE_PAGE_ORDER) {
      query = query.order(column, { ascending: true });
    }
    const { data, error } = await query.range(from, to);
    if (error) throw error;
    return (data ?? []) as DealDateRow[];
  }, DEAL_DATE_PAGE_SIZE);
  return sortDealDates(rows.map((row) => toDealDate(row, today)));
}

export default function CalendarScreen() {
  const undo = useUndoBar({ bottomOffset: TAB_BAR_CLEARANCE });
  return (
    <UndoBarContext.Provider value={undo.show}>
      <CalendarContent undoBar={undo.element} />
    </UndoBarContext.Provider>
  );
}

function CalendarContent({ undoBar }: { undoBar: React.ReactNode }) {
  const { colors, fonts: f } = useTheme();
  const insets = useSafeAreaInsets();
  const { show: showDialog, dialogProps: screenDialogProps } = useAppDialog();
  const accountId = useAuthStore((s) => s.profile?.account_id);
  const [today, setToday] = useState(() => new Date());
  const params = useLocalSearchParams<{ eventId?: string | string[] }>();
  const eventId = Array.isArray(params.eventId)
    ? params.eventId[0]
    : params.eventId;
  const [month, setMonth] = useState(() => monthStart(today));
  const [selected, setSelected] = useState<Date>(today);
  const rollDay = useCallback((): boolean => {
    const current = { today, selected, month };
    const rolled = rollCalendarDay(current);
    if (rolled === current) return false;
    setToday(rolled.today);
    setSelected(rolled.selected);
    setMonth(rolled.month);
    return true;
  }, [today, selected, month]);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') rollDay();
    });
    return () => subscription.remove();
  }, [rollDay]);
  const [detail, setDetail] = useState<Appointment | null>(null);
  const [dismissedEventId, setDismissedEventId] = useState<string | null>(null);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['appointments', month.getFullYear(), month.getMonth()],
    queryFn: () => fetchMonth(month),
  });
  const todosQuery = useQuery({ queryKey: ['todos'], queryFn: fetchTodos });
  const upcomingAppointmentsQuery = useQuery({
    queryKey: ['appointments', 'upcoming', dayKey(today)],
    queryFn: () => fetchUpcomingAppointments(today),
  });
  const requestedEvent = useQuery({
    queryKey: ['appointment', eventId],
    queryFn: () => fetchAppointment(eventId!),
    enabled: !!eventId,
  });
  const todayKey = todayDateKey(today);
  const monthEndKey = localDateKey(
    new Date(month.getFullYear(), month.getMonth() + 1, 0)
  );
  const dealDatesQuery = useQuery({
    queryKey: ['deal-dates', accountId, todayKey],
    queryFn: () => fetchDealDates(accountId!, todayKey, DEAL_DATE_HORIZON_DAYS),
    enabled: !!accountId,
  });
  const rollDayRef = useRef(rollDay);
  const refetchDealDatesRef = useRef(dealDatesQuery.refetch);
  useEffect(() => {
    rollDayRef.current = rollDay;
    refetchDealDatesRef.current = dealDatesQuery.refetch;
  }, [rollDay, dealDatesQuery.refetch]);
  useEffect(() => {
    const timer = setInterval(() => rollDayRef.current(), 60_000);
    return () => clearInterval(timer);
  }, []);
  const focusedBefore = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (!focusedBefore.current) {
        focusedBefore.current = true;
        return;
      }
      if (!rollDayRef.current()) void refetchDealDatesRef.current();
    }, [])
  );
  const [dealOnly, setDealOnly] = useState(false);
  const canSeeCallBacks = useAuthStore(
    (s) => !!s.profile && s.profile.account_role !== 'viewer'
  );
  const callBacksQuery = useQuery({
    queryKey: CALL_BACKS_QUERY_KEY,
    queryFn: fetchCallBacks,
    enabled: canSeeCallBacks,
  });
  const callBacks = callBacksQuery.data ?? [];
  const callBacksDue = callBacks.filter(
    (c) => callBackBucket(c.start_time, today) !== 'upcoming'
  ).length;
  const userId = useAuthStore((s) => s.session?.user.id);
  const archivedViewQuery = useQuery({
    queryKey: ['calendar-archived-view', userId],
    enabled: !!userId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('profiles')
        .select('calendar_archived_view')
        .eq('user_id', userId!)
        .maybeSingle();
      if (error) throw error;
      return toArchivedView(data?.calendar_archived_view);
    },
  });
  const archivedView = archivedViewQuery.data ?? 'greyed';
  const refetchArchivedView = archivedViewQuery.refetch;
  useFocusEffect(
    useCallback(() => {
      void refetchArchivedView();
    }, [refetchArchivedView])
  );
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refetchArchivedView();
    });
    return () => subscription.remove();
  }, [refetchArchivedView]);
  const archivedViewWrites = useRef<Promise<void>>(Promise.resolve());
  const archivedViewLatest = useRef(0);
  function changeArchivedView(view: ArchivedView) {
    haptic.tap();
    if (!userId) return;
    const key = ['calendar-archived-view', userId];
    void queryClient.cancelQueries({ queryKey: key });
    queryClient.setQueryData(key, view);
    const write = ++archivedViewLatest.current;
    archivedViewWrites.current = archivedViewWrites.current.then(async () => {
      const { data, error } = await supabase
        .from('profiles')
        .update({ calendar_archived_view: view })
        .eq('user_id', userId)
        .select('id');
      if (error || !data?.length) {
        showDialog({ title: 'Could not save the archived setting' });
      }
      if (write === archivedViewLatest.current) {
        await queryClient.invalidateQueries({ queryKey: key });
      }
    });
  }
  const [taskSort, setTaskSort] = useState<TaskSortMode>('upcoming');
  const [archiving, setArchiving] = useState(false);
  const canEditTasks = useAuthStore((s) =>
    Boolean(
      s.profile &&
      s.profile.account_role !== 'viewer' &&
      !s.profile.is_read_only
    )
  );
  const pull = usePullRefresh(() => {
    const rolled = rollDay();
    return Promise.all([
      refetch(),
      todosQuery.refetch(),
      ...(rolled
        ? []
        : [upcomingAppointmentsQuery.refetch(), dealDatesQuery.refetch()]),
    ]);
  });

  const byDay = useMemo(() => {
    const map = new Map<string, Appointment[]>();
    for (const appt of withoutArchivedAppointments(
      data ?? [],
      archivedOnCalendar(archivedView)
    ).visible) {
      const key = dayKey(new Date(appt.start_time));
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(appt);
    }
    return map;
  }, [data, archivedView]);

  // Build the visible grid: leading blanks (Monday-first) + days.
  const cells = useMemo(() => {
    const first = monthStart(month);
    const daysInMonth = new Date(
      month.getFullYear(),
      month.getMonth() + 1,
      0
    ).getDate();
    const lead = (first.getDay() + 6) % 7; // Monday = 0
    const out: (Date | null)[] = Array(lead).fill(null);
    for (let d = 1; d <= daysInMonth; d++) {
      out.push(new Date(month.getFullYear(), month.getMonth(), d));
    }
    while (out.length % 7 !== 0) out.push(null);
    return out;
  }, [month]);

  const dealDatesByDay = useMemo(() => {
    const map = new Map<string, DealDate[]>();
    const monthDates = dealDatesInRange(
      dealDatesQuery.data ?? [],
      localDateKey(monthStart(month)),
      monthEndKey
    );
    for (const d of monthDates) {
      const key = dayKey(dealDateLocalDay(d.dueDate));
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(d);
    }
    return map;
  }, [dealDatesQuery.data, month, monthEndKey]);

  const dayAppointments = withoutArchivedAppointments(
    dealOnly ? [] : (byDay.get(dayKey(selected)) ?? []),
    archivedInLists(archivedView)
  ).visible;
  const dayDealDates = dealDatesByDay.get(dayKey(selected)) ?? [];
  const dayItems = sortTasksByTime(
    [
      ...dayDealDates.map((dealDate) => ({
        kind: 'deal' as const,
        at: dealDateLocalDay(dealDate.dueDate).getTime(),
        dealDate,
      })),
      ...dayAppointments.map((appointment) => ({
        kind: 'appointment' as const,
        at: new Date(appointment.start_time).getTime(),
        appointment,
      })),
    ],
    (item) => item.at,
    taskSort,
    today,
    (item) => item.kind === 'deal'
  );
  const monthArchive = useMemo(
    () => ({
      archivableIds: archivableAppointmentIds(data ?? []),
      archivedCount: new Set(
        [...(data ?? []), ...(upcomingAppointmentsQuery.data ?? [])]
          .filter(isArchivedAppointment)
          .map((a) => a.id)
      ).size,
    }),
    [data, upcomingAppointmentsQuery.data]
  );
  async function archiveMonthDone() {
    if (monthArchive.archivableIds.length === 0) return;
    haptic.tap();
    setArchiving(true);
    try {
      for (const chunk of chunkIds(monthArchive.archivableIds)) {
        await apiFetch<{ data: { ids: string[] } }>(
          '/api/appointments/archive',
          {
            method: 'POST',
            body: JSON.stringify({ ids: chunk, archived: true }),
          }
        );
      }
      haptic.success();
      queryClient.invalidateQueries({ queryKey: ['appointments'] });
    } catch (err) {
      queryClient.invalidateQueries({ queryKey: ['appointments'] });
      haptic.warn();
      showDialog({
        title: 'Could not archive',
        message:
          err instanceof ApiError
            ? err.message
            : 'Check your connection and try again.',
      });
    } finally {
      setArchiving(false);
    }
  }
  const upcomingItems = useMemo(
    () =>
      sortTasksByTime(
        buildUpcomingCalendarItems(
          withoutArchivedAppointments(
            dealOnly ? [] : (upcomingAppointmentsQuery.data ?? []),
            archivedInLists(archivedView)
          ).visible,
          dealOnly ? [] : (todosQuery.data ?? []),
          today,
          selected,
          dealDatesQuery.data ?? []
        ),
        (item) => item.dueAt,
        taskSort,
        today,
        (item) => item.kind === 'deal'
      ),
    [
      dealOnly,
      archivedView,
      taskSort,
      upcomingAppointmentsQuery.data,
      todosQuery.data,
      today,
      selected,
      dealDatesQuery.data,
    ]
  );
  const upcomingTodoIds = useMemo(
    () =>
      new Set(
        upcomingItems
          .filter((item) => item.kind === 'todo')
          .map((item) => (item.kind === 'todo' ? item.todo.id : ''))
      ),
    [upcomingItems]
  );
  const remainingTodos = useMemo(
    () =>
      sortTodos(todosQuery.data ?? []).filter(
        (todo) => !upcomingTodoIds.has(todo.id)
      ),
    [todosQuery.data, upcomingTodoIds]
  );
  const todoGroups = useMemo(
    () => splitTodosByCompletion(remainingTodos),
    [remainingTodos]
  );

  const requestedDetail =
    eventId && dismissedEventId !== eventId
      ? (requestedEvent.data ?? null)
      : null;
  const openedDetail = detail ?? requestedDetail;

  const [pdfBusy, setPdfBusy] = useState(false);
  async function openAgendaPdf() {
    if (pdfBusy) return;
    haptic.tap();
    setPdfBusy(true);
    try {
      const res = await apiFetch<{ data: { url: string } }>(
        agendaPdfPath(selected)
      );
      await WebBrowser.openBrowserAsync(res.data.url);
    } catch (err) {
      showDialog({
        title: 'Could not open the PDF',
        message:
          err instanceof ApiError ? err.message : 'Please try again shortly.',
      });
    } finally {
      setPdfBusy(false);
    }
  }

  function shiftMonth(delta: number) {
    haptic.tap();
    setMonth((m) => new Date(m.getFullYear(), m.getMonth() + delta, 1));
  }

  return (
    <View style={{ flex: 1 }}>
      <View
        style={[styles.screenHeader, { paddingTop: insets.top + spacing.sm }]}
      >
        <Text
          style={[
            styles.screenTitle,
            { color: colors.text, fontFamily: f.extrabold },
          ]}
        >
          Calendar
        </Text>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.md,
          }}
        >
          <Pressable
            onPress={openAgendaPdf}
            disabled={pdfBusy}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Download the selected day's agenda as PDF"
          >
            {pdfBusy ? (
              <ActivityIndicator size="small" color={colors.textMuted} />
            ) : (
              <Ionicons
                name="document-text-outline"
                size={24}
                color={colors.textMuted}
              />
            )}
          </Pressable>
          <Link href="/(app)/calendar-feed" asChild>
            <Pressable
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Subscribe in your calendar app"
            >
              <Ionicons
                name="share-outline"
                size={24}
                color={colors.textMuted}
              />
            </Pressable>
          </Link>
          <TourTarget id="new-appointment">
            <Link href="/(app)/appointment-new" asChild>
              <Pressable
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel="New appointment"
              >
                <Ionicons name="add-circle" size={30} color={colors.primary} />
              </Pressable>
            </Link>
          </TourTarget>
        </View>
      </View>

      <ScrollView
        keyboardShouldPersistTaps="handled"
        testID="calendar-screen"
        style={{ flex: 1 }}
        contentContainerStyle={{
          padding: spacing.lg,
          gap: spacing.md,
          paddingBottom: TAB_BAR_CLEARANCE,
        }}
        refreshControl={
          <RefreshControl
            refreshing={pull.refreshing}
            onRefresh={pull.onRefresh}
            tintColor={colors.primary}
          />
        }
      >
        {/* Month header */}
        <View style={styles.monthHeader}>
          <Pressable
            onPress={() => shiftMonth(-1)}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel="Previous month"
          >
            <Ionicons name="chevron-back" size={20} color={colors.textMuted} />
          </Pressable>
          <Text
            style={{
              fontSize: 17,
              fontFamily: f.extrabold,
              color: colors.text,
            }}
          >
            {month.toLocaleDateString([], { month: 'long', year: 'numeric' })}
          </Text>
          <Pressable
            onPress={() => shiftMonth(1)}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel="Next month"
          >
            <Ionicons
              name="chevron-forward"
              size={20}
              color={colors.textMuted}
            />
          </Pressable>
          <View style={{ flex: 1 }} />
          <Pressable
            onPress={() => {
              haptic.tap();
              setMonth(monthStart(today));
              setSelected(today);
            }}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Jump to today"
            style={{ paddingVertical: 8, paddingHorizontal: 4 }}
          >
            <Text
              style={{
                fontSize: 13,
                fontFamily: f.bold,
                color: colors.primary,
              }}
            >
              Today
            </Text>
          </Pressable>
        </View>

        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <FilterChip
            label="All"
            active={!dealOnly}
            onPress={() => {
              haptic.tap();
              setDealOnly(false);
            }}
          />
          <FilterChip
            label="Deal dates"
            active={dealOnly}
            onPress={() => {
              haptic.tap();
              setDealOnly(true);
            }}
          />
          <View style={{ flex: 1 }} />
          {canSeeCallBacks ? (
            <Pressable
              testID="calendar-call-backs"
              onPress={() => {
                haptic.tap();
                router.push('/(app)/call-backs');
              }}
              accessibilityRole="button"
              accessibilityLabel={`Call backs, ${callBacks.length} open, ${callBacksDue} due`}
              style={[
                styles.callBacksButton,
                {
                  backgroundColor:
                    callBacksDue > 0 ? colors.primarySoft : colors.glass,
                  borderColor:
                    callBacksDue > 0 ? colors.primary : colors.glassBorder,
                },
              ]}
            >
              <Ionicons name="call" size={14} color={colors.primary} />
              <Text
                style={{
                  fontSize: 13,
                  fontFamily: f.bold,
                  color: colors.primary,
                }}
              >
                Call backs{callBacks.length ? ` (${callBacks.length})` : ''}
              </Text>
            </Pressable>
          ) : null}
        </View>

        {/* Grid */}
        <View
          style={[
            styles.grid,
            {
              backgroundColor: colors.glass,
              borderColor: colors.glassBorder,
            },
          ]}
        >
          <View style={styles.weekRow}>
            {WEEKDAYS.map((w, i) => (
              <Text
                key={i}
                style={[styles.weekday, { color: colors.textFaint }]}
              >
                {w}
              </Text>
            ))}
          </View>
          {Array.from({ length: cells.length / 7 }, (_, row) => (
            <View key={row} style={styles.weekRow}>
              {cells.slice(row * 7, row * 7 + 7).map((date, i) => {
                if (!date) return <View key={i} style={styles.dayCell} />;
                const appts = dealOnly ? [] : (byDay.get(dayKey(date)) ?? []);
                const dealDots = (dealDatesByDay.get(dayKey(date)) ?? []).slice(
                  0,
                  Math.max(0, 3 - Math.min(appts.length, 3))
                );
                const isSelected = sameDay(date, selected);
                const isToday = sameDay(date, today);
                return (
                  <Pressable
                    key={i}
                    style={styles.dayCell}
                    onPress={() => {
                      haptic.tap();
                      setSelected(date);
                    }}
                  >
                    <View
                      style={[
                        styles.dayInner,
                        !isSelected &&
                          isToday && {
                            borderWidth: 1.5,
                            borderColor: colors.primary,
                          },
                      ]}
                    >
                      {isSelected ? (
                        <PopIn
                          style={[
                            styles.daySelected,
                            { backgroundColor: colors.primary },
                          ]}
                        />
                      ) : null}
                      <Text
                        style={{
                          fontSize: 14,
                          fontFamily:
                            isSelected || isToday
                              ? fonts.extrabold
                              : fonts.medium,
                          color: isSelected ? colors.onPrimary : colors.text,
                        }}
                      >
                        {date.getDate()}
                      </Text>
                    </View>
                    <View style={styles.dots}>
                      {appts.slice(0, 3).map((a) => (
                        <View
                          key={a.id}
                          style={[
                            styles.dot,
                            {
                              backgroundColor:
                                a.status === 'cancelled' ||
                                isArchivedAppointment(a)
                                  ? colors.textFaint
                                  : a.event_type === 'site_visit'
                                    ? colors.success
                                    : colors.primary,
                            },
                          ]}
                        />
                      ))}
                      {dealDots.map((d) => (
                        <View
                          key={dealDateKey(d)}
                          style={[
                            styles.dot,
                            {
                              backgroundColor:
                                d.urgency === 'overdue'
                                  ? colors.danger
                                  : colors.warning,
                            },
                          ]}
                        />
                      ))}
                    </View>
                  </Pressable>
                );
              })}
            </View>
          ))}
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: spacing.sm }}
        >
          {TASK_SORT_MODES.map((mode) => (
            <FilterChip
              key={mode}
              label={TASK_SORT_LABELS[mode]}
              active={taskSort === mode}
              onPress={() => {
                haptic.tap();
                setTaskSort(mode);
              }}
            />
          ))}
          {canEditTasks &&
          !dealOnly &&
          monthArchive.archivableIds.length > 0 ? (
            <FilterChip
              label={
                archiving
                  ? 'Archiving…'
                  : `Archive done (${monthArchive.archivableIds.length})`
              }
              active={false}
              onPress={() => {
                if (!archiving) void archiveMonthDone();
              }}
            />
          ) : null}
          {!dealOnly && monthArchive.archivedCount > 0
            ? ARCHIVED_VIEWS.map((mode) => (
                <FilterChip
                  key={mode}
                  label={`${ARCHIVED_VIEW_LABELS[mode]} (${monthArchive.archivedCount})`}
                  active={archivedView === mode}
                  onPress={() => changeArchivedView(mode)}
                />
              ))
            : null}
        </ScrollView>

        {/* Selected-day agenda */}
        <Text style={[styles.dayLabel, { color: colors.textFaint }]}>
          {selected.toLocaleDateString([], {
            weekday: 'long',
            day: 'numeric',
            month: 'long',
          })}
        </Text>
        {isLoading ? (
          <ConvoRealLoader
            style={{ alignSelf: 'center', paddingVertical: 20 }}
          />
        ) : isError && !data ? (
          <LoadErrorState
            title="Couldn’t load this month"
            onRetry={() => void refetch()}
          />
        ) : dayAppointments.length === 0 && dayDealDates.length === 0 ? (
          dealOnly ? (
            <EmptyState
              icon="briefcase-outline"
              title="No deal dates on this day"
              subtitle="Milestone, payment and expected close dates from live deals are pinned here."
            />
          ) : (
            <EmptyState
              icon="calendar-outline"
              title="Nothing on this day"
              subtitle="Tap + to schedule a site visit, call or meeting. Attached contacts get automatic WhatsApp reminders."
            />
          )
        ) : (
          dayItems.map((item) =>
            item.kind === 'deal' ? (
              <DealDateCard
                key={dealDateKey(item.dealDate)}
                dealDate={item.dealDate}
              />
            ) : (
              <AppointmentCard
                key={item.appointment.id}
                appointment={item.appointment}
                onPress={() => setDetail(item.appointment)}
              />
            )
          )
        )}

        <Text style={[styles.dayLabel, { color: colors.textFaint }]}>
          Upcoming
        </Text>
        {upcomingAppointmentsQuery.isLoading || todosQuery.isLoading ? (
          <ConvoRealLoader
            style={{ alignSelf: 'center', paddingVertical: 20 }}
          />
        ) : (upcomingAppointmentsQuery.isError &&
            !upcomingAppointmentsQuery.data) ||
          (todosQuery.isError && !todosQuery.data) ? (
          <LoadErrorState
            title="Couldn’t load what’s coming up"
            onRetry={() =>
              Promise.all([
                upcomingAppointmentsQuery.refetch(),
                todosQuery.refetch(),
              ])
            }
          />
        ) : upcomingItems.length === 0 ? (
          <Text style={{ fontSize: 13, color: colors.textMuted }}>
            No upcoming appointments, deal dates or dated tasks.
          </Text>
        ) : (
          upcomingItems.map((item) =>
            item.kind === 'appointment' ? (
              <AppointmentCard
                key={`appointment-${item.appointment.id}`}
                appointment={item.appointment}
                showDate
                onPress={() => setDetail(item.appointment)}
              />
            ) : item.kind === 'deal' ? (
              <DealDateCard
                key={`deal-${dealDateKey(item.dealDate)}`}
                dealDate={item.dealDate}
                showDate
              />
            ) : (
              <TodoRow
                key={`todo-${item.todo.id}`}
                todo={item.todo}
                now={today}
              />
            )
          )
        )}

        {/* Future scheduled work is surfaced above with appointments.
            This section keeps overdue, undated and completed tasks without
            duplicating future dated tasks. */}
        <Text style={[styles.dayLabel, { color: colors.textFaint }]}>
          To-dos
        </Text>
        <TodoQuickAdd />
        {todosQuery.isLoading ? (
          <ConvoRealLoader
            style={{ alignSelf: 'center', paddingVertical: 20 }}
          />
        ) : todosQuery.isError && !todosQuery.data ? (
          <LoadErrorState
            title="Couldn’t load your tasks"
            onRetry={() => void todosQuery.refetch()}
          />
        ) : (
          <>
            {todoGroups.open.length === 0 ? (
              <Text style={{ fontSize: 13, color: colors.textMuted }}>
                No other tasks. Add one above — tasks sync with the web
                calendar.
              </Text>
            ) : (
              todoGroups.open.map((todo) => (
                <TodoRow key={todo.id} todo={todo} now={today} />
              ))
            )}
            {todoGroups.done.length > 0 ? (
              <DoneTodosGroup
                todos={todoGroups.done}
                now={today}
                canEdit={canEditTasks}
              />
            ) : null}
          </>
        )}
      </ScrollView>

      {/* Keyed so the notes draft belongs to one event: without it the
          sheet keeps its state when a different event is opened. */}
      <AppointmentDetail
        key={openedDetail?.id ?? 'none'}
        appointment={openedDetail}
        onClose={() => {
          setDetail(null);
          setDismissedEventId(eventId ?? null);
        }}
      />
      {undoBar}
      <AppDialog {...screenDialogProps} />
    </View>
  );
}

const PRIORITIES: TodoPriority[] = ['low', 'medium', 'high'];

function priorityColor(
  priority: TodoPriority,
  colors: ReturnType<typeof useTheme>['colors']
) {
  return priority === 'high'
    ? colors.danger
    : priority === 'medium'
      ? colors.warning
      : colors.textFaint;
}

function TodoQuickAdd() {
  const { colors, fonts: f } = useTheme();
  const accountId = useAuthStore((s) => s.profile?.account_id);
  const [title, setTitle] = useState('');
  const [priority, setPriority] = useState<TodoPriority>('medium');
  const [dueDate, setDueDate] = useState<Date | null>(null);
  const [picker, setPicker] = useState<'date' | 'time' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const saving = useRef(false);

  async function save() {
    const trimmed = title.trim();
    if (!trimmed || !accountId || saving.current) return;
    saving.current = true;
    haptic.tap();
    setBusy(true);
    setError(null);
    try {
      await addTodo({ accountId, title: trimmed, priority, dueDate });
      haptic.success();
      setTitle('');
      setPriority('medium');
      setDueDate(null);
      setPicker(null);
      queryClient.invalidateQueries({ queryKey: ['todos'] });
    } catch {
      haptic.warn();
      setError('Could not add this task. Check your connection and try again.');
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  return (
    <View style={{ gap: spacing.sm }}>
      <View style={styles.todoAddRow}>
        <ClearableTextInput
          value={title}
          onChangeText={setTitle}
          placeholder="Add a task…"
          placeholderTextColor={colors.textFaint}
          accessibilityLabel="New task title"
          returnKeyType="done"
          onSubmitEditing={save}
          style={[
            styles.todoInput,
            {
              backgroundColor: colors.surface,
              borderColor: colors.border,
              color: colors.text,
            },
          ]}
        />
        {busy ? (
          <ActivityIndicator color={colors.primary} />
        ) : (
          <Pressable
            onPress={save}
            hitSlop={8}
            disabled={!title.trim()}
            accessibilityRole="button"
            accessibilityLabel="Add task"
          >
            <Ionicons
              name="add-circle"
              size={30}
              color={title.trim() ? colors.primary : colors.textFaint}
            />
          </Pressable>
        )}
      </View>
      {title.trim() ? (
        <View style={{ gap: spacing.sm }}>
          <View
            style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}
          >
            {PRIORITIES.map((p) => (
              <ChoiceChip
                key={p}
                label={p === 'low' ? 'Low' : p === 'medium' ? 'Medium' : 'High'}
                selected={priority === p}
                onPress={() => {
                  haptic.tap();
                  setPriority(p);
                }}
              />
            ))}
            <Pressable
              onPress={() => {
                haptic.tap();
                setPicker(picker ? null : 'date');
                if (!dueDate) {
                  const tomorrow = new Date();
                  tomorrow.setDate(tomorrow.getDate() + 1);
                  tomorrow.setHours(9, 0, 0, 0);
                  setDueDate(tomorrow);
                }
              }}
              accessibilityRole="button"
              accessibilityLabel={dueDate ? 'Change due date' : 'Add due date'}
              style={[styles.todoDueChip, { borderColor: colors.border }]}
            >
              <Ionicons
                name="calendar-outline"
                size={14}
                color={colors.primary}
              />
              <Text
                style={{
                  fontSize: 13,
                  fontFamily: f.semibold,
                  color: colors.text,
                }}
              >
                {dueDate
                  ? `${dueDate.toLocaleDateString([], { day: 'numeric', month: 'short' })} · ${clockTime(dueDate.toISOString())}`
                  : 'Due date'}
              </Text>
              {dueDate ? (
                <Pressable
                  onPress={() => {
                    setDueDate(null);
                    setPicker(null);
                  }}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel="Clear due date"
                >
                  <Ionicons
                    name="close-circle"
                    size={15}
                    color={colors.textFaint}
                  />
                </Pressable>
              ) : null}
            </Pressable>
          </View>
          {picker && dueDate ? (
            <View style={{ gap: spacing.sm }}>
              <View style={{ flexDirection: 'row', gap: spacing.sm }}>
                <FilterChip
                  label="Day"
                  active={picker === 'date'}
                  onPress={() => setPicker('date')}
                />
                <FilterChip
                  label="Time"
                  active={picker === 'time'}
                  onPress={() => setPicker('time')}
                />
              </View>
              <InlineDateTimePicker
                value={dueDate}
                mode={picker}
                onChange={setDueDate}
                onClose={() => setPicker(null)}
              />
            </View>
          ) : null}
        </View>
      ) : null}
      {error ? (
        <Text style={{ fontSize: 12.5, color: colors.danger }}>{error}</Text>
      ) : null}
    </View>
  );
}

function DoneTodosGroup({
  todos,
  now,
  canEdit,
}: {
  todos: Todo[];
  now: Date;
  canEdit: boolean;
}) {
  const { colors, fonts: f } = useTheme();
  const [doneOpen, setDoneOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { show, close, dialogProps } = useAppDialog();

  async function clearCompleted() {
    setClearing(true);
    setError(null);
    try {
      const deleted = await deleteCompletedTodos(completedTodoIds(todos));
      if (deleted === 0) throw new Error('Nothing was deleted');
      haptic.success();
      queryClient.invalidateQueries({ queryKey: ['todos'] });
    } catch {
      haptic.warn();
      setError(
        'Could not clear done tasks. Check your connection and try again.'
      );
    } finally {
      setClearing(false);
    }
  }

  function confirmClear() {
    haptic.tap();
    show({
      title: 'Clear completed',
      message: clearCompletedPrompt(todos.length),
      actions: [
        { label: 'Keep', variant: 'muted', onPress: close },
        {
          label: 'Delete',
          variant: 'destructive',
          onPress: () => {
            close();
            void clearCompleted();
          },
        },
      ],
    });
  }

  return (
    <View style={{ gap: spacing.md }}>
      <View style={styles.doneHeader}>
        <Pressable
          onPress={() => {
            haptic.tap();
            setDoneOpen((open) => !open);
          }}
          accessibilityRole="button"
          accessibilityState={{ expanded: doneOpen }}
          style={styles.doneToggle}
        >
          <Ionicons
            name={doneOpen ? 'chevron-down' : 'chevron-forward'}
            size={15}
            color={colors.textFaint}
          />
          <Text
            style={[styles.dayLabel, { marginTop: 0, color: colors.textFaint }]}
          >
            {`${DONE_TODOS_LABEL} (${todos.length})`}
          </Text>
        </Pressable>
        {!canEdit ? null : clearing ? (
          <ActivityIndicator color={colors.primary} />
        ) : (
          <Pressable
            onPress={confirmClear}
            hitSlop={8}
            accessibilityRole="button"
          >
            <Text
              style={{
                fontSize: 13,
                fontFamily: f.semibold,
                color: colors.danger,
              }}
            >
              {CLEAR_COMPLETED_LABEL}
            </Text>
          </Pressable>
        )}
      </View>
      {error ? (
        <Text style={{ fontSize: 12.5, color: colors.danger }}>{error}</Text>
      ) : null}
      {doneOpen
        ? todos.map((todo) => <TodoRow key={todo.id} todo={todo} now={now} />)
        : null}
      <AppDialog {...dialogProps} />
    </View>
  );
}

function TodoRow({ todo, now }: { todo: Todo; now: Date }) {
  const { colors, fonts: f } = useTheme();
  const showUndo = useContext(UndoBarContext);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState(todo.title);
  const [editDescription, setEditDescription] = useState(
    todo.description ?? ''
  );
  const [editPriority, setEditPriority] = useState<TodoPriority>(todo.priority);
  const [editCompleted, setEditCompleted] = useState(todo.completed);
  const [editDue, setEditDue] = useState<Date | null>(
    todo.due_date ? new Date(todo.due_date) : null
  );
  const [editPicker, setEditPicker] = useState<'date' | 'time' | null>(null);
  const { show: showDialog, close: closeDialog, dialogProps } = useAppDialog();
  const due = todo.due_date ? new Date(todo.due_date) : null;
  const overdue = isTodoOverdue(todo, now);
  const editDraft: TodoEditDraft = {
    title: editTitle,
    description: editDescription,
    priority: editPriority,
    completed: editCompleted,
    due: editDue ? editDue.toISOString() : null,
  };

  async function toggle() {
    haptic.tap();
    setBusy(true);
    setError(null);
    try {
      await setTodoCompleted(todo.id, !todo.completed);
      if (!todo.completed) haptic.success();
      queryClient.invalidateQueries({ queryKey: ['todos'] });
    } catch {
      haptic.warn();
      setError(
        'Could not update this task. Check your connection and try again.'
      );
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    haptic.warn();
    setBusy(true);
    setError(null);
    try {
      const deleted = await deleteTodo(todo.id);
      queryClient.invalidateQueries({ queryKey: ['todos'] });
      showUndo(`Deleted "${todo.title}"`, async () => {
        await restoreTodo(deleted);
        queryClient.invalidateQueries({ queryKey: ['todos'] });
      });
    } catch {
      haptic.warn();
      setError(
        'Could not delete this task. Check your connection and try again.'
      );
      setBusy(false);
    }
  }

  async function saveEdit() {
    const title = editTitle.trim();
    if (!title) return;
    setBusy(true);
    setError(null);
    try {
      await updateTodo(todo.id, {
        title,
        description: editDescription.trim() || null,
        dueDate: editDue,
        priority: editPriority,
        completed: editCompleted,
      });
      haptic.success();
      queryClient.invalidateQueries({ queryKey: ['todos'] });
      setEditing(false);
    } catch {
      haptic.warn();
      setError(
        'Could not update this task. Check your connection and try again.'
      );
    } finally {
      setBusy(false);
    }
  }

  function loadEdit() {
    setEditTitle(todo.title);
    setEditDescription(todo.description ?? '');
    setEditPriority(todo.priority);
    setEditCompleted(todo.completed);
    setEditDue(todo.due_date ? new Date(todo.due_date) : null);
    setEditPicker(null);
    setError(null);
  }

  function openEdit() {
    haptic.tap();
    loadEdit();
    setEditing(true);
  }

  function cancelEdit() {
    loadEdit();
    setEditing(false);
  }

  function requestCloseEdit() {
    if (busy || !hasUnsavedChanges(todoEditDraft(todo), editDraft)) {
      cancelEdit();
      return;
    }
    showDialog({
      title: 'Discard changes?',
      message: 'Your edits to this task have not been saved.',
      actions: [
        { label: 'Keep editing', variant: 'muted', onPress: closeDialog },
        {
          label: 'Discard',
          variant: 'destructive',
          onPress: () => {
            closeDialog();
            cancelEdit();
          },
        },
      ],
    });
  }

  const contact = todo.contact;
  const property = todo.property;
  const meta = [
    due
      ? `${due.toLocaleDateString([], { day: 'numeric', month: 'short' })} · ${clockTime(due.toISOString())}`
      : null,
    todo.deal_id ? DEAL_TASK_LABEL : null,
  ].filter(Boolean);
  const recordLinks = [
    contact
      ? {
          key: 'contact',
          icon: 'person-outline' as const,
          label: contact.name || contact.phone,
          a11y: `Open contact ${contact.name || contact.phone}`,
          href: `/(app)/contact/${contact.id}` as const,
        }
      : null,
    property?.title
      ? {
          key: 'property',
          icon: 'home-outline' as const,
          label: property.title,
          a11y: `Open property ${property.title}`,
          href: `/(app)/property/${property.id}` as const,
        }
      : null,
  ].filter((link) => link !== null);

  return (
    <>
      <View
        style={[
          styles.card,
          { backgroundColor: colors.glass, borderColor: colors.glassBorder },
          todo.completed && { opacity: 0.55 },
        ]}
      >
        <Pressable
          onPress={toggle}
          disabled={busy}
          hitSlop={8}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: todo.completed }}
          accessibilityLabel={todo.title}
        >
          {busy ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : (
            <Ionicons
              name={todo.completed ? 'checkmark-circle' : 'ellipse-outline'}
              size={24}
              color={
                todo.completed
                  ? colors.success
                  : priorityColor(todo.priority, colors)
              }
            />
          )}
        </Pressable>
        <View style={{ flex: 1, gap: 2 }}>
          <Text
            style={[
              { fontSize: 14.5, fontFamily: f.semibold, color: colors.text },
              todo.completed && { textDecorationLine: 'line-through' },
            ]}
            numberOfLines={2}
          >
            {todo.title}
          </Text>
          {meta.length > 0 ? (
            <Text
              style={{
                fontSize: 12,
                color: overdue ? colors.danger : colors.textMuted,
              }}
              numberOfLines={1}
            >
              {overdue ? `${OVERDUE_TODO_LABEL} · ` : ''}
              {meta.join(' · ')}
            </Text>
          ) : null}
          {recordLinks.length > 0 ? (
            <View style={styles.todoRecordLinks}>
              {recordLinks.map((link) => (
                <Pressable
                  key={link.key}
                  onPress={() => router.push(link.href)}
                  hitSlop={6}
                  accessibilityRole="link"
                  accessibilityLabel={link.a11y}
                  style={({ pressed }) => [
                    styles.todoRecordLink,
                    { backgroundColor: colors.primarySoft },
                    pressed && { opacity: 0.6 },
                  ]}
                >
                  <Ionicons name={link.icon} size={13} color={colors.primary} />
                  <Text
                    style={{
                      flexShrink: 1,
                      fontSize: 12,
                      fontFamily: f.semibold,
                      color: colors.primary,
                    }}
                    numberOfLines={link.key === 'contact' ? undefined : 1}
                  >
                    {link.label}
                  </Text>
                  <Ionicons
                    name="chevron-forward"
                    size={12}
                    color={colors.primary}
                  />
                </Pressable>
              ))}
            </View>
          ) : null}
          {!todo.completed ? (
            <View style={{ flexDirection: 'row', gap: 4 }}>
              <Tag
                label={TODO_PRIORITY_LABELS[todo.priority]}
                color={priorityColor(todo.priority, colors)}
              />
            </View>
          ) : null}
          {error ? (
            <Text style={{ fontSize: 11.5, color: colors.danger }}>
              {error}
            </Text>
          ) : null}
        </View>
        <Pressable
          onPress={openEdit}
          disabled={busy}
          style={styles.todoIconButton}
          accessibilityRole="button"
          accessibilityLabel={`Edit ${todo.title}`}
        >
          <Ionicons name="create-outline" size={17} color={colors.primary} />
        </Pressable>
        <Pressable
          onPress={remove}
          disabled={busy}
          style={styles.todoIconButton}
          accessibilityRole="button"
          accessibilityLabel="Delete task"
        >
          <Ionicons name="trash-outline" size={17} color={colors.textFaint} />
        </Pressable>
      </View>
      <BottomSheet
        visible={editing}
        onClose={requestCloseEdit}
        contentStyle={styles.sheet}
      >
        <ScrollView
          style={sheetScrollArea}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ gap: spacing.md }}
        >
          <Text
            style={{
              fontSize: 18,
              fontFamily: f.extrabold,
              color: colors.text,
            }}
          >
            Edit task
          </Text>
          <ClearableTextInput
            value={editTitle}
            onChangeText={setEditTitle}
            placeholder="Task title"
            placeholderTextColor={colors.textFaint}
            accessibilityLabel="Task title"
            style={[
              styles.editInput,
              {
                backgroundColor: colors.surface,
                borderColor: colors.border,
                color: colors.text,
              },
            ]}
          />
          <ClearableTextInput
            multiline
            value={editDescription}
            onChangeText={setEditDescription}
            placeholder="Description (optional)"
            placeholderTextColor={colors.textFaint}
            accessibilityLabel="Task description"
            style={[
              styles.notesInput,
              {
                backgroundColor: colors.surface,
                borderColor: colors.border,
                color: colors.text,
              },
            ]}
          />
          <View
            style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}
          >
            {PRIORITIES.map((priority) => (
              <ChoiceChip
                key={priority}
                label={
                  priority === 'low'
                    ? 'Low'
                    : priority === 'medium'
                      ? 'Medium'
                      : 'High'
                }
                selected={editPriority === priority}
                onPress={() => setEditPriority(priority)}
              />
            ))}
          </View>
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <ChoiceChip
              label="Open"
              selected={!editCompleted}
              onPress={() => setEditCompleted(false)}
            />
            <ChoiceChip
              label="Completed"
              selected={editCompleted}
              onPress={() => setEditCompleted(true)}
            />
          </View>
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Pressable
              onPress={() => {
                if (!editDue) {
                  const next = new Date();
                  next.setDate(next.getDate() + 1);
                  next.setHours(9, 0, 0, 0);
                  setEditDue(next);
                }
                setEditPicker('date');
              }}
              accessibilityRole="button"
              accessibilityLabel="Change task due date"
              style={[
                styles.pickerButton,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
            >
              <Ionicons
                name="calendar-outline"
                size={15}
                color={colors.primary}
              />
              <Text
                style={{
                  fontSize: 13.5,
                  fontFamily: f.semibold,
                  color: colors.text,
                }}
              >
                {editDue
                  ? editDue.toLocaleDateString([], {
                      day: 'numeric',
                      month: 'short',
                    })
                  : 'Add due date'}
              </Text>
            </Pressable>
            {editDue ? (
              <Pressable
                onPress={() => setEditPicker('time')}
                accessibilityRole="button"
                accessibilityLabel="Change task due time"
                style={[
                  styles.pickerButton,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Ionicons
                  name="time-outline"
                  size={15}
                  color={colors.primary}
                />
                <Text
                  style={{
                    fontSize: 13.5,
                    fontFamily: f.semibold,
                    color: colors.text,
                  }}
                >
                  {clockTime(editDue.toISOString())}
                </Text>
              </Pressable>
            ) : null}
          </View>
          {editPicker && editDue ? (
            <InlineDateTimePicker
              value={editDue}
              mode={editPicker}
              onChange={setEditDue}
              onClose={() => setEditPicker(null)}
            />
          ) : null}
          {editDue ? (
            <Pressable
              onPress={() => {
                setEditDue(null);
                setEditPicker(null);
              }}
              accessibilityRole="button"
              accessibilityLabel="Clear task due date"
            >
              <Text
                style={{
                  fontSize: 13,
                  fontFamily: f.semibold,
                  color: colors.danger,
                }}
              >
                Clear due date
              </Text>
            </Pressable>
          ) : null}
          {todo.contact ? (
            <Link href={`/(app)/contact/${todo.contact.id}`} asChild>
              <Pressable
                onPress={cancelEdit}
                accessibilityRole="link"
                accessibilityLabel="Open contact"
              >
                <DetailRow
                  icon="person-outline"
                  text={
                    todo.contact.name || todo.contact.phone || 'Linked contact'
                  }
                  accent
                />
              </Pressable>
            </Link>
          ) : null}
          {!todo.completed && todo.contact ? (
            <Pressable
              onPress={async () => {
                haptic.tap();
                const draft = buildTodoParticipantCheckIn({
                  title: editTitle.trim() || todo.title,
                  description: editDescription.trim() || null,
                  contactName: todo.contact?.name,
                  propertyTitle: todo.property?.title,
                });
                await openContactChat(todo.contact!, {
                  draftText: draft.message,
                });
              }}
              accessibilityRole="button"
              accessibilityLabel={`Check with ${todo.contact?.name?.split(' ')[0] || 'contact'}`}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: spacing.md,
              }}
            >
              <Ionicons
                name="chatbubble-outline"
                size={16}
                color={colors.primary}
              />
              <Text
                style={{
                  fontSize: 14,
                  fontFamily: f.semibold,
                  color: colors.primary,
                }}
              >
                Check with{' '}
                {todo.contact?.name?.trim().split(/\s+/)[0] || 'contact'}
              </Text>
            </Pressable>
          ) : null}
          {todo.property ? (
            <Link href={`/(app)/property/${todo.property.id}`} asChild>
              <Pressable
                onPress={cancelEdit}
                accessibilityRole="link"
                accessibilityLabel="Open property"
              >
                <DetailRow
                  icon="home-outline"
                  text={todo.property.title}
                  accent
                />
              </Pressable>
            </Link>
          ) : null}
          {todo.deal_id ? (
            <Link href={dealDateHref(todo.deal_id)} asChild>
              <Pressable
                onPress={cancelEdit}
                accessibilityRole="link"
                accessibilityLabel="Open the deal this task belongs to"
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: spacing.md,
                }}
              >
                <Ionicons
                  name="briefcase-outline"
                  size={16}
                  color={colors.primary}
                />
                <Text
                  style={{
                    fontSize: 14,
                    fontFamily: f.semibold,
                    color: colors.primary,
                  }}
                >
                  Open deal
                </Text>
              </Pressable>
            </Link>
          ) : null}
          {error ? (
            <Text style={{ fontSize: 12.5, color: colors.danger }}>
              {error}
            </Text>
          ) : null}
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <SheetButton
              label="Save changes"
              color={colors.primary}
              textColor={colors.onPrimary}
              disabled={busy || !editTitle.trim()}
              busy={busy}
              onPress={saveEdit}
            />
            <SheetButton
              label="Cancel"
              color={colors.surface}
              textColor={colors.textMuted}
              onPress={cancelEdit}
            />
          </View>
        </ScrollView>
        <AppDialog {...dialogProps} />
      </BottomSheet>
    </>
  );
}

function AppointmentCard({
  appointment,
  onPress,
  showDate = false,
}: {
  appointment: Appointment;
  onPress: () => void;
  showDate?: boolean;
}) {
  const { colors, fonts: f } = useTheme();
  const meta = TYPE_META[appointment.event_type] ?? TYPE_META.other;
  const time = clockTime(appointment.start_time);
  const date = new Date(appointment.start_time).toLocaleDateString([], {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
  const done = appointment.status !== 'scheduled';
  const response = clientResponse(appointment);

  return (
    <Pressable
      onPress={onPress}
      style={[
        styles.card,
        { backgroundColor: colors.glass, borderColor: colors.glassBorder },
        done && { opacity: 0.55 },
      ]}
    >
      <View style={[styles.typeBadge, { backgroundColor: colors.primarySoft }]}>
        <Ionicons name={meta.icon} size={17} color={colors.primary} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text
          style={[
            styles.cardTitle,
            { color: colors.text },
            appointment.status === 'cancelled' && {
              textDecorationLine: 'line-through',
            },
          ]}
          numberOfLines={1}
        >
          {appointment.title}
        </Text>
        <Text
          style={{ fontSize: 12.5, color: colors.textMuted }}
          numberOfLines={1}
        >
          {showDate ? `${date} · ` : ''}
          {time} · {meta.label}
          {appointment.location ? ` · ${appointment.location}` : ''}
        </Text>
        {appointment.contact ? (
          <Text
            style={{
              fontSize: 12.5,
              color: colors.primary,
              fontFamily: f.semibold,
            }}
          >
            {appointment.contact.name || appointment.contact.phone}
          </Text>
        ) : null}
        {response ? <ClientResponseTag response={response} /> : null}
      </View>
      {done ? (
        <Text
          style={{
            fontSize: 11,
            fontFamily: f.bold,
            textTransform: 'uppercase',
            color:
              appointment.status === 'completed'
                ? colors.success
                : colors.danger,
          }}
        >
          {isArchivedAppointment(appointment)
            ? `${appointment.status} · archived`
            : appointment.status}
        </Text>
      ) : (
        <Ionicons name="chevron-forward" size={16} color={colors.textFaint} />
      )}
    </Pressable>
  );
}

function ClientResponseTag({ response }: { response: ClientResponse }) {
  const { colors, fonts: f } = useTheme();
  const reschedule = response.kind === 'reschedule_requested';
  const tint = reschedule ? colors.warning : colors.success;
  return (
    <View
      style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}
      accessibilityLabel={CLIENT_RESPONSE_LABELS[response.kind]}
    >
      <Ionicons
        name={reschedule ? 'refresh-circle' : 'checkmark-circle'}
        size={13}
        color={tint}
      />
      <Text style={{ fontSize: 12, fontFamily: f.semibold, color: tint }}>
        {CLIENT_RESPONSE_LABELS[response.kind]}
      </Text>
    </View>
  );
}

function ClientResponseBanner({ response }: { response: ClientResponse }) {
  const { colors } = useTheme();
  const reschedule = response.kind === 'reschedule_requested';
  const tint = reschedule ? colors.warning : colors.success;
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing.sm,
        padding: spacing.sm,
        borderRadius: 10,
        backgroundColor: reschedule ? colors.warningSoft : colors.successSoft,
      }}
    >
      <Ionicons
        name={reschedule ? 'refresh-circle' : 'checkmark-circle'}
        size={16}
        color={tint}
      />
      <Text style={{ flex: 1, fontSize: 12.5, color: tint }}>
        {clientResponseNotice(response)}
      </Text>
    </View>
  );
}

/** A deal's dated commitment on its day. Opens the deal record, where
 *  the date is changed (TXW-020); a milestone can also be ticked done
 *  here through the deal's milestone route (CAL-010). */
function DealDateCard({
  dealDate,
  showDate = false,
}: {
  dealDate: DealDate;
  showDate?: boolean;
}) {
  const { colors, fonts: f } = useTheme();
  const profile = useAuthStore((s) => s.profile);
  const canEdit = Boolean(
    profile && profile.account_role !== 'viewer' && !profile.is_read_only
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function markDone() {
    if (!dealDate.milestoneId) return;
    haptic.tap();
    setBusy(true);
    setError(null);
    try {
      await updateDealMilestone(dealDate.dealId, dealDate.milestoneId, {
        status: 'completed',
      });
      haptic.success();
      queryClient.invalidateQueries({ queryKey: ['deal-dates'] });
    } catch {
      haptic.warn();
      setError(
        'Could not update this milestone. Check your connection and try again.'
      );
    } finally {
      setBusy(false);
    }
  }

  const date = dealDateLocalDay(dealDate.dueDate).toLocaleDateString([], {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
  const urgencyColor =
    dealDate.urgency === 'overdue'
      ? colors.danger
      : dealDate.urgency === 'today'
        ? colors.warning
        : colors.textMuted;

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.glass, borderColor: colors.glassBorder },
      ]}
    >
      <Link href={dealDateHref(dealDate.dealId)} asChild>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={`${DEAL_DATE_KIND_LABELS[dealDate.kind]}: ${dealDate.title}, ${dealDate.subject}, ${deadlineLabel(dealDate.daysLeft)}`}
          style={{
            flex: 1,
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.md,
          }}
        >
          <View
            style={[styles.typeBadge, { backgroundColor: colors.warningSoft }]}
          >
            <Ionicons
              name="briefcase-outline"
              size={17}
              color={colors.warning}
            />
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text
              style={[styles.cardTitle, { color: colors.text }]}
              numberOfLines={1}
            >
              {dealDate.title}
            </Text>
            <Text
              style={{ fontSize: 12.5, color: colors.textMuted }}
              numberOfLines={1}
            >
              {showDate ? `${date} · ` : ''}
              {DEAL_DATE_KIND_LABELS[dealDate.kind]} · {dealDate.subject}
            </Text>
            <Text
              style={{
                fontSize: 12.5,
                color: urgencyColor,
                fontFamily: f.semibold,
              }}
            >
              {deadlineLabel(dealDate.daysLeft)}
            </Text>
            {error ? (
              <Text style={{ fontSize: 11.5, color: colors.danger }}>
                {error}
              </Text>
            ) : null}
          </View>
        </Pressable>
      </Link>
      {canEdit && dealDate.kind === 'milestone' && dealDate.milestoneId ? (
        busy ? (
          <ActivityIndicator size="small" color={colors.primary} />
        ) : (
          <Pressable
            onPress={markDone}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={`Done: ${dealDate.title}`}
          >
            <Ionicons
              name="checkmark-circle-outline"
              size={24}
              color={colors.success}
            />
          </Pressable>
        )
      ) : (
        <Ionicons name="chevron-forward" size={16} color={colors.textFaint} />
      )}
    </View>
  );
}

/**
 * Call-to-action for an event with nothing logged yet. Names the
 * post-event field this type actually has — "Add minutes of the
 * meeting" on a meeting, "Add visit feedback" on a site visit — rather
 * than a generic "Add notes" that hides which of the three applies.
 */
function postFieldLabel(eventType: Appointment['event_type']): string {
  const post = eventTypeFields(eventType).find(
    (field) => field.phase === 'post'
  );
  return post ? `Add ${post.label.toLowerCase()}` : 'Add notes';
}

function ParticipantMeta({
  contact,
  tags,
}: {
  contact: Contact;
  tags: string[];
}) {
  const { colors, dark } = useTheme();
  const clsColor = contact.classification
    ? classificationColors[contact.classification]?.[dark ? 'dark' : 'light']
    : undefined;
  if (!contact.classification && !contact.name && tags.length === 0)
    return null;
  return (
    <View style={styles.participantMeta}>
      {contact.classification ? (
        <Tag label={contact.classification} color={clsColor} />
      ) : null}
      {tags.slice(0, 2).map((tag) => (
        <Tag key={tag} label={tag} />
      ))}
      {contact.name && contact.phone ? (
        <Text
          style={{ fontSize: 12, color: colors.textMuted }}
          numberOfLines={1}
        >
          {contact.phone}
        </Text>
      ) : null}
    </View>
  );
}

/** Bottom sheet: full info + complete / cancel / reschedule. */
function AppointmentDetail({
  appointment,
  onClose,
}: {
  appointment: Appointment | null;
  onClose: () => void;
}) {
  const { colors, fonts: f } = useTheme();
  const showUndo = useContext(UndoBarContext);
  const userId = useAuthStore((s) => s.session?.user.id);
  const profile = useAuthStore((s) => s.profile);
  const canEdit = Boolean(
    profile && profile.account_role !== 'viewer' && !profile.is_read_only
  );
  const [rescheduling, setRescheduling] = useState(false);
  const [newStart, setNewStart] = useState<Date | null>(null);
  const [picker, setPicker] = useState<'date' | 'time' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editingNotes, setEditingNotes] = useState(false);
  const [editingDetails, setEditingDetails] = useState(false);
  const [editTitle, setEditTitle] = useState(appointment?.title ?? '');
  const [editDescription, setEditDescription] = useState(
    appointment?.description ?? ''
  );
  const [editLocation, setEditLocation] = useState(appointment?.location ?? '');
  const [editType, setEditType] = useState<AppointmentType>(
    appointment?.event_type ?? 'meeting'
  );
  const [editStart, setEditStart] = useState(
    () => new Date(appointment?.start_time ?? Date.now())
  );
  const [detailsPicker, setDetailsPicker] = useState<'date' | 'time' | null>(
    null
  );
  const [editContactIds, setEditContactIds] = useState<string[]>(() =>
    appointment?.contact_ids?.length
      ? appointment.contact_ids
      : appointment?.contact_id
        ? [appointment.contact_id]
        : []
  );
  const [editRemindCreator, setEditRemindCreator] = useState(
    appointment?.remind_creator !== false
  );
  const [contactSearch, setContactSearch] = useState('');
  const debouncedContactSearch = useDebounced(contactSearch);
  const [notificationScope, setNotificationScope] = useState<
    'none' | 'new' | 'all'
  >('new');
  const [notes, setNotes] = useState<Record<EventFieldKey, string>>({
    agenda: appointment?.agenda ?? '',
    minutes: appointment?.minutes ?? '',
    outcome: appointment?.outcome ?? '',
  });

  const selectedContactsQuery = useQuery({
    queryKey: ['appointment-participants', appointment?.id, editContactIds],
    enabled: !!appointment && editContactIds.length > 0,
    queryFn: async () => {
      const { data, error: queryError } = await supabase
        .from('contacts')
        .select('id, name, phone, name_tag, classification')
        .in('id', editContactIds);
      if (queryError) throw queryError;
      return (data ?? []) as Contact[];
    },
  });
  const contactOptionsQuery = useQuery({
    queryKey: ['appointment-contact-picker', debouncedContactSearch],
    enabled:
      !!appointment &&
      editingDetails &&
      debouncedContactSearch.trim().length >= 2,
    queryFn: async () => {
      const term = `%${debouncedContactSearch.trim()}%`;
      const { data, error: queryError } = await supabase
        .from('contacts')
        .select(CONTACT_LIST_COLUMNS)
        .eq('is_merged', false)
        .or(`name.ilike.${term},name_tag.ilike.${term},phone.ilike.${term}`)
        .limit(8);
      if (queryError) throw queryError;
      const contacts = (data ?? []) as unknown as Contact[];
      const tags: Record<string, string[]> = {};
      if (contacts.length) {
        const { data: tagRows } = await supabase
          .from('contact_tags')
          .select('contact_id, tag:tags(name)')
          .in(
            'contact_id',
            contacts.map((contact) => contact.id)
          );
        for (const row of (tagRows ?? []) as {
          contact_id: string;
          tag: { name: string } | { name: string }[] | null;
        }[]) {
          const tag = Array.isArray(row.tag) ? row.tag[0] : row.tag;
          if (tag?.name) (tags[row.contact_id] ??= []).push(tag.name);
        }
      }
      return { contacts, tags };
    },
  });
  const [peekContactId, setPeekContactId] = useState<string | null>(null);
  const { show: showDialog, close: closeDialog, dialogProps } = useAppDialog();

  if (!appointment) return null;
  const meta = TYPE_META[appointment.event_type] ?? TYPE_META.other;
  const sheetResponse = clientResponse(appointment);
  const start = new Date(appointment.start_time);
  const effectiveStart = newStart ?? start;
  const participantContacts = editContactIds
    .map((id) =>
      selectedContactsQuery.data?.find((contact) => contact.id === id)
    )
    .filter((contact): contact is Contact => !!contact);
  if (participantContacts.length === 0 && appointment.contact) {
    participantContacts.push(appointment.contact);
  }

  function reset() {
    setRescheduling(false);
    setNewStart(null);
    setPicker(null);
    setError(null);
  }

  const savedContactIds = appointment.contact_ids?.length
    ? appointment.contact_ids
    : appointment.contact_id
      ? [appointment.contact_id]
      : [];
  const detailsDirty =
    editingDetails &&
    hasUnsavedChanges(
      {
        title: appointment.title,
        description: appointment.description ?? '',
        location: appointment.location ?? '',
        type: appointment.event_type,
        start: start.toISOString(),
        contacts: savedContactIds,
        remind: appointment.remind_creator !== false,
      },
      {
        title: editTitle,
        description: editDescription,
        location: editLocation,
        type: editType,
        start: editStart.toISOString(),
        contacts: editContactIds,
        remind: editRemindCreator,
      }
    );
  const notesDirty =
    editingNotes &&
    hasUnsavedChanges(
      {
        agenda: appointment.agenda ?? '',
        minutes: appointment.minutes ?? '',
        outcome: appointment.outcome ?? '',
      },
      notes
    );
  const rescheduleDirty =
    rescheduling && newStart !== null && newStart.getTime() !== start.getTime();

  function close() {
    reset();
    onClose();
  }

  function requestClose() {
    if (busy || !(detailsDirty || notesDirty || rescheduleDirty)) {
      close();
      return;
    }
    showDialog({
      title: 'Discard changes?',
      message: 'Your edits to this event have not been saved.',
      actions: [
        { label: 'Keep editing', variant: 'muted', onPress: closeDialog },
        {
          label: 'Discard',
          variant: 'destructive',
          onPress: () => {
            closeDialog();
            close();
          },
        },
      ],
    });
  }

  function confirmPastStart(next: Date, run: () => void) {
    if (!startsInPast(next)) {
      run();
      return;
    }
    showDialog({
      title: PAST_START_CONFIRM.title,
      message: PAST_START_CONFIRM.message,
      actions: [
        { label: 'Change time', variant: 'muted', onPress: closeDialog },
        {
          label: PAST_START_CONFIRM.confirmLabel,
          variant: 'primary',
          onPress: () => {
            closeDialog();
            run();
          },
        },
      ],
    });
  }

  function requestSaveDetails() {
    if (editStart.getTime() === start.getTime()) {
      void saveDetails();
      return;
    }
    confirmPastStart(editStart, () => void saveDetails());
  }

  function requestSaveReschedule() {
    if (!newStart) return;
    confirmPastStart(newStart, () => void saveReschedule());
  }

  async function saveDetails() {
    if (!appointment || !editTitle.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const result = await apiFetch<{
        notifications: {
          sent: number;
          failed: number;
          recipients: number;
        } | null;
      }>(`/api/appointments/${appointment.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          title: editTitle.trim(),
          description: editDescription.trim() || null,
          location: editLocation.trim() || null,
          event_type: editType,
          start_time: editStart.toISOString(),
          end_time: movedEventEnd(
            appointment.start_time,
            appointment.end_time,
            editStart
          ).toISOString(),
          contact_id: editContactIds[0] ?? null,
          contact_ids: editContactIds,
          remind_creator: editRemindCreator,
          notify_participants: notificationScope !== 'none',
          notification_scope: notificationScope === 'all' ? 'all' : 'new',
        }),
      });
      haptic.success();
      queryClient.invalidateQueries({ queryKey: ['appointments'] });
      const delivery = result.notifications;
      // The sheet closes on the next line, so this cannot live in it.
      showAppDialog({
        title: 'Event updated',
        message: delivery?.failed
          ? `${delivery.sent} message${delivery.sent === 1 ? '' : 's'} sent. ${delivery.failed} could not be delivered.`
          : delivery?.sent
            ? `${delivery.sent} participant${delivery.sent === 1 ? '' : 's'} notified on WhatsApp.`
            : 'Your changes have been saved.',
      });
      onClose();
    } catch (err) {
      haptic.warn();
      setError(
        err instanceof ApiError ? err.message : 'Could not update this event.'
      );
    } finally {
      setBusy(false);
    }
  }

  async function setStatus(status: Appointment['status']): Promise<boolean> {
    if (!appointment) return false;
    haptic.tap();
    setBusy(true);
    setError(null);
    // The status changes through the same route as the web Tasks list,
    // so reopening re-arms the reminders in one place; and the route
    // answers with the row, so an update that failed or matched nothing
    // keeps this sheet open instead of closing as if it had worked.
    try {
      await apiFetch<{ appointment: { id: string } }>(
        `/api/appointments/${appointment.id}`,
        { method: 'PUT', body: JSON.stringify({ status }) }
      );
    } catch {
      setBusy(false);
      haptic.warn();
      setError(
        'Could not update this event. Check your connection and try again.'
      );
      return false;
    }
    setBusy(false);

    haptic.success();
    queryClient.invalidateQueries({ queryKey: ['appointments'] });
    reset();
    onClose();
    if (status === 'cancelled') {
      showUndo('Cancelled — it stays on its day', async () => {
        if (!(await setStatus('scheduled'))) {
          throw new Error('Could not reopen this event');
        }
      });
    }
    return true;
  }

  async function setArchived(archived: boolean) {
    if (!appointment) return;
    haptic.tap();
    setBusy(true);
    setError(null);
    try {
      await apiFetch<{ data: { ids: string[] } }>('/api/appointments/archive', {
        method: 'POST',
        body: JSON.stringify({ ids: [appointment.id], archived }),
      });
    } catch {
      setBusy(false);
      haptic.warn();
      setError(
        'Could not update this event. Check your connection and try again.'
      );
      return;
    }
    setBusy(false);
    haptic.success();
    queryClient.invalidateQueries({ queryKey: ['appointments'] });
    reset();
    onClose();
  }

  // Only the fields that belong to this event type are written, so
  // switching type later cannot leave a stale note behind — same rule
  // the web calendar applies on save.
  async function saveNotes() {
    if (!appointment) return;
    setBusy(true);
    setError(null);
    const payload: Partial<Record<EventFieldKey, string | null>> = {};
    for (const field of eventTypeFields(appointment.event_type)) {
      payload[field.key] = notes[field.key].trim() || null;
    }
    const { data, error: updateError } = await supabase
      .from('appointments')
      .update(payload)
      .eq('id', appointment.id)
      .select('id');
    setBusy(false);

    if (updateError || !data?.length) {
      haptic.warn();
      setError(
        'Could not save these notes. Check your connection and try again.'
      );
      return;
    }

    haptic.success();
    queryClient.invalidateQueries({ queryKey: ['appointments'] });
    setEditingNotes(false);
  }

  async function saveReschedule() {
    if (!appointment || !newStart) return;
    setBusy(true);
    setError(null);
    try {
      const end = movedEventEnd(
        appointment.start_time,
        appointment.end_time,
        newStart
      );
      // The PUT route re-arms WhatsApp reminders when the time moves —
      // that's why this is not a direct table update.
      await apiFetch(`/api/appointments/${appointment.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          start_time: newStart.toISOString(),
          end_time: end.toISOString(),
        }),
      });
      haptic.success();
      queryClient.invalidateQueries({ queryKey: ['appointments'] });
      reset();
      onClose();
    } catch (err) {
      haptic.warn();
      setError(err instanceof ApiError ? err.message : 'Could not reschedule.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <BottomSheet visible onClose={requestClose} contentStyle={styles.sheet}>
      <ScrollView
        style={sheetScrollArea}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ gap: spacing.md }}
      >
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.md,
          }}
        >
          <View
            style={[styles.typeBadge, { backgroundColor: colors.primarySoft }]}
          >
            <Ionicons name={meta.icon} size={17} color={colors.primary} />
          </View>
          <View style={{ flex: 1 }}>
            <Text
              style={{
                fontSize: 17,
                fontFamily: f.extrabold,
                color: colors.text,
              }}
            >
              {appointment.title}
            </Text>
            <Text style={{ fontSize: 12.5, color: colors.textMuted }}>
              {meta.label} ·{' '}
              {effectiveStart.toLocaleDateString([], {
                weekday: 'short',
                day: 'numeric',
                month: 'short',
              })}{' '}
              · {clockTime(effectiveStart.toISOString())}
            </Text>
          </View>
        </View>

        {sheetResponse ? (
          <ClientResponseBanner response={sheetResponse} />
        ) : null}

        {editingDetails ? (
          <View style={{ gap: spacing.md }}>
            <ClearableTextInput
              value={editTitle}
              onChangeText={setEditTitle}
              placeholder="Event title"
              placeholderTextColor={colors.textFaint}
              accessibilityLabel="Event title"
              style={[
                styles.editInput,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                  color: colors.text,
                },
              ]}
            />
            <View
              style={{
                flexDirection: 'row',
                flexWrap: 'wrap',
                gap: spacing.sm,
              }}
            >
              {(Object.keys(TYPE_META) as AppointmentType[]).map((type) => (
                <ChoiceChip
                  key={type}
                  label={TYPE_META[type].label}
                  selected={editType === type}
                  onPress={() => setEditType(type)}
                />
              ))}
            </View>
            <View style={{ flexDirection: 'row', gap: spacing.sm }}>
              <Pressable
                style={[
                  styles.pickerButton,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                  },
                ]}
                onPress={() => setDetailsPicker('date')}
                accessibilityRole="button"
                accessibilityLabel="Change event date"
              >
                <Ionicons
                  name="calendar-outline"
                  size={15}
                  color={colors.primary}
                />
                <Text
                  style={{
                    fontSize: 13.5,
                    fontFamily: f.semibold,
                    color: colors.text,
                  }}
                >
                  {editStart.toLocaleDateString([], {
                    day: 'numeric',
                    month: 'short',
                  })}
                </Text>
              </Pressable>
              <Pressable
                style={[
                  styles.pickerButton,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                  },
                ]}
                onPress={() => setDetailsPicker('time')}
                accessibilityRole="button"
                accessibilityLabel="Change event time"
              >
                <Ionicons
                  name="time-outline"
                  size={15}
                  color={colors.primary}
                />
                <Text
                  style={{
                    fontSize: 13.5,
                    fontFamily: f.semibold,
                    color: colors.text,
                  }}
                >
                  {clockTime(editStart.toISOString())}
                </Text>
              </Pressable>
            </View>
            {detailsPicker ? (
              <InlineDateTimePicker
                value={editStart}
                mode={detailsPicker}
                onChange={setEditStart}
                onClose={() => setDetailsPicker(null)}
              />
            ) : null}
            <ClearableTextInput
              value={editLocation}
              onChangeText={setEditLocation}
              placeholder="Location or meeting link"
              placeholderTextColor={colors.textFaint}
              accessibilityLabel="Event location"
              style={[
                styles.editInput,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                  color: colors.text,
                },
              ]}
            />
            <ClearableTextInput
              multiline
              value={editDescription}
              onChangeText={setEditDescription}
              placeholder="Description (optional)"
              placeholderTextColor={colors.textFaint}
              accessibilityLabel="Event description"
              style={[
                styles.notesInput,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                  color: colors.text,
                },
              ]}
            />
            <Text
              style={{
                fontSize: 11.5,
                fontFamily: f.bold,
                color: colors.textMuted,
              }}
            >
              PARTICIPANTS
            </Text>
            {(selectedContactsQuery.data ?? []).map((contact) => (
              <View
                key={contact.id}
                style={[
                  styles.participantRow,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Ionicons
                  name="person-outline"
                  size={16}
                  color={colors.primary}
                />
                <View style={{ flex: 1, gap: 3 }}>
                  <View style={nameRow}>
                    <Text
                      style={{
                        ...fullName,
                        fontSize: 14,
                        color: colors.text,
                      }}
                    >
                      {contact.name || contact.phone}
                    </Text>
                    {contact.name_tag ? (
                      <View style={nameTagCap}>
                        <Tag label={contact.name_tag} />
                      </View>
                    ) : null}
                  </View>
                  <ParticipantMeta contact={contact} tags={[]} />
                </View>
                <Pressable
                  onPress={() =>
                    setEditContactIds((ids) =>
                      ids.filter((id) => id !== contact.id)
                    )
                  }
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${contact.name || contact.phone}`}
                >
                  <Ionicons
                    name="close-circle"
                    size={18}
                    color={colors.textFaint}
                  />
                </Pressable>
              </View>
            ))}
            <ClearableTextInput
              value={contactSearch}
              onChangeText={setContactSearch}
              placeholder="Add participant — search name or phone"
              placeholderTextColor={colors.textFaint}
              accessibilityLabel="Search participants"
              style={[
                styles.editInput,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                  color: colors.text,
                },
              ]}
            />
            {(contactOptionsQuery.data?.contacts ?? [])
              .filter((contact) => !editContactIds.includes(contact.id))
              .map((contact) => {
                const label = contact.name || contact.phone;
                const contactTags =
                  contactOptionsQuery.data?.tags[contact.id] ?? [];
                const peeking = peekContactId === contact.id;
                return (
                  <View key={contact.id} style={{ gap: spacing.sm }}>
                    <Pressable
                      onPress={() => {
                        setEditContactIds((ids) => [...ids, contact.id]);
                        setContactSearch('');
                        setPeekContactId(null);
                      }}
                      onLongPress={() => {
                        haptic.tap();
                        setPeekContactId(contact.id);
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={`Add ${label}. Long press for a quick preview.`}
                      style={[
                        styles.participantRow,
                        {
                          backgroundColor: colors.surface,
                          borderColor: peeking ? colors.primary : colors.border,
                        },
                      ]}
                    >
                      <Ionicons
                        name="person-add-outline"
                        size={16}
                        color={colors.primary}
                      />
                      <View style={{ flex: 1, gap: 3 }}>
                        <View style={nameRow}>
                          <Text
                            style={{
                              ...fullName,
                              fontSize: 14,
                              color: colors.text,
                            }}
                          >
                            {label}
                          </Text>
                          {contact.name_tag ? (
                            <View style={nameTagCap}>
                              <Tag label={contact.name_tag} />
                            </View>
                          ) : null}
                        </View>
                        <ParticipantMeta contact={contact} tags={contactTags} />
                      </View>
                      <Pressable
                        onPress={() =>
                          setPeekContactId(peeking ? null : contact.id)
                        }
                        hitSlop={8}
                        accessibilityRole="button"
                        accessibilityLabel={
                          peeking
                            ? `Hide preview of ${label}`
                            : `Preview ${label}`
                        }
                      >
                        <Ionicons
                          name={peeking ? 'eye-off-outline' : 'eye-outline'}
                          size={18}
                          color={colors.textMuted}
                        />
                      </Pressable>
                    </Pressable>
                    {peeking ? (
                      <ContactPeekCard
                        contact={contact}
                        tags={contactTags}
                        inset={0}
                      />
                    ) : null}
                  </View>
                );
              })}
            {contactOptionsQuery.data?.contacts.length === 0 ? (
              <Text style={{ fontSize: 13, color: colors.textMuted }}>
                No saved contact matches.
              </Text>
            ) : null}
            <QuickAddContact
              key={editContactIds.join()}
              query={contactSearch}
              onCreated={(contact) => {
                setEditContactIds((ids) =>
                  ids.includes(contact.id) ? ids : [...ids, contact.id]
                );
                setContactSearch('');
              }}
            />
            {editContactIds.length > 0 ? (
              <>
                <Text
                  style={{
                    fontSize: 11.5,
                    fontFamily: f.bold,
                    color: colors.textMuted,
                  }}
                >
                  WHATSAPP AFTER SAVING
                </Text>
                <View
                  style={{
                    flexDirection: 'row',
                    flexWrap: 'wrap',
                    gap: spacing.sm,
                  }}
                >
                  <ChoiceChip
                    label="Inform new participants"
                    selected={notificationScope === 'new'}
                    onPress={() => setNotificationScope('new')}
                  />
                  <ChoiceChip
                    label="Notify everyone"
                    selected={notificationScope === 'all'}
                    onPress={() => setNotificationScope('all')}
                  />
                  <ChoiceChip
                    label="No message"
                    selected={notificationScope === 'none'}
                    onPress={() => setNotificationScope('none')}
                  />
                </View>
              </>
            ) : null}
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: spacing.md,
              }}
            >
              <View style={{ flex: 1, gap: 2 }}>
                <Text
                  style={{
                    fontSize: 13.5,
                    fontFamily: f.semibold,
                    color: colors.text,
                  }}
                >
                  {appointment.user_id && appointment.user_id !== userId
                    ? 'Remind the creator'
                    : 'Remind me'}
                </Text>
                <Text style={{ fontSize: 12, color: colors.textMuted }}>
                  WhatsApp brief before the event and a line in the morning
                  digest, as well as the person it is assigned to.
                </Text>
              </View>
              <Switch
                value={editRemindCreator}
                onValueChange={setEditRemindCreator}
                trackColor={{ true: colors.primary }}
                accessibilityLabel="Send the creator reminders for this event"
              />
            </View>
            <View style={{ flexDirection: 'row', gap: spacing.sm }}>
              <SheetButton
                label="Save event"
                color={colors.primary}
                textColor={colors.onPrimary}
                disabled={busy || !editTitle.trim()}
                busy={busy}
                onPress={requestSaveDetails}
              />
              <SheetButton
                label="Back"
                color={colors.surface}
                textColor={colors.textMuted}
                onPress={() => setEditingDetails(false)}
              />
            </View>
          </View>
        ) : (
          <Pressable
            onPress={() => {
              haptic.tap();
              setEditingDetails(true);
            }}
            accessibilityRole="button"
            accessibilityLabel="Edit this event"
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: spacing.md,
            }}
          >
            <Ionicons name="create-outline" size={16} color={colors.primary} />
            <Text
              style={{
                fontSize: 14,
                fontFamily: f.semibold,
                color: colors.primary,
              }}
            >
              Edit event and participants
            </Text>
          </Pressable>
        )}

        {!editingDetails && appointment.location ? (
          <DetailRow icon="location-outline" text={appointment.location} />
        ) : null}
        {!editingDetails && appointment.description ? (
          <DetailRow icon="text-outline" text={appointment.description} />
        ) : null}
        {/* Type-specific notes (migration 128): agenda before the
              event, minutes / outcome after it. Editable here because
              the post-event ones exist to be filled in once the event
              is done, which is when this sheet is open. */}
        {!editingDetails &&
          (editingNotes ? (
            <View style={{ gap: spacing.md }}>
              {eventTypeFields(appointment.event_type).map((field) => (
                <View key={field.key} style={{ gap: 6 }}>
                  <Text
                    style={{
                      fontSize: 11.5,
                      fontFamily: f.bold,
                      color: colors.textMuted,
                    }}
                  >
                    {field.label.toUpperCase()}
                    <Text
                      style={{
                        fontFamily: fonts.regular,
                        color: colors.textFaint,
                      }}
                    >
                      {field.phase === 'pre'
                        ? '  — sent in the pre-event reminder'
                        : '  — fill in after the event'}
                    </Text>
                  </Text>
                  <ClearableTextInput
                    multiline
                    value={notes[field.key]}
                    onChangeText={(next) =>
                      setNotes((prev) => ({ ...prev, [field.key]: next }))
                    }
                    placeholder={field.placeholder}
                    placeholderTextColor={colors.textFaint}
                    accessibilityLabel={field.label}
                    style={[
                      styles.notesInput,
                      {
                        backgroundColor: colors.surface,
                        borderColor: colors.border,
                        color: colors.text,
                      },
                    ]}
                  />
                </View>
              ))}
              <View style={{ flexDirection: 'row', gap: spacing.sm }}>
                <SheetButton
                  label="Save notes"
                  color={colors.primary}
                  textColor={colors.onPrimary}
                  disabled={busy}
                  busy={busy}
                  onPress={saveNotes}
                />
                <SheetButton
                  label="Cancel"
                  color={colors.surface}
                  textColor={colors.textMuted}
                  onPress={() => {
                    setNotes({
                      agenda: appointment.agenda ?? '',
                      minutes: appointment.minutes ?? '',
                      outcome: appointment.outcome ?? '',
                    });
                    setEditingNotes(false);
                  }}
                />
              </View>
            </View>
          ) : (
            <>
              {eventTypeFields(appointment.event_type)
                .filter(
                  (field) => (appointment[field.key] ?? '').trim().length > 0
                )
                .map((field) => (
                  <DetailRow
                    key={field.key}
                    icon={
                      field.phase === 'pre' ? 'list-outline' : 'create-outline'
                    }
                    text={`${field.label}: ${appointment[field.key]}`}
                  />
                ))}
              <Pressable
                onPress={() => {
                  haptic.tap();
                  setEditingNotes(true);
                }}
                accessibilityRole="button"
                accessibilityLabel="Add or edit notes for this event"
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: spacing.md,
                }}
              >
                <Ionicons
                  name="create-outline"
                  size={16}
                  color={colors.primary}
                />
                <Text
                  style={{
                    fontSize: 14,
                    fontFamily: f.semibold,
                    color: colors.primary,
                  }}
                >
                  {eventTypeFields(appointment.event_type).some(
                    (field) => (appointment[field.key] ?? '').trim().length > 0
                  )
                    ? 'Edit notes'
                    : postFieldLabel(appointment.event_type)}
                </Text>
              </Pressable>
            </>
          ))}
        {!editingDetails
          ? participantContacts.map((contact, index) => (
              <Link
                key={contact.id}
                href={`/(app)/contact/${contact.id}`}
                asChild
              >
                <Pressable onPress={onClose}>
                  <DetailRow
                    icon={index === 0 ? 'people-outline' : 'person-outline'}
                    text={`${index === 0 ? 'Reminder audience: ' : ''}${contact.name || contact.phone || ''}`}
                    accent
                  />
                </Pressable>
              </Link>
            ))
          : null}
        {!editingDetails && appointment.property ? (
          <Link href={`/(app)/property/${appointment.property.id}`} asChild>
            <Pressable onPress={onClose}>
              <DetailRow
                icon="home-outline"
                text={appointment.property.title}
                accent
              />
            </Pressable>
          </Link>
        ) : null}
        {!editingDetails ? (
          <EventDealLink
            key={appointment.id}
            appointment={appointment}
            canEdit={canEdit}
            onNavigate={onClose}
          />
        ) : null}

        {error ? (
          <Text style={{ fontSize: 12.5, color: colors.danger }}>{error}</Text>
        ) : null}

        {canEdit && !editingDetails && appointment.status === 'scheduled' ? (
          rescheduling ? (
            <View style={{ gap: spacing.sm }}>
              <View style={{ flexDirection: 'row', gap: spacing.sm }}>
                <Pressable
                  style={[
                    styles.pickerButton,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.border,
                    },
                  ]}
                  onPress={() => setPicker('date')}
                >
                  <Ionicons
                    name="calendar-outline"
                    size={15}
                    color={colors.primary}
                  />
                  <Text
                    style={{
                      fontSize: 13.5,
                      fontFamily: f.semibold,
                      color: colors.text,
                    }}
                  >
                    {effectiveStart.toLocaleDateString([], {
                      day: 'numeric',
                      month: 'short',
                    })}
                  </Text>
                </Pressable>
                <Pressable
                  style={[
                    styles.pickerButton,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.border,
                    },
                  ]}
                  onPress={() => setPicker('time')}
                >
                  <Ionicons
                    name="time-outline"
                    size={15}
                    color={colors.primary}
                  />
                  <Text
                    style={{
                      fontSize: 13.5,
                      fontFamily: f.semibold,
                      color: colors.text,
                    }}
                  >
                    {clockTime(effectiveStart.toISOString())}
                  </Text>
                </Pressable>
              </View>
              {picker ? (
                <InlineDateTimePicker
                  value={effectiveStart}
                  mode={picker}
                  onChange={setNewStart}
                  onClose={() => setPicker(null)}
                />
              ) : null}
              <View style={{ flexDirection: 'row', gap: spacing.sm }}>
                <SheetButton
                  label="Save new time"
                  color={colors.primary}
                  textColor={colors.onPrimary}
                  disabled={!newStart || busy}
                  busy={busy}
                  onPress={requestSaveReschedule}
                />
                <SheetButton
                  label="Back"
                  color={colors.surface}
                  textColor={colors.textMuted}
                  onPress={() => setRescheduling(false)}
                />
              </View>
              <Text
                style={{
                  fontSize: 11.5,
                  color: colors.textFaint,
                  textAlign: 'center',
                }}
              >
                Rescheduling re-arms the WhatsApp reminders for the new time.
              </Text>
            </View>
          ) : (
            <View style={{ flexDirection: 'row', gap: spacing.sm }}>
              <SheetButton
                label="Reschedule"
                color={colors.primarySoft}
                textColor={colors.primary}
                onPress={() => setRescheduling(true)}
              />
              {appointmentStatusActions(appointment.status).map((action) => (
                <SheetButton
                  key={action.status}
                  label={action.label}
                  color={
                    action.status === 'completed'
                      ? colors.successSoft
                      : colors.dangerSoft
                  }
                  textColor={
                    action.status === 'completed'
                      ? colors.success
                      : colors.danger
                  }
                  disabled={busy}
                  onPress={() => setStatus(action.status)}
                />
              ))}
            </View>
          )
        ) : null}
        {canEdit && !editingDetails && appointment.status !== 'scheduled' ? (
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            {appointmentStatusActions(appointment.status).map((action) => (
              <SheetButton
                key={action.status}
                label={action.label}
                color={colors.surface}
                textColor={colors.textMuted}
                disabled={busy}
                onPress={() => setStatus(action.status)}
              />
            ))}
            {canArchiveAppointment(appointment.status) ? (
              <SheetButton
                label={
                  isArchivedAppointment(appointment) ? 'Unarchive' : 'Archive'
                }
                color={colors.surface}
                textColor={colors.textMuted}
                disabled={busy}
                onPress={() => setArchived(!isArchivedAppointment(appointment))}
              />
            ) : null}
          </View>
        ) : null}
      </ScrollView>
      <AppDialog {...dialogProps} />
    </BottomSheet>
  );
}

function DetailRow({
  icon,
  text,
  accent,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  text: string;
  accent?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: spacing.md,
      }}
    >
      <Ionicons
        name={icon}
        size={16}
        color={accent ? colors.primary : colors.textMuted}
      />
      <Text
        style={{
          flex: 1,
          fontSize: 14,
          lineHeight: 20,
          color: accent ? colors.primary : colors.text,
          fontFamily: accent ? fonts.semibold : fonts.regular,
        }}
      >
        {text}
      </Text>
    </View>
  );
}

function SheetButton({
  label,
  color,
  textColor,
  onPress,
  disabled,
  busy,
}: {
  label: string;
  color: string;
  textColor: string;
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
}) {
  const { fonts: f } = useTheme();
  return (
    <Pressable
      style={{
        flex: 1,
        borderRadius: radius.md,
        paddingVertical: 12,
        alignItems: 'center',
        backgroundColor: color,
        opacity: disabled ? 0.55 : 1,
      }}
      disabled={disabled}
      onPress={onPress}
    >
      {busy ? (
        <ActivityIndicator size="small" color={textColor} />
      ) : (
        <Text style={{ fontSize: 13.5, fontFamily: f.bold, color: textColor }}>
          {label}
        </Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  callBacksButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: radius.full,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  screenHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
  },
  screenTitle: {
    fontSize: 30,
    fontFamily: fonts.extrabold,
    letterSpacing: -0.5,
  },
  monthHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  grid: {
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: spacing.sm,
    paddingHorizontal: 4,
  },
  weekRow: { flexDirection: 'row' },
  weekday: {
    flex: 1,
    textAlign: 'center',
    fontSize: 11,
    fontFamily: fonts.bold,
    paddingVertical: 4,
  },
  dayCell: { flex: 1, alignItems: 'center', paddingVertical: 3 },
  dayInner: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  daySelected: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: 16,
  },
  dots: { flexDirection: 'row', gap: 2, height: 5, marginTop: 1 },
  dot: { width: 4, height: 4, borderRadius: 2 },
  dayLabel: {
    fontSize: 12.5,
    fontFamily: fonts.bold,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    marginTop: spacing.sm,
  },
  doneHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    marginTop: spacing.sm,
  },
  doneToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  card: {
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    borderRadius: radius.lg,
    padding: spacing.md,
  },
  typeBadge: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardTitle: { fontSize: 15, fontFamily: fonts.bold },
  sheet: {
    paddingHorizontal: spacing.lg,
    gap: spacing.md,
  },
  notesInput: {
    minHeight: 76,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    fontSize: 14,
    lineHeight: 20,
    fontFamily: fonts.regular,
    textAlignVertical: 'top',
  },
  editInput: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 11,
    fontSize: 14,
    fontFamily: fonts.regular,
  },
  participantMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    flexWrap: 'wrap',
  },
  participantRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
  },
  pickerButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.md,
    paddingVertical: 10,
  },
  todoAddRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  todoRecordLinks: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 2,
  },
  todoRecordLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    maxWidth: '100%',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
  },
  todoIconButton: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  todoInput: {
    flex: 1,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    fontSize: 14,
    fontFamily: fonts.regular,
  },
  todoDueChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: radius.full,
    paddingHorizontal: 13,
    paddingVertical: 8,
  },
});
