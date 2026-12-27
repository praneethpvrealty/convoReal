'use client';

import { useEffect, useState, useMemo, useCallback, useRef } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  ClearableInput,
  ClearableTextarea,
} from '@/components/ui/clearable-field';
import { DEFAULT_EVENT_TYPE } from '@/lib/calendar/event-type-defaults';
import {
  clientResponse,
  clientResponseNotice,
} from '@/lib/calendar/client-response';
import { createClient } from '@/lib/supabase/client';
import type { Database } from '@/types/database.types';
import { useAuth } from '@/hooks/useAuth';
import { cn } from '@/lib/utils';
import {
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Plus,
  Trash2,
  CheckCircle,
  Circle,
  X,
  CalendarDays,
  ListTodo,
  MessageSquare,
  Pencil,
  Briefcase,
  User,
  Home,
  ChevronDown,
  Users,
  LayoutGrid,
  Columns3,
  List,
  AudioLines,
  RefreshCcw,
  Archive,
  Loader2,
} from 'lucide-react';
import { toast } from 'sonner';
import { CalendarGridSkeleton } from '@/components/calendar/calendar-skeleton';
import { MonthCell } from '@/components/calendar/month-cell';
import { DateTimePicker } from '@/components/ui/date-time-picker';
import {
  linkPropertyParticipants,
  linkedPropertyForContacts,
} from '@/lib/calendar/auto-link';
import { Switch } from '@/components/ui/switch';
import { InfoHint } from '@/components/ui/info-hint';
import { FavoriteButton } from '@/components/layout/favorite-button';
import {
  SmartAddBar,
  ConfirmedEventDraft,
} from '@/components/calendar/smart-add-bar';
import { AgendaView } from '@/components/calendar/agenda-view';
import { TasksList } from '@/components/calendar/tasks-list';
import { AgendaPdfButton } from '@/components/calendar/agenda-pdf-button';
import { SubscribeFeedDialog } from '@/components/calendar/subscribe-feed-dialog';
import { CallBacksPanel } from '@/components/calendar/call-backs-panel';
import { CALL_BACKS_QUERY_KEY } from '@/lib/calendar/call-backs';
import {
  CalendarEvent,
  TeamMember,
  DEAL_DATE_META,
  EVENT_TYPES,
  EVENT_TYPE_KEYS,
  EventTypeKey,
  EventFieldKey,
  eventTypeFields,
} from '@/components/calendar/event-types';
import {
  COPILOT_APPOINTMENT_COMPLETED_EVENT,
  COPILOT_COMMAND_SAVED_EVENT,
} from '@/lib/copilot/actions';
import {
  loadDealDeadlines,
  todayDateKey,
  type DealDeadline,
} from '@/lib/deals/deadlines';
import {
  DEAL_DATE_HORIZON_DAYS,
  dealDateHref,
  dealDatesForMember,
  dealDateKey,
  dealDateLocalDay,
  dealDatesInRange,
  localDateKey,
} from '@/lib/calendar/deal-dates';
import {
  ARCHIVED_VIEW_LABELS,
  ARCHIVED_VIEWS,
  archivableAppointmentIds,
  archivedInLists,
  archivedOnCalendar,
  buildCalendarTaskRows,
  chunkIds,
  isArchivedAppointment,
  sortTasksByTime,
  TASK_SORT_LABELS,
  TASK_SORT_MODES,
  withoutArchivedAppointments,
  type AppointmentStatus,
  toArchivedView,
  type ArchivedView,
  type TaskSortMode,
} from '@/lib/calendar/tasks-view';
import {
  CLEAR_COMPLETED_LABEL,
  DEAL_TASK_LABEL,
  DONE_TODOS_LABEL,
  OVERDUE_TODO_LABEL,
  TODO_PRIORITY_LABELS,
  clearCompletedPrompt,
  completedTodoIds,
  isTodoOverdue,
  splitTodosByCompletion,
} from '@/lib/calendar/todo-groups';
import {
  CALENDAR_VIEW_STORAGE_KEY,
  resolveInitialView,
  toCalendarView,
  type CalendarViewMode,
} from '@/lib/calendar/default-view';
import {
  DONE_TODOS_PAGE_SIZE,
  PAST_APPOINTMENTS_PAGE_SIZE,
  appointmentWindow,
  calendarWindowKey,
  inCalendarWindow,
  mergeById,
  nextPageOffset,
  patchCachedRows,
  startOfLocalDay,
} from '@/lib/calendar/calendar-data';
import {
  appointmentsKey,
  calendarKey,
  loadAppointmentById,
  loadDoneTodoIds,
  loadDoneTodosPage,
  loadOpenTodos,
  loadPastAppointmentsPage,
  loadUpcomingAppointments,
  loadWindowAppointments,
  todosKey,
  type CalendarTodo,
} from '@/lib/calendar/calendar-fetch';
import {
  PAST_START_CONFIRM,
  eventTimesError,
  movedEventEnd,
  startsInPast,
} from '@/lib/calendar/event-timing';

const SearchableContactMultiSelect = dynamic(() =>
  import('@/components/ui/searchable-contact-multi-select').then(
    (m) => m.SearchableContactMultiSelect
  )
);
const SearchablePropertySelect = dynamic(() =>
  import('@/components/ui/searchable-property-select').then(
    (m) => m.SearchablePropertySelect
  )
);
const TeamView = dynamic(
  () => import('@/components/calendar/team-view').then((m) => m.TeamView),
  { loading: () => <CalendarGridSkeleton /> }
);
const WeekView = dynamic(
  () => import('@/components/calendar/week-view').then((m) => m.WeekView),
  { loading: () => <CalendarGridSkeleton /> }
);
const EventDealLink = dynamic(() =>
  import('@/components/calendar/event-deal-link').then((m) => m.EventDealLink)
);

const EMPTY_EXTRAS: Record<EventFieldKey, string> = {
  agenda: '',
  minutes: '',
  outcome: '',
};

function formatDateTimeLocal(d: Date) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

type Todo = CalendarTodo;
type TodoRow = Database['public']['Tables']['todos']['Row'];

interface SimpleContact {
  id: string;
  name: string;
  phone: string;
  last_inquired_property_id?: string | null;
  name_tag?: string | null;
  classification?: string | null;
}

interface SimpleProperty {
  id: string;
  title: string;
  property_code?: string | null;
  location: string | null;
  sublocality: string | null;
  owner_contact_id?: string | null;
  tags?: string[] | null;
  price?: number | null;
  type?: string | null;
  bedrooms?: number | null;
  area_sqft?: number | null;
  area_unit?: string | null;
  images?: string[] | null;
}

type ViewMode = CalendarViewMode;

/** The event types plus the deal dates pinned alongside them (CAL-008). */
type CalendarTypeFilter = EventTypeKey | 'all' | 'deal';

export default function CalendarPage() {
  const router = useRouter();
  const supabase = createClient();
  const queryClient = useQueryClient();
  const { accountId, user, isViewer, isReadOnly } = useAuth();
  const canEdit = !isViewer && !isReadOnly;

  const [currentDate, setCurrentDate] = useState(new Date());
  const [view, setView] = useState<ViewMode>('month');
  const viewResolvedRef = useRef(false);
  const [todayKey, setTodayKey] = useState(() => todayDateKey());
  const [storedView, setStoredView] = useState<string | null | undefined>(
    undefined
  );
  const chooseView = (next: ViewMode) => {
    setView(next);
    try {
      window.localStorage.setItem(CALENDAR_VIEW_STORAGE_KEY, next);
    } catch {}
  };
  const [members, setMembers] = useState<TeamMember[]>([]);

  // Filters
  const [typeFilter, setTypeFilter] = useState<CalendarTypeFilter>('all');
  const [memberFilter, setMemberFilter] = useState<string>('all');

  const searchParams = useSearchParams();
  const requestedEventId = searchParams.get('eventId');
  const openedEventIdRef = useRef<string | null>(null);
  const [todoFilter, setTodoFilter] = useState<'all' | 'priority'>('all');

  useEffect(() => {
    if (searchParams.get('filter') === 'priority') {
      setTodoFilter('priority');
    } else {
      setTodoFilter('all');
    }
  }, [searchParams]);

  // Modals state
  const [isApptModalOpen, setIsApptModalOpen] = useState(false);
  const [selectedAppt, setSelectedAppt] = useState<CalendarEvent | null>(null);
  const selectedResponse = selectedAppt ? clientResponse(selectedAppt) : null;

  // Appointment Form state
  const [apptTitle, setApptTitle] = useState('');
  const [apptDesc, setApptDesc] = useState('');
  const [apptContactIds, setApptContactIds] = useState<string[]>([]);
  const [apptPropertyId, setApptPropertyId] = useState('');
  const [apptStartTime, setApptStartTime] = useState('');
  const [apptEndTime, setApptEndTime] = useState('');
  const [apptSaving, setApptSaving] = useState(false);
  const [apptLocation, setApptLocation] = useState('');
  const [apptStatus, setApptStatus] = useState<
    'scheduled' | 'completed' | 'cancelled'
  >('scheduled');
  const [apptEventType, setApptEventType] =
    useState<EventTypeKey>(DEFAULT_EVENT_TYPE);
  const [apptAssignedTo, setApptAssignedTo] = useState('');
  const [apptRemindCreator, setApptRemindCreator] = useState(true);
  const [apptNotificationScope, setApptNotificationScope] = useState<
    'none' | 'new' | 'all'
  >('new');
  // Type-specific structured notes (agenda / minutes / outcome).
  const [apptExtras, setApptExtras] = useState<Record<EventFieldKey, string>>({
    ...EMPTY_EXTRAS,
  });

  // Todo Form state
  const [todoTitle, setTodoTitle] = useState('');
  const [todoDesc, setTodoDesc] = useState('');
  const [todoDueDate, setTodoDueDate] = useState('');
  const [todoPriority, setTodoPriority] = useState<'low' | 'medium' | 'high'>(
    'medium'
  );

  const [doneTodosOpen, setDoneTodosOpen] = useState(false);
  const [clearingTodos, setClearingTodos] = useState(false);

  // Schedule list under the calendar (CAL-010)
  const [tasksOpen, setTasksOpen] = useState(true);
  const archivedViewWrites = useRef<Promise<void>>(Promise.resolve());
  const archivedViewLatest = useRef(0);
  const archivedViewQuery = useQuery({
    queryKey: ['calendar-archived-view', user?.id],
    enabled: !!user?.id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('profiles')
        .select('calendar_archived_view')
        .eq('user_id', user!.id)
        .maybeSingle();
      if (error) throw error;
      return toArchivedView(data?.calendar_archived_view);
    },
  });
  const archivedView = archivedViewQuery.data ?? 'greyed';
  const [taskSort, setTaskSort] = useState<TaskSortMode>('upcoming');
  const [taskBusyKey, setTaskBusyKey] = useState<string | null>(null);

  // Todo Modal/Edit state
  const [isTodoModalOpen, setIsTodoModalOpen] = useState(false);
  const [selectedTodo, setSelectedTodo] = useState<Todo | null>(null);
  const [editTodoTitle, setEditTodoTitle] = useState('');
  const [editTodoDesc, setEditTodoDesc] = useState('');
  const [editTodoDueDate, setEditTodoDueDate] = useState('');
  const [editTodoPriority, setEditTodoPriority] = useState<
    'low' | 'medium' | 'high'
  >('medium');
  const [editTodoCompleted, setEditTodoCompleted] = useState(false);

  const reloadCalendar = useCallback(
    () => queryClient.invalidateQueries({ queryKey: calendarKey(accountId) }),
    [queryClient, accountId]
  );
  useEffect(() => {
    const reload = () => void reloadCalendar();
    window.addEventListener(COPILOT_COMMAND_SAVED_EVENT, reload);
    return () =>
      window.removeEventListener(COPILOT_COMMAND_SAVED_EVENT, reload);
  }, [reloadCalendar]);

  const patchAppointments = useCallback(
    (patch: (appointment: CalendarEvent) => CalendarEvent) => {
      queryClient.setQueriesData(
        { queryKey: appointmentsKey(accountId) },
        (data: unknown) => patchCachedRows(data, patch)
      );
    },
    [queryClient, accountId]
  );

  // What the calendar reads (CAL-025): the grid views read the months
  // around the one shown, the Agenda every event from today on plus past
  // events a page at a time, and the to-do list every open to-do plus
  // done ones a page at a time. Nothing waits on the stored view.
  useEffect(() => {
    let stored: string | null = null;
    try {
      stored = window.localStorage.getItem(CALENDAR_VIEW_STORAGE_KEY);
    } catch {}
    setStoredView(stored);
    if (toCalendarView(stored)) {
      viewResolvedRef.current = true;
      setView(resolveInitialView(stored, 0));
    }
  }, []);
  const calendarWindow = useMemo(
    () => appointmentWindow(currentDate),
    [currentDate]
  );
  const windowKey = calendarWindowKey(calendarWindow);
  const dayStart = useMemo(
    () => startOfLocalDay(dealDateLocalDay(todayKey)),
    [todayKey]
  );
  const readsReady = !!accountId && storedView !== undefined;
  const windowQuery = useQuery({
    queryKey: [...appointmentsKey(accountId), 'window', windowKey],
    queryFn: () => loadWindowAppointments(supabase, accountId!, calendarWindow),
    enabled: readsReady && view !== 'agenda',
    placeholderData: keepPreviousData,
  });
  const upcomingQuery = useQuery({
    queryKey: [...appointmentsKey(accountId), 'upcoming', todayKey],
    queryFn: () => loadUpcomingAppointments(supabase, accountId!, dayStart),
    enabled: readsReady && view === 'agenda',
  });
  const pastQuery = useInfiniteQuery({
    queryKey: [...appointmentsKey(accountId), 'past', todayKey],
    queryFn: ({ pageParam }) =>
      loadPastAppointmentsPage(supabase, accountId!, dayStart, pageParam),
    initialPageParam: 0,
    getNextPageParam: (_last, pages) =>
      nextPageOffset(pages, PAST_APPOINTMENTS_PAGE_SIZE),
    enabled: readsReady && view === 'agenda',
  });
  const requestedEventQuery = useQuery({
    queryKey: [...appointmentsKey(accountId), 'event', requestedEventId],
    queryFn: () => loadAppointmentById(supabase, accountId!, requestedEventId!),
    enabled: !!accountId && !!requestedEventId,
  });
  const openTodosQuery = useQuery({
    queryKey: [...todosKey(accountId), 'open'],
    queryFn: () => loadOpenTodos(supabase, accountId!),
    enabled: !!accountId,
  });
  const doneTodosQuery = useInfiniteQuery({
    queryKey: [...todosKey(accountId), 'done', todoFilter],
    queryFn: ({ pageParam }) =>
      loadDoneTodosPage(supabase, accountId!, todoFilter, pageParam),
    initialPageParam: 0,
    getNextPageParam: (_last, pages) =>
      nextPageOffset(
        pages.map((page) => page.rows),
        DONE_TODOS_PAGE_SIZE
      ),
    enabled: !!accountId,
    placeholderData: keepPreviousData,
  });

  const windowAppointments = windowQuery.data;
  const appointments = useMemo<CalendarEvent[]>(
    () =>
      view === 'agenda'
        ? mergeById(upcomingQuery.data, pastQuery.data?.pages.flat())
        : (windowAppointments ?? []).filter((appointment) =>
            inCalendarWindow(appointment.start_time, calendarWindow)
          ),
    [
      view,
      upcomingQuery.data,
      pastQuery.data,
      windowAppointments,
      calendarWindow,
    ]
  );
  const todos = useMemo<Todo[]>(
    () => openTodosQuery.data ?? [],
    [openTodosQuery.data]
  );
  const loadedDoneTodos = useMemo<Todo[]>(
    () => doneTodosQuery.data?.pages.flatMap((page) => page.rows) ?? [],
    [doneTodosQuery.data]
  );
  const doneTodosTotal =
    doneTodosQuery.data?.pages[0]?.total ?? loadedDoneTodos.length;
  const loading =
    view === 'agenda'
      ? upcomingQuery.isPending || pastQuery.isPending
      : windowQuery.isPending;
  const calendarLoadError =
    windowQuery.error ??
    upcomingQuery.error ??
    pastQuery.error ??
    openTodosQuery.error ??
    doneTodosQuery.error;
  useEffect(() => {
    if (!calendarLoadError) return;
    console.error('[CALENDAR PAGE] load error:', calendarLoadError);
    toast.error(
      calendarLoadError instanceof Error && calendarLoadError.message
        ? calendarLoadError.message
        : 'Failed to load calendar data'
    );
  }, [calendarLoadError]);

  // The schedule dialog's contact and property pickers load on first
  // open rather than with the page: both lists grow with the account.
  const pickersQuery = useQuery({
    queryKey: ['calendar-pickers', accountId],
    enabled: !!accountId && isApptModalOpen,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const [contactResult, propertyResult] = await Promise.all([
        supabase
          .from('contacts')
          .select(
            'id, name, phone, last_inquired_property_id, name_tag, classification'
          )
          .eq('account_id', accountId)
          .order('name'),
        supabase
          .from('properties')
          .select(
            'id, title, property_code, location, sublocality, owner_contact_id, tags, price, type, bedrooms, area_sqft, area_unit, images'
          )
          .eq('account_id', accountId)
          .order('title'),
      ]);
      if (contactResult.error) throw contactResult.error;
      if (propertyResult.error) throw propertyResult.error;
      return {
        contacts: (contactResult.data || []) as SimpleContact[],
        properties: (propertyResult.data || []) as SimpleProperty[],
      };
    },
  });
  const contacts = useMemo(
    () => pickersQuery.data?.contacts ?? [],
    [pickersQuery.data]
  );
  const properties = useMemo(
    () => pickersQuery.data?.properties ?? [],
    [pickersQuery.data]
  );

  useEffect(() => {
    const syncCompletedAppointment = (event: Event) => {
      const appointmentId = (event as CustomEvent<{ appointmentId?: string }>)
        .detail?.appointmentId;
      if (!appointmentId) return;
      patchAppointments((appointment) =>
        appointment.id === appointmentId
          ? { ...appointment, status: 'completed' }
          : appointment
      );
      setSelectedAppt((current) =>
        current?.id === appointmentId
          ? { ...current, status: 'completed' }
          : current
      );
      setApptStatus((current) =>
        selectedAppt?.id === appointmentId ? 'completed' : current
      );
    };
    window.addEventListener(
      COPILOT_APPOINTMENT_COMPLETED_EVENT,
      syncCompletedAppointment
    );
    return () =>
      window.removeEventListener(
        COPILOT_APPOINTMENT_COMPLETED_EVENT,
        syncCompletedAppointment
      );
  }, [selectedAppt?.id, patchAppointments]);

  // Team roster for lanes, assignee select, and initials badges.
  useEffect(() => {
    if (!accountId) return;
    fetch('/api/account/members')
      .then((res) => (res.ok ? res.json() : { members: [] }))
      .then((json) => {
        const rows = (json.members || []) as Array<{
          user_id: string;
          profile_id?: string;
          full_name: string;
          avatar_url: string | null;
          org_role?: string;
          team_id: string | null;
        }>;
        setMembers(
          rows.map((r) => ({ ...r, full_name: r.full_name || 'Member' }))
        );
      })
      .catch(() => setMembers([]));
  }, [accountId]);

  // Calendar math
  const year = currentDate.getFullYear();
  const month = currentDate.getMonth();

  const monthNames = [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ];

  const firstDayIndex = new Date(year, month, 1).getDay(); // 0 = Sunday
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const prevDaysInMonth = new Date(year, month, 0).getDate();

  const calendarCells = useMemo(() => {
    const cells = [];

    for (let i = firstDayIndex - 1; i >= 0; i--) {
      cells.push({
        day: prevDaysInMonth - i,
        isCurrentMonth: false,
        date: new Date(year, month - 1, prevDaysInMonth - i),
      });
    }

    for (let i = 1; i <= daysInMonth; i++) {
      cells.push({
        day: i,
        isCurrentMonth: true,
        date: new Date(year, month, i),
      });
    }

    const remaining = 42 - cells.length; // 6 rows of 7 days = 42
    for (let i = 1; i <= remaining; i++) {
      cells.push({
        day: i,
        isCurrentMonth: false,
        date: new Date(year, month + 1, i),
      });
    }

    return cells;
  }, [year, month, firstDayIndex, daysInMonth, prevDaysInMonth]);

  // View-level filters applied to every calendar surface. The Team view
  // has no lane for a deal date, so the Deal dates filter does not apply
  // there and its chip is hidden rather than emptying every lane.
  const effectiveTypeFilter: CalendarTypeFilter =
    view === 'team' && typeFilter === 'deal' ? 'all' : typeFilter;
  const filteredAppointments = useMemo(() => {
    return appointments.filter((appt) => {
      if (effectiveTypeFilter === 'deal') return false;
      if (
        effectiveTypeFilter !== 'all' &&
        (appt.event_type || 'other') !== effectiveTypeFilter
      )
        return false;
      if (
        memberFilter !== 'all' &&
        (appt.assigned_to || appt.user_id) !== memberFilter
      )
        return false;
      return true;
    });
  }, [appointments, effectiveTypeFilter, memberFilter]);

  // The To-Do list holds to-dos alone (CAL-009); appointments and deal
  // dates are pinned on the calendar and listed in Tasks beneath it.
  const visibleTodos = useMemo(() => {
    const open =
      todoFilter === 'priority'
        ? todos.filter((t) => t.priority === 'high' || t.priority === 'medium')
        : todos;

    return [...open, ...loadedDoneTodos].sort((a, b) => {
      if (a.completed !== b.completed) {
        return a.completed ? 1 : -1;
      }
      const dateA = a.due_date ? new Date(a.due_date).getTime() : 0;
      const dateB = b.due_date ? new Date(b.due_date).getTime() : 0;
      return dateA - dateB;
    });
  }, [todos, loadedDoneTodos, todoFilter]);
  const { open: openTodos, done: doneTodos } = useMemo(
    () => splitTodosByCompletion(visibleTodos),
    [visibleTodos]
  );
  const doneTodosCount = Math.max(doneTodosTotal, doneTodos.length);
  const [overdueClock, setOverdueClock] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setOverdueClock(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const overdueTodoIds = useMemo(() => {
    const now = new Date(overdueClock);
    return new Set(
      openTodos.filter((t) => isTodoOverdue(t, now)).map((t) => t.id)
    );
  }, [openTodos, overdueClock]);

  const calendarAppointments = useMemo(
    () =>
      withoutArchivedAppointments(
        filteredAppointments,
        archivedOnCalendar(archivedView)
      ),
    [filteredAppointments, archivedView]
  );
  const listedAppointments = useMemo(
    () =>
      withoutArchivedAppointments(
        filteredAppointments,
        archivedInLists(archivedView)
      ),
    [filteredAppointments, archivedView]
  );

  // Group appointments by date string
  const appointmentsByDate = useMemo(() => {
    const map: Record<string, CalendarEvent[]> = {};
    calendarAppointments.visible.forEach((appt) => {
      const dateStr = new Date(appt.start_time).toDateString();
      if (!map[dateStr]) map[dateStr] = [];
      map[dateStr].push(appt);
    });
    return map;
  }, [calendarAppointments]);

  // Deal dates (CAL-008): the milestone target dates, unpaid payment
  // tranches and expected close dates the deal_deadlines rule decides
  // are live (TXW-020), read once a year ahead and pinned on their day.
  // The calendar never writes one; each chip opens the deal record.
  useEffect(() => {
    const rollDay = () => {
      const next = todayDateKey();
      if (next === todayKey) return;
      setTodayKey(next);
      if (localDateKey(currentDate) === todayKey) setCurrentDate(new Date());
    };
    const timer = setInterval(rollDay, 60_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') rollDay();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [todayKey, currentDate]);
  const visibleRange = useMemo(() => {
    if (view === 'week') {
      const start = new Date(currentDate);
      start.setDate(start.getDate() - start.getDay());
      const end = new Date(start);
      end.setDate(start.getDate() + 6);
      return { from: localDateKey(start), to: localDateKey(end) };
    }
    if (view === 'agenda') {
      return { from: '1900-01-01', to: '9999-12-31' };
    }
    return {
      from: localDateKey(calendarCells[0].date),
      to: localDateKey(calendarCells[calendarCells.length - 1].date),
    };
  }, [view, currentDate, calendarCells]);
  const dealDatesQuery = useQuery({
    queryKey: ['calendar-deal-dates', accountId, todayKey],
    queryFn: () =>
      loadDealDeadlines(supabase, accountId!, todayKey, DEAL_DATE_HORIZON_DAYS),
    enabled: !!accountId,
  });
  // First visit on this browser: a sparse month opens in the Agenda.
  // A stored view was applied on mount and waits on nothing.
  useEffect(() => {
    if (
      viewResolvedRef.current ||
      storedView === undefined ||
      windowQuery.isPending ||
      dealDatesQuery.isPending
    )
      return;
    viewResolvedRef.current = true;
    const sameMonth = (d: Date) =>
      d.getFullYear() === year && d.getMonth() === month;
    const itemsThisMonth =
      (windowAppointments ?? []).filter((a) =>
        sameMonth(new Date(a.start_time))
      ).length +
      (dealDatesQuery.data ?? []).filter((d) =>
        sameMonth(dealDateLocalDay(d.dueDate))
      ).length;
    setView(resolveInitialView(storedView, itemsThisMonth));
  }, [
    storedView,
    windowQuery.isPending,
    dealDatesQuery.isPending,
    dealDatesQuery.data,
    windowAppointments,
    year,
    month,
  ]);

  const showDealDates =
    view !== 'team' && (typeFilter === 'all' || typeFilter === 'deal');
  const visibleDealDates = useMemo(() => {
    if (!showDealDates) return [];
    const inRange = dealDatesInRange(
      dealDatesQuery.data ?? [],
      visibleRange.from,
      visibleRange.to
    );
    if (memberFilter === 'all') return inRange;
    const member = members.find((m) => m.user_id === memberFilter);
    return dealDatesForMember(inRange, {
      profileId: member?.profile_id ?? null,
      userId: memberFilter,
    });
  }, [showDealDates, dealDatesQuery.data, visibleRange, memberFilter, members]);
  const dealDatesByDate = useMemo(() => {
    const map: Record<string, DealDeadline[]> = {};
    for (const d of visibleDealDates) {
      const dateStr = dealDateLocalDay(d.dueDate).toDateString();
      if (!map[dateStr]) map[dateStr] = [];
      map[dateStr].push(d);
    }
    return map;
  }, [visibleDealDates]);

  // Tasks (CAL-010): every row pinned on the visible days, in date order.
  // The Agenda view's rows are the Tasks rows themselves, so it carries
  // no second list beneath it.
  const allTaskRows = useMemo(
    () =>
      view === 'month' || view === 'week'
        ? buildCalendarTaskRows(
            filteredAppointments,
            visibleDealDates,
            visibleRange.from,
            visibleRange.to
          )
        : [],
    [view, filteredAppointments, visibleDealDates, visibleRange]
  );
  const taskAppointmentsInView = useMemo(
    () =>
      allTaskRows.flatMap((row) =>
        row.kind === 'appointment' ? [row.appointment] : []
      ),
    [allTaskRows]
  );
  const archivableTaskIds = useMemo(
    () => archivableAppointmentIds(taskAppointmentsInView),
    [taskAppointmentsInView]
  );
  const taskRows = useMemo(
    () =>
      sortTasksByTime(
        archivedInLists(archivedView)
          ? allTaskRows
          : allTaskRows.filter(
              (row) =>
                row.kind !== 'appointment' ||
                !isArchivedAppointment(row.appointment)
            ),
        (row) => row.at,
        taskSort,
        new Date(),
        (row) => row.kind === 'deal'
      ),
    [allTaskRows, archivedView, taskSort]
  );

  const archiveAppointments = async (
    ids: string[],
    archived: boolean,
    busyKey: string
  ) => {
    if (ids.length === 0) return;
    setTaskBusyKey(busyKey);
    const changed = new Map<string, string | null>();
    try {
      for (const chunk of chunkIds(ids)) {
        const response = await fetch('/api/appointments/archive', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids: chunk, archived }),
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok)
          throw new Error(result.error || 'Failed to update the events');
        for (const id of (result.data?.ids ?? []) as string[])
          changed.set(id, result.data?.archived_at ?? null);
      }
      toast.success(
        archived
          ? changed.size === 1
            ? 'Archived'
            : `${changed.size} archived`
          : 'Unarchived — back in Schedule'
      );
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      toast.error(errorMessage || 'Failed to update the events');
    } finally {
      if (changed.size > 0) {
        patchAppointments((item) =>
          changed.has(item.id)
            ? { ...item, archived_at: changed.get(item.id) ?? null }
            : item
        );
      }
      setTaskBusyKey(null);
    }
  };
  const changeArchivedView = (view: ArchivedView) => {
    if (!user?.id) return;
    const key = ['calendar-archived-view', user.id];
    void queryClient.cancelQueries({ queryKey: key });
    queryClient.setQueryData(key, view);
    const write = ++archivedViewLatest.current;
    archivedViewWrites.current = archivedViewWrites.current.then(async () => {
      const { data, error } = await supabase
        .from('profiles')
        .update({ calendar_archived_view: view })
        .eq('user_id', key[1])
        .select('id');
      if (error || !data?.length)
        toast.error('Could not save the archived setting');
      if (write === archivedViewLatest.current)
        await queryClient.invalidateQueries({ queryKey: key });
    });
  };
  const archiveAppointment = (appt: CalendarEvent, archived: boolean) =>
    archiveAppointments([appt.id], archived, appt.id);

  const setAppointmentStatus = async (
    appt: CalendarEvent,
    status: AppointmentStatus
  ) => {
    setTaskBusyKey(appt.id);
    try {
      const response = await fetch(`/api/appointments/${appt.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok)
        throw new Error(result.error || 'Failed to update the event');
      patchAppointments((item) =>
        item.id === appt.id
          ? {
              ...item,
              status,
              ...(status === 'scheduled' ? { archived_at: null } : {}),
            }
          : item
      );
      if (status === 'cancelled') {
        toast.success('Cancelled — it stays on its day, struck through', {
          duration: 8000,
          action: {
            label: 'Undo',
            onClick: () => void setAppointmentStatus(appt, 'scheduled'),
          },
        });
      } else {
        toast.success(status === 'completed' ? 'Marked done' : 'Reopened');
      }
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      toast.error(errorMessage || 'Failed to update the event');
    } finally {
      setTaskBusyKey(null);
    }
  };

  const completeMilestone = async (d: DealDeadline) => {
    if (!d.milestoneId) return;
    const key = dealDateKey(d);
    setTaskBusyKey(key);
    try {
      const response = await fetch(
        `/api/deals/${d.dealId}/milestones/${d.milestoneId}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'completed', source: 'web' }),
        }
      );
      const result = await response.json().catch(() => ({}));
      if (!response.ok)
        throw new Error(result.error || 'Failed to update the milestone');
      await queryClient.invalidateQueries({
        queryKey: ['calendar-deal-dates'],
      });
      toast.success(`${d.title} marked done on the deal`);
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      toast.error(errorMessage || 'Failed to update the milestone');
    } finally {
      setTaskBusyKey(null);
    }
  };

  // Date Nav handlers
  const handlePrev = () => {
    if (view === 'month') {
      setCurrentDate(new Date(year, month - 1, 1));
    } else {
      const d = new Date(currentDate);
      d.setDate(d.getDate() - 7);
      setCurrentDate(d);
    }
  };

  const handleNext = () => {
    if (view === 'month') {
      setCurrentDate(new Date(year, month + 1, 1));
    } else {
      const d = new Date(currentDate);
      d.setDate(d.getDate() + 7);
      setCurrentDate(d);
    }
  };

  const handleToday = () => {
    setCurrentDate(new Date());
  };

  // Appointment modal edit/create
  const openNewApptModal = (date?: Date, assignedTo?: string) => {
    setSelectedAppt(null);
    setApptTitle('');
    setApptDesc('');
    setApptContactIds([]);
    setApptPropertyId('');
    setApptLocation('');
    setApptStatus('scheduled');
    setApptEventType(DEFAULT_EVENT_TYPE);
    setApptAssignedTo(assignedTo || user?.id || '');
    setApptRemindCreator(true);
    setApptNotificationScope('none');
    setApptExtras({ ...EMPTY_EXTRAS });

    const start = date ? new Date(date) : new Date();
    start.setHours(10, 0, 0, 0); // Default to 10:00 AM
    const end = new Date(start);
    end.setHours(11, 0, 0, 0); // Default 1 hour duration

    setApptStartTime(formatDateTimeLocal(start));
    setApptEndTime(formatDateTimeLocal(end));
    setIsApptModalOpen(true);
  };

  const openEditApptModal = useCallback((appt: CalendarEvent) => {
    setSelectedAppt(appt);
    setApptTitle(appt.title);
    setApptDesc(appt.description || '');
    setApptContactIds(
      appt.contact_ids && appt.contact_ids.length > 0
        ? appt.contact_ids
        : appt.contact_id
          ? [appt.contact_id]
          : []
    );
    setApptPropertyId(appt.property_id || '');
    setApptLocation(appt.location || '');
    setApptStatus(appt.status);
    setApptEventType(appt.event_type || DEFAULT_EVENT_TYPE);
    setApptAssignedTo(appt.assigned_to || appt.user_id || '');
    setApptRemindCreator(appt.remind_creator !== false);
    setApptNotificationScope('new');
    setApptExtras({
      agenda: appt.agenda || '',
      minutes: appt.minutes || '',
      outcome: appt.outcome || '',
    });
    setApptStartTime(formatDateTimeLocal(new Date(appt.start_time)));
    setApptEndTime(formatDateTimeLocal(new Date(appt.end_time)));
    setIsApptModalOpen(true);
  }, []);

  useEffect(() => {
    if (!requestedEventId || openedEventIdRef.current === requestedEventId)
      return;
    const appointment = requestedEventQuery.data;
    if (!appointment || appointment.id !== requestedEventId) return;
    openedEventIdRef.current = requestedEventId;
    setCurrentDate(new Date(appointment.start_time));
    openEditApptModal(appointment);
  }, [requestedEventQuery.data, openEditApptModal, requestedEventId]);

  useEffect(() => {
    void queryClient.invalidateQueries({ queryKey: CALL_BACKS_QUERY_KEY });
  }, [appointments, queryClient]);

  const openCallBack = async (id: string) => {
    if (!accountId) return;
    try {
      const appointment =
        appointments.find((item) => item.id === id) ??
        (await queryClient.fetchQuery({
          queryKey: [...appointmentsKey(accountId), 'event', id],
          queryFn: () => loadAppointmentById(supabase, accountId, id),
        }));
      if (!appointment) return;
      setCurrentDate(new Date(appointment.start_time));
      openEditApptModal(appointment);
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      toast.error(errorMessage || 'Failed to open the event');
    }
  };

  const changeApptStart = (value: string) => {
    const nextStart = new Date(value);
    if (apptStartTime && Number.isFinite(nextStart.getTime())) {
      setApptEndTime(
        formatDateTimeLocal(
          movedEventEnd(apptStartTime, apptEndTime, nextStart)
        )
      );
    }
    setApptStartTime(value);
  };

  const apptTimesError =
    apptStartTime && apptEndTime
      ? eventTimesError(new Date(apptStartTime), new Date(apptEndTime))
      : null;

  const saveAppointment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (apptSaving) return;
    if (!apptTitle.trim()) {
      toast.error('Please enter a title');
      return;
    }

    setApptSaving(true);
    try {
      const parseDateTimeString = (str: string): Date => {
        const parsed = new Date(str);
        if (!isNaN(parsed.getTime())) return parsed;
        try {
          const [datePart, timePart] = str.split('T');
          const [y, m, d] = datePart.split('-').map(Number);
          const [hours, minutes] = timePart.split(':').map(Number);
          return new Date(y, m - 1, d, hours, minutes);
        } catch {
          return new Date(str);
        }
      };

      const startDate = parseDateTimeString(apptStartTime);
      const endDate = parseDateTimeString(apptEndTime);

      const timesError = eventTimesError(startDate, endDate);
      if (timesError) {
        toast.error(timesError);
        return;
      }

      const startMoved =
        !selectedAppt ||
        startDate.getTime() !== new Date(selectedAppt.start_time).getTime();
      if (
        startMoved &&
        startsInPast(startDate) &&
        !window.confirm(
          `${PAST_START_CONFIRM.title}\n\n${PAST_START_CONFIRM.message}`
        )
      ) {
        return;
      }

      // Only persist the note fields that apply to the chosen event
      // type — switching e.g. a meeting to a site visit clears the
      // agenda/minutes that no longer belong on it.
      const applicableFields = eventTypeFields(apptEventType).map((f) => f.key);
      const extraOrNull = (key: EventFieldKey) =>
        applicableFields.includes(key) ? apptExtras[key].trim() || null : null;

      const payload = {
        title: apptTitle,
        description: apptDesc || null,
        agenda: extraOrNull('agenda'),
        minutes: extraOrNull('minutes'),
        outcome: extraOrNull('outcome'),
        start_time: startDate.toISOString(),
        end_time: endDate.toISOString(),
        location: apptLocation || null,
        status: apptStatus,
        // First pick stays the primary contact for everything that
        // still reads the single column; the array carries them all.
        contact_id: apptContactIds[0] || null,
        contact_ids: apptContactIds,
        property_id: apptPropertyId || null,
        event_type: apptEventType,
        assigned_to: apptAssignedTo || user?.id || null,
        remind_creator: apptRemindCreator,
      };

      if (selectedAppt) {
        // Moving an appointment to a new time must re-arm its
        // reminders — otherwise one whose 1h/morning reminder already
        // fired for its OLD time silently never reminds again after
        // being rescheduled, since reminder_morning_sent/
        // reminder_1h_sent (src/lib/appointments/reminder.ts) only
        // ever get set to true and nothing else resets them.
        const rescheduled =
          new Date(payload.start_time).getTime() !==
          new Date(selectedAppt.start_time).getTime();
        // A reschedule also resolves any pending "Requesting reschedule"
        // flag (src/lib/whatsapp/webhook-handler.ts) — the client's ask
        // is addressed by definition once the time actually changes.
        const updatePayload = rescheduled
          ? {
              ...payload,
              reminder_morning_sent: false,
              reminder_1h_sent: false,
              reschedule_requested_at: null,
              client_confirmed_at: null,
            }
          : payload;

        const response = await fetch(`/api/appointments/${selectedAppt.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...updatePayload,
            notify_participants: apptNotificationScope !== 'none',
            notification_scope: apptNotificationScope === 'all' ? 'all' : 'new',
          }),
        });
        const result = await response.json();
        if (!response.ok)
          throw new Error(result.error || 'Failed to update appointment');
        const delivery = result.notifications as {
          sent: number;
          failed: number;
          recipients: number;
        } | null;
        if (delivery?.failed) {
          toast.warning(
            `Appointment updated. ${delivery.sent} message${delivery.sent === 1 ? '' : 's'} sent; ${delivery.failed} could not be delivered.`
          );
        } else if (delivery?.sent) {
          toast.success(
            `Appointment updated and ${delivery.sent} participant${delivery.sent === 1 ? '' : 's'} notified.`
          );
        } else {
          toast.success('Appointment updated successfully');
        }
      } else {
        const userRes = await supabase.auth.getUser();
        const userId = userRes.data.user?.id;

        if (!userId) {
          throw new Error('User session not found. Please re-login.');
        }

        const { error } = await supabase.from('appointments').insert({
          ...payload,
          account_id: accountId,
          user_id: userId,
          source: 'web',
        });

        if (error) throw error;
        toast.success('Appointment scheduled successfully');
      }

      setIsApptModalOpen(false);
      void reloadCalendar();
    } catch (err) {
      console.error('[CALENDAR SAVE] caught error:', err);
      const errorMessage = err instanceof Error ? err.message : String(err);
      toast.error(errorMessage || 'Failed to save appointment');
    } finally {
      setApptSaving(false);
    }
  };

  const deleteAppointment = async (apptToDelete?: CalendarEvent) => {
    const target = apptToDelete || selectedAppt;
    if (!target) return;
    if (
      !confirm(`Are you sure you want to cancel and delete "${target.title}"?`)
    )
      return;

    try {
      const { data, error } = await supabase
        .from('appointments')
        .delete()
        .eq('id', target.id)
        .eq('account_id', accountId)
        .select('id');

      if (error) throw error;
      if (!data?.length)
        throw new Error('That appointment is no longer there.');
      toast.success('Appointment deleted successfully');
      setIsApptModalOpen(false);
      void reloadCalendar();
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      toast.error(errorMessage || 'Failed to delete appointment');
    }
  };

  // Smart add bar → one-tap create from parsed natural language / voice.
  const handleSmartConfirm = async (draft: ConfirmedEventDraft) => {
    try {
      const userId = user?.id || (await supabase.auth.getUser()).data.user?.id;
      if (!userId) throw new Error('User session not found. Please re-login.');

      if (draft.kind === 'appointment' && draft.start_time) {
        const { error } = await supabase.from('appointments').insert({
          account_id: accountId,
          user_id: userId,
          assigned_to: draft.assigned_to || userId,
          title: draft.title,
          description: draft.notes,
          event_type: draft.event_type,
          start_time: draft.start_time,
          end_time: draft.end_time || draft.start_time,
          location: draft.location,
          status: 'scheduled',
          contact_id: draft.contact_id,
          contact_ids: draft.contact_id ? [draft.contact_id] : [],
          property_id: draft.property_id,
          source: draft.source,
          transcript: draft.transcript,
        });
        if (error) throw error;
        toast.success('Event added to the calendar');
        setCurrentDate(new Date(draft.start_time));
      } else {
        const { error } = await supabase.from('todos').insert({
          account_id: accountId,
          user_id: userId,
          assigned_to: draft.assigned_to || userId,
          title: draft.title,
          description: draft.notes,
          due_date: draft.start_time,
          priority: draft.priority,
          completed: false,
          contact_id: draft.contact_id,
          property_id: draft.property_id,
          source: draft.source,
        });
        if (error) throw error;
        toast.success('Task added');
      }
      void reloadCalendar();
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      toast.error(errorMessage || 'Failed to save');
      throw err;
    }
  };

  // Appointment modal pickers with the same bidirectional auto-link:
  // picking a contact fills the property they inquired about, picking
  // a property pulls in the contact linked to it.
  const participantsWithProperty = (
    property: SimpleProperty,
    current: string[]
  ): string[] => {
    const { ids, enquirer, owner } = linkPropertyParticipants(
      current,
      property,
      contacts
    );
    if (enquirer) {
      toast.info(`Added ${enquirer.name} — they inquired about this property`);
    }
    if (owner) {
      toast.info(
        `Added ${owner.name || 'the owner'} as the property's owner — remove them if they shouldn't get reminders`
      );
    }
    return ids;
  };

  const handleApptContactsChange = (ids: string[]) => {
    if (!apptPropertyId) {
      const hit = linkedPropertyForContacts(ids, contacts, properties);
      if (hit) {
        setApptPropertyId(hit.property.id);
        toast.info(
          `Linked property "${hit.property.title}" from ${hit.contact.name}'s inquiry`
        );
        setApptContactIds(participantsWithProperty(hit.property, ids));
        return;
      }
    }
    setApptContactIds(ids);
  };

  const handleApptPropertyChange = (val: string | null) => {
    setApptPropertyId(val || '');
    const picked = val ? properties.find((p) => p.id === val) : undefined;
    if (picked) {
      setApptContactIds(participantsWithProperty(picked, apptContactIds));
    }
  };

  // Todo CRUD handlers
  const saveTodo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!todoTitle.trim()) {
      toast.error('Please enter a task name');
      return;
    }

    try {
      const { error } = await supabase.from('todos').insert({
        title: todoTitle,
        description: todoDesc || null,
        due_date: todoDueDate ? new Date(todoDueDate).toISOString() : null,
        priority: todoPriority,
        completed: false,
        account_id: accountId,
        user_id: (await supabase.auth.getUser()).data.user?.id,
      });

      if (error) throw error;
      toast.success('Task added successfully');
      setTodoTitle('');
      setTodoDesc('');
      setTodoDueDate('');
      setTodoPriority('medium');
      void reloadCalendar();
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      toast.error(errorMessage || 'Failed to add task');
    }
  };

  const openEditTodoModal = (todo: Todo) => {
    setSelectedTodo(todo);
    setEditTodoTitle(todo.title);
    setEditTodoDesc(todo.description || '');
    // Slicing the stored ISO string took the UTC date, so a task due late
    // in the evening opened on the wrong day. Read it back in local time,
    // the same way the appointment modal does.
    setEditTodoDueDate(
      todo.due_date ? formatDateTimeLocal(new Date(todo.due_date)) : ''
    );
    setEditTodoPriority(todo.priority);
    setEditTodoCompleted(todo.completed);
    setIsTodoModalOpen(true);
  };

  const updateTodo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTodo) return;
    if (!editTodoTitle.trim()) {
      toast.error('Please enter a task name');
      return;
    }

    try {
      const { data, error } = await supabase
        .from('todos')
        .update({
          title: editTodoTitle,
          description: editTodoDesc || null,
          due_date: editTodoDueDate
            ? new Date(editTodoDueDate).toISOString()
            : null,
          priority: editTodoPriority,
          completed: editTodoCompleted,
        })
        .eq('id', selectedTodo.id)
        .eq('account_id', accountId)
        .select('id');

      if (error) throw error;
      if (!data?.length) throw new Error('That task is no longer there.');
      toast.success('Task updated successfully');
      setIsTodoModalOpen(false);
      setSelectedTodo(null);
      void reloadCalendar();
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      toast.error(errorMessage || 'Failed to update task');
    }
  };

  const openContactChat = async (contactId: string) => {
    try {
      const { data: existing, error } = await supabase
        .from('conversations')
        .select('id')
        .eq('account_id', accountId)
        .eq('contact_id', contactId)
        .maybeSingle();
      if (error) throw error;
      if (existing) {
        router.push(`/inbox?c=${existing.id}`);
        return;
      }
      const { data: created, error: createError } = await supabase
        .from('conversations')
        .insert({
          account_id: accountId,
          user_id: (await supabase.auth.getUser()).data.user?.id,
          contact_id: contactId,
        })
        .select('id')
        .single();
      if (createError) throw createError;
      router.push(`/inbox?c=${created.id}`);
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      toast.error(errorMessage || 'Failed to open conversation');
    }
  };

  const toggleTodo = async (todo: Todo) => {
    try {
      const { data, error } = await supabase
        .from('todos')
        .update({ completed: !todo.completed })
        .eq('id', todo.id)
        .eq('account_id', accountId)
        .select('id');

      if (error) throw error;
      if (!data?.length) throw new Error('That task is no longer there.');
      void reloadCalendar();
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      toast.error(errorMessage || 'Failed to toggle task');
    }
  };

  const clearCompletedTodos = async () => {
    if (!accountId || doneTodosCount === 0) return;
    setClearingTodos(true);
    try {
      const ids =
        doneTodosQuery.hasNextPage || doneTodosQuery.isPlaceholderData
          ? await loadDoneTodoIds(supabase, accountId, todoFilter)
          : completedTodoIds(doneTodos);
      if (ids.length === 0 || !confirm(clearCompletedPrompt(ids.length)))
        return;
      let removed = 0;
      for (const chunk of chunkIds(ids)) {
        const { data, error } = await supabase
          .from('todos')
          .delete()
          .in('id', chunk)
          .eq('account_id', accountId)
          .select('id');
        if (error) throw error;
        removed += data?.length ?? 0;
      }
      toast.success(
        removed === 1 ? 'Cleared 1 to-do' : `Cleared ${removed} to-dos`
      );
      void reloadCalendar();
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      toast.error(errorMessage || 'Failed to clear the done to-dos');
    } finally {
      setClearingTodos(false);
    }
  };

  const restoreTodo = async (row: TodoRow) => {
    try {
      const { error } = await supabase.from('todos').insert(row);
      if (error) throw error;
      toast.success('Restored');
      void reloadCalendar();
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      toast.error(errorMessage || 'Failed to restore the to-do');
    }
  };

  const deleteTodo = async (todo: Todo) => {
    try {
      const { data, error } = await supabase
        .from('todos')
        .delete()
        .eq('id', todo.id)
        .eq('account_id', accountId)
        .select('*');

      if (error) throw error;
      const deleted = data?.[0];
      if (!deleted) throw new Error('That task is no longer there.');
      queryClient.setQueryData<Todo[]>(
        [...todosKey(accountId), 'open'],
        (current) => current?.filter((item) => item.id !== todo.id)
      );
      void queryClient.invalidateQueries({ queryKey: todosKey(accountId) });
      toast.success(`Deleted "${todo.title}"`, {
        duration: 8000,
        action: { label: 'Undo', onClick: () => void restoreTodo(deleted) },
      });
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      toast.error(errorMessage || 'Failed to delete task');
    }
  };

  const memberByUserId = useMemo(() => {
    const map: Record<string, TeamMember> = {};
    for (const m of members) map[m.user_id] = m;
    return map;
  }, [members]);

  const headerLabel =
    view === 'agenda'
      ? 'All Scheduled Events'
      : view === 'month'
        ? `${monthNames[month]} ${year}`
        : currentDate.toLocaleDateString('en-IN', {
            day: 'numeric',
            month: 'long',
            year: 'numeric',
          });

  return (
    <div className="relative flex h-full flex-col space-y-4 overflow-hidden">
      {/* Smart quick-add (text + voice) */}
      <div className="relative z-30">
        <SmartAddBar onConfirm={handleSmartConfirm} />
      </div>

      <div className="flex flex-1 flex-col gap-6 overflow-hidden lg:h-full lg:flex-row">
        {/* ── Left Side: Calendar views ────────────────── */}
        {/* `min-w-0`: this is a flex-row item on lg+, and without it the
            pane is only kept from bleeding by the ancestor's
            overflow-hidden — self-cap it so inner truncate engages. */}
        <div className="flex min-h-[560px] min-w-0 flex-1 flex-col rounded-xl border border-slate-800 bg-slate-900/50 p-6 backdrop-blur lg:min-h-0 lg:overflow-y-auto">
          <div className="sticky top-0 z-20 -mx-6 -mt-6 mb-3 bg-slate-900/95 px-6 pt-5 pb-1 backdrop-blur">
            {/* Calendar Header Nav */}
            <div className="mb-3 flex flex-col justify-between gap-3 xl:flex-row xl:items-center">
              <div className="flex items-center gap-2">
                <CalendarIcon className="text-primary h-6 w-6" />
                <h1 className="flex items-center text-xl font-bold text-white sm:text-2xl">
                  {headerLabel}
                  <InfoHint text="Navigate and schedule site visits, client appointments, or phone calls. Deal dates — registration, payments and expected close — are pinned from the deal record and open it. Use the Team view to see every member's lane for the day." />
                </h1>
                <FavoriteButton
                  label="Calendar"
                  href="/calendar"
                  icon="Calendar"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {/* View switcher */}
                <div className="flex items-center rounded-lg border border-slate-800 bg-slate-950 p-0.5">
                  {(
                    [
                      { key: 'month', label: 'Month', icon: LayoutGrid },
                      { key: 'week', label: 'Week', icon: Columns3 },
                      { key: 'team', label: 'Team', icon: Users },
                      { key: 'agenda', label: 'Agenda', icon: List },
                    ] as { key: ViewMode; label: string; icon: typeof Users }[]
                  ).map((v) => (
                    <button
                      key={v.key}
                      onClick={() => chooseView(v.key)}
                      className={cn(
                        'flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors',
                        view === v.key
                          ? 'bg-primary/15 text-primary'
                          : 'text-slate-400 hover:text-white'
                      )}
                    >
                      <v.icon className="h-3.5 w-3.5" />
                      <span className="hidden sm:inline">{v.label}</span>
                    </button>
                  ))}
                </div>

                {view !== 'agenda' && (
                  <>
                    <button
                      onClick={handleToday}
                      className="hover:bg-slate-850 rounded-lg border border-slate-800 bg-slate-950 px-3 py-1.5 text-xs font-semibold text-slate-300 hover:text-white"
                    >
                      Today
                    </button>
                    <div className="flex items-center rounded-lg border border-slate-800 bg-slate-950 p-1">
                      <button
                        onClick={handlePrev}
                        aria-label="Previous"
                        className="hover:bg-slate-850 rounded p-1 text-slate-400 hover:text-white"
                      >
                        <ChevronLeft className="h-4 w-4" />
                      </button>
                      <button
                        onClick={handleNext}
                        aria-label="Next"
                        className="hover:bg-slate-850 rounded p-1 text-slate-400 hover:text-white"
                      >
                        <ChevronRight className="h-4 w-4" />
                      </button>
                    </div>
                  </>
                )}
                <CallBacksPanel
                  canEdit={canEdit}
                  onOpenEvent={openCallBack}
                  onChanged={reloadCalendar}
                />
                <AgendaPdfButton date={currentDate} />
                <SubscribeFeedDialog />
                <button
                  onClick={() => openNewApptModal()}
                  data-tour="schedule-appointment"
                  className="bg-primary text-primary-foreground flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold hover:opacity-90"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Schedule
                </button>
              </div>
            </div>

            {/* Type legend + member filter */}
            <div className="mb-2 flex flex-wrap items-center gap-1.5">
              <button
                onClick={() => setTypeFilter('all')}
                className={cn(
                  'rounded-full border px-2 py-0.5 text-[11px] font-semibold transition-colors',
                  effectiveTypeFilter === 'all'
                    ? 'border-primary/50 bg-primary/15 text-primary'
                    : 'border-slate-800 text-slate-400 hover:text-white'
                )}
              >
                All
              </button>
              {EVENT_TYPE_KEYS.map((key) => {
                const meta = EVENT_TYPES[key];
                return (
                  <button
                    key={key}
                    onClick={() =>
                      setTypeFilter(typeFilter === key ? 'all' : key)
                    }
                    className={cn(
                      'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold transition-colors',
                      typeFilter === key
                        ? meta.chip
                        : 'border-slate-800 text-slate-500 hover:text-white'
                    )}
                  >
                    <span
                      className={cn('h-1.5 w-1.5 rounded-full', meta.dot)}
                    />
                    {meta.label}
                  </button>
                );
              })}
              {view !== 'team' && (
                <button
                  onClick={() =>
                    setTypeFilter(typeFilter === 'deal' ? 'all' : 'deal')
                  }
                  className={cn(
                    'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold transition-colors',
                    typeFilter === 'deal'
                      ? DEAL_DATE_META.chip
                      : 'border-slate-800 text-slate-500 hover:text-white'
                  )}
                >
                  <span
                    className={cn(
                      'h-1.5 w-1.5 rounded-full',
                      DEAL_DATE_META.dot
                    )}
                  />
                  {DEAL_DATE_META.label}
                </button>
              )}
              {calendarAppointments.archivedCount > 0 && (
                <label className="inline-flex items-center gap-1 rounded-full border border-slate-800 px-2 py-0.5 text-[11px] font-semibold text-slate-400">
                  <Archive className="h-2.5 w-2.5" />
                  <select
                    value={archivedView}
                    onChange={(e) =>
                      changeArchivedView(toArchivedView(e.target.value))
                    }
                    aria-label={`Archived events (${calendarAppointments.archivedCount})`}
                    title="Grey out keeps archived events on the calendar, dimmed; Hide removes them; List also shows them in Tasks and the Agenda"
                    className="cursor-pointer bg-transparent text-[11px] font-semibold text-slate-300 focus:outline-none"
                  >
                    {ARCHIVED_VIEWS.map((mode) => (
                      <option key={mode} value={mode} className="bg-slate-950">
                        {`${ARCHIVED_VIEW_LABELS[mode]} (${calendarAppointments.archivedCount})`}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {members.length > 1 && (
                <select
                  value={memberFilter}
                  onChange={(e) => setMemberFilter(e.target.value)}
                  className="ml-auto cursor-pointer rounded-lg border border-slate-800 bg-slate-950 px-2 py-1 text-[11px] font-bold text-slate-400 focus:outline-none"
                >
                  <option value="all">Everyone</option>
                  {members.map((m) => (
                    <option key={m.user_id} value={m.user_id}>
                      {m.full_name}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          {loading ? (
            <CalendarGridSkeleton />
          ) : view === 'team' ? (
            <TeamView
              events={calendarAppointments.visible}
              members={
                memberFilter === 'all'
                  ? members
                  : members.filter((m) => m.user_id === memberFilter)
              }
              selectedDate={currentDate}
              onSelectDate={setCurrentDate}
              onEventClick={openEditApptModal}
              onSlotClick={(date, assignedTo) =>
                openNewApptModal(date, assignedTo)
              }
            />
          ) : view === 'week' ? (
            <WeekView
              events={calendarAppointments.visible}
              dealDates={visibleDealDates}
              members={members}
              selectedDate={currentDate}
              onEventClick={openEditApptModal}
              onSlotClick={(date) => openNewApptModal(date)}
            />
          ) : view === 'agenda' ? (
            <AgendaView
              events={listedAppointments.visible}
              dealDates={visibleDealDates}
              members={members}
              canEdit={canEdit}
              busyKey={taskBusyKey}
              onEventClick={openEditApptModal}
              onStatusChange={setAppointmentStatus}
              onArchive={archiveAppointment}
              onMilestoneDone={completeMilestone}
              hasMorePast={pastQuery.hasNextPage}
              loadingMorePast={pastQuery.isFetchingNextPage}
              onLoadMorePast={() => void pastQuery.fetchNextPage()}
            />
          ) : (
            <>
              {/* Days of the Week headings */}
              <div className="grid grid-cols-7 border-b border-slate-800 pb-2 text-center text-xs font-bold tracking-wider text-slate-400 uppercase">
                <div>Sun</div>
                <div>Mon</div>
                <div>Tue</div>
                <div>Wed</div>
                <div>Thu</div>
                <div>Fri</div>
                <div>Sat</div>
              </div>

              {/* Calendar Day Grid */}
              <div className="mt-1 grid grid-cols-7 gap-px bg-slate-800/40">
                {calendarCells.map((cell, idx) => {
                  const dateStr = cell.date.toDateString();
                  return (
                    <MonthCell
                      key={idx}
                      day={cell.day}
                      date={cell.date}
                      isCurrentMonth={cell.isCurrentMonth}
                      isToday={todayKey === localDateKey(cell.date)}
                      appointments={appointmentsByDate[dateStr] || []}
                      dealDates={dealDatesByDate[dateStr] || []}
                      memberByUserId={memberByUserId}
                      showAssignee={members.length > 1}
                      onSelectDay={openNewApptModal}
                      onEventClick={openEditApptModal}
                    />
                  );
                })}
              </div>
            </>
          )}

          {/* Schedule: everything pinned on the visible days (CAL-010) */}
          {!loading && (view === 'month' || view === 'week') && (
            <div className="mt-4 shrink-0 border-t border-slate-800 pt-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setTasksOpen((open) => !open)}
                  aria-expanded={tasksOpen}
                  className="flex flex-1 items-center gap-2 text-left"
                >
                  <ChevronDown
                    className={cn(
                      'h-3.5 w-3.5 text-slate-500 transition-transform',
                      !tasksOpen && '-rotate-90'
                    )}
                  />
                  <h2 className="flex items-center text-sm font-bold text-white">
                    Schedule
                    <InfoHint text="Everything pinned on the days you are looking at: appointments with their status, and deal dates. To-dos live in their own list on the right. Upcoming first puts today at the top, then the days ahead, then past days; Earliest first and Latest first sort strictly by date and time. Mark an event done or cancelled here — a cancelled event stays on its day, struck through. Archive a done or cancelled event to take it off this list; on the calendar it is greyed out, or hidden if you choose Hide archived in the filter row, and List archived brings it back here. A milestone date can be ticked done; it completes the milestone on the deal without moving its stage." />
                  </h2>
                  <span className="text-[11px] font-semibold text-slate-500">
                    {taskRows.length} on{' '}
                    {view === 'week' ? 'this week' : 'this month'}
                  </span>
                </button>
                <select
                  value={taskSort}
                  onChange={(e) => setTaskSort(e.target.value as TaskSortMode)}
                  aria-label="Sort the schedule by date and time"
                  className="rounded-md border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[11px] font-semibold text-slate-300"
                >
                  {TASK_SORT_MODES.map((mode) => (
                    <option key={mode} value={mode}>
                      {TASK_SORT_LABELS[mode]}
                    </option>
                  ))}
                </select>
                {canEdit && archivableTaskIds.length > 0 && (
                  <button
                    type="button"
                    disabled={taskBusyKey !== null}
                    onClick={() =>
                      archiveAppointments(
                        archivableTaskIds,
                        true,
                        'archive-done'
                      )
                    }
                    title="Archive every done or cancelled event on these days"
                    className="inline-flex items-center gap-1 rounded-md border border-slate-700 px-2 py-0.5 text-[11px] font-semibold text-slate-300 transition-colors hover:bg-slate-800 disabled:opacity-50"
                  >
                    {taskBusyKey === 'archive-done' ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Archive className="h-3 w-3" />
                    )}
                    Archive done ({archivableTaskIds.length})
                  </button>
                )}
              </div>
              {tasksOpen && (
                <div className="mt-3 pr-1">
                  <TasksList
                    rows={taskRows}
                    members={members}
                    canEdit={canEdit}
                    busyKey={taskBusyKey}
                    onEventClick={openEditApptModal}
                    onStatusChange={setAppointmentStatus}
                    onArchive={archiveAppointment}
                    onMilestoneDone={completeMilestone}
                  />
                </div>
              )}
            </div>
          )}
        </div>

        {/* ── Right Side: Interactive To-Do Checklist Panel ────────────────── */}
        <div className="flex w-full shrink-0 flex-col gap-6 lg:w-80">
          {/* To-Do panel */}
          <div className="flex flex-1 flex-col overflow-hidden rounded-xl border border-slate-800 bg-slate-900/50 p-6 backdrop-blur">
            <div className="mb-4 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ListTodo className="text-primary h-5 w-5" />
                <h2 className="flex items-center text-sm font-bold text-white">
                  To-dos
                  <InfoHint text="A lightweight checklist: a title, an optional due date and a priority. Appointments and deal dates live on the calendar and in the Schedule beneath it, not here. A to-do added from a deal's Tasks tab links back to that deal. Done to-dos collapse into their own group; Clear completed deletes them." />
                </h2>
              </div>
              <select
                value={todoFilter}
                onChange={(e) =>
                  setTodoFilter(e.target.value as 'all' | 'priority')
                }
                className="cursor-pointer rounded border border-slate-800 bg-slate-950 px-2 py-0.5 text-[11px] font-bold text-slate-400 focus:outline-none"
              >
                <option value="all">All to-dos</option>
                <option value="priority">Priority only</option>
              </select>
            </div>

            {/* Quick task add form */}
            <form
              onSubmit={saveTodo}
              className="mb-4 flex flex-col gap-2 border-b border-slate-800 pb-4"
            >
              <ClearableInput
                type="text"
                placeholder="Add a to-do…"
                aria-label="New to-do"
                value={todoTitle}
                onChange={(e) => setTodoTitle(e.target.value)}
                className="focus:border-primary w-full rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-white focus:outline-none"
              />
              {todoTitle.trim() && (
                <>
                  <DateTimePicker
                    value={todoDueDate}
                    onChange={(val) => setTodoDueDate(val)}
                    align="left"
                  />
                  <div className="flex gap-2">
                    <select
                      value={todoPriority}
                      onChange={(e) =>
                        setTodoPriority(
                          e.target.value as 'low' | 'medium' | 'high'
                        )
                      }
                      aria-label="Priority"
                      className="focus:border-primary flex-1 rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-300 focus:outline-none"
                    >
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                    </select>
                    <button
                      type="submit"
                      className="bg-primary text-primary-foreground rounded-lg px-3 py-1.5 text-xs font-semibold hover:opacity-90"
                    >
                      Add
                    </button>
                  </div>
                </>
              )}
            </form>

            {/* To-do checklist: open first, done in a collapsed group */}
            <div className="flex-1 space-y-2 overflow-y-auto pr-1">
              {openTodos.length === 0 && (
                <div className="flex h-24 flex-col items-center justify-center text-center text-slate-500">
                  <p className="text-xs">
                    {doneTodosCount === 0
                      ? 'Nothing to do. Add one above.'
                      : 'All done.'}
                  </p>
                </div>
              )}
              {doneTodosCount > 0 && (
                <div className="flex items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setDoneTodosOpen((open) => !open)}
                    aria-expanded={doneTodosOpen}
                    className="flex items-center gap-1 text-[11px] font-bold tracking-wider text-slate-500 uppercase hover:text-white"
                  >
                    <ChevronDown
                      className={cn(
                        'h-3.5 w-3.5 transition-transform',
                        !doneTodosOpen && '-rotate-90'
                      )}
                    />
                    {DONE_TODOS_LABEL} ({doneTodosCount})
                  </button>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={clearCompletedTodos}
                      disabled={clearingTodos}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-800 px-2 py-0.5 text-[11px] font-semibold text-slate-400 transition-colors hover:bg-slate-800 hover:text-white disabled:opacity-50"
                    >
                      {clearingTodos ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Trash2 className="h-3 w-3" />
                      )}
                      {CLEAR_COMPLETED_LABEL}
                    </button>
                  )}
                </div>
              )}
              {[...openTodos, ...(doneTodosOpen ? doneTodos : [])].map(
                (todo) => (
                  <div
                    key={todo.id}
                    className={cn(
                      'group flex items-start justify-between gap-3 rounded-lg border bg-slate-950/40 p-2.5 transition-colors hover:bg-slate-950/80',
                      todo.completed
                        ? 'border-slate-800 opacity-60'
                        : 'border-slate-800/80'
                    )}
                  >
                    <button
                      onClick={() => toggleTodo(todo)}
                      className="flex shrink-0 items-start pt-0.5 text-slate-400 hover:text-white"
                    >
                      {todo.completed ? (
                        <CheckCircle className="h-4 w-4 text-emerald-400" />
                      ) : (
                        <Circle className="h-4 w-4" />
                      )}
                    </button>

                    <div className="min-w-0 flex-1">
                      <p
                        title={todo.title}
                        className={cn(
                          'line-clamp-2 text-xs leading-normal font-semibold break-words text-white',
                          todo.completed &&
                            'font-normal text-slate-500 line-through'
                        )}
                      >
                        {todo.title}
                      </p>
                      {(todo.due_date ||
                        todo.contact?.name ||
                        todo.property?.title) && (
                        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500">
                          {todo.due_date && (
                            <span>
                              {new Date(todo.due_date).toLocaleString('en-IN', {
                                day: 'numeric',
                                month: 'short',
                                hour: 'numeric',
                                minute: '2-digit',
                                hour12: true,
                              })}
                            </span>
                          )}
                          {todo.contact_id && todo.contact?.name && (
                            <Link
                              href={`/contacts?contactId=${todo.contact_id}`}
                              className="inline-flex max-w-full items-center gap-1 truncate transition-colors hover:text-white"
                              title="Open contact"
                            >
                              <User className="h-2.5 w-2.5 shrink-0" />
                              {todo.contact.name}
                            </Link>
                          )}
                          {todo.property_id && todo.property?.title && (
                            <Link
                              href={`/inventory?propertyId=${todo.property_id}`}
                              className="inline-flex max-w-full items-center gap-1 truncate transition-colors hover:text-white"
                              title="Open property"
                            >
                              <Home className="h-2.5 w-2.5 shrink-0" />
                              {todo.property.title}
                            </Link>
                          )}
                        </p>
                      )}
                      {todo.description && (
                        <p
                          className={cn(
                            'mt-1 line-clamp-2 text-[11px] leading-relaxed break-words text-slate-400 transition-all duration-300 group-hover:line-clamp-none',
                            todo.completed && 'text-slate-650 line-through'
                          )}
                        >
                          {todo.description}
                        </p>
                      )}
                      <span className="mt-1 flex flex-wrap items-center gap-1">
                        {overdueTodoIds.has(todo.id) && (
                          <span className="inline-block rounded border border-rose-500/30 bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-bold text-rose-400">
                            {OVERDUE_TODO_LABEL}
                          </span>
                        )}
                        {todo.priority && !todo.completed && (
                          <span
                            className={cn(
                              'inline-block rounded px-1.5 py-0.5 text-[10px] font-bold',
                              todo.priority === 'high'
                                ? 'border border-rose-500/20 bg-rose-500/10 text-rose-400'
                                : todo.priority === 'medium'
                                  ? 'border border-amber-500/20 bg-amber-500/10 text-amber-400'
                                  : 'bg-slate-800 text-slate-400'
                            )}
                          >
                            {TODO_PRIORITY_LABELS[todo.priority]}
                          </span>
                        )}
                        {todo.deal_id && (
                          <Link
                            href={dealDateHref(todo.deal_id)}
                            className={cn(
                              'inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-bold',
                              DEAL_DATE_META.chip
                            )}
                            title="Open the deal this task belongs to"
                          >
                            <Briefcase className="h-2.5 w-2.5" />
                            {DEAL_TASK_LABEL}
                          </Link>
                        )}
                      </span>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5 opacity-70 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                      {todo.contact_id && (
                        <button
                          onClick={() => openContactChat(todo.contact_id!)}
                          className="p-0.5 text-slate-500 transition-colors hover:text-emerald-400"
                          title={`Check with ${todo.contact?.name?.trim().split(/\s+/)[0] || 'contact'} on WhatsApp`}
                          aria-label="Open chat"
                        >
                          <MessageSquare className="h-3.5 w-3.5" />
                        </button>
                      )}
                      <button
                        onClick={() => openEditTodoModal(todo)}
                        className="p-0.5 text-slate-500 transition-colors hover:text-white"
                        title="Edit task"
                        aria-label="Edit task"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        onClick={() => deleteTodo(todo)}
                        className="hover:text-rose-450 p-0.5 text-slate-500 transition-colors"
                        title="Delete task"
                        aria-label="Delete task"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )
              )}
              {doneTodosOpen && doneTodosQuery.hasNextPage && (
                <button
                  type="button"
                  onClick={() => void doneTodosQuery.fetchNextPage()}
                  disabled={doneTodosQuery.isFetchingNextPage}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-slate-800 px-2 py-1.5 text-[11px] font-semibold text-slate-400 transition-colors hover:bg-slate-800 hover:text-white disabled:opacity-50"
                >
                  {doneTodosQuery.isFetchingNextPage && (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  )}
                  Show more done to-dos
                </button>
              )}
            </div>
          </div>
        </div>

        {/* ── Appointment Edit/Create Dialog Modal Overlay ────────────────── */}
        {isApptModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-950/80 p-4 backdrop-blur-sm">
            <div className="my-auto max-h-[calc(100vh-2rem)] w-full max-w-lg overflow-y-auto rounded-xl border border-slate-800 bg-slate-900 p-6 shadow-2xl">
              {/* Modal Header */}
              <div className="mb-4 flex items-center justify-between border-b border-slate-800 pb-3">
                <h3 className="flex items-center gap-2 text-lg font-bold text-white">
                  <CalendarDays className="text-primary h-5 w-5" />
                  {selectedAppt ? 'Edit Schedule' : 'Schedule Appointment'}
                </h3>
                <button
                  onClick={() => setIsApptModalOpen(false)}
                  className="text-slate-400 hover:text-white"
                  aria-label="Close modal"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {selectedResponse && (
                <div
                  className={cn(
                    'mb-4 flex items-center gap-2 rounded-lg border px-3 py-2 text-xs',
                    selectedResponse.kind === 'reschedule_requested'
                      ? 'border-amber-600/40 bg-amber-950/30 text-amber-300'
                      : 'border-emerald-600/40 bg-emerald-950/30 text-emerald-300'
                  )}
                >
                  {selectedResponse.kind === 'reschedule_requested' ? (
                    <RefreshCcw className="h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <CheckCircle className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span>{clientResponseNotice(selectedResponse)}</span>
                </div>
              )}

              {/* Modal Form */}
              <form onSubmit={saveAppointment} className="space-y-4">
                <div>
                  <label className="mb-1 block text-xs font-bold tracking-wider text-slate-400 uppercase">
                    Visit / Title *
                  </label>
                  <ClearableInput
                    type="text"
                    required
                    placeholder="e.g. Site Visit - JP Nagar Plot"
                    value={apptTitle}
                    onChange={(e) => setApptTitle(e.target.value)}
                    className="focus:border-primary w-full rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-white focus:outline-none"
                  />
                </div>

                {/* Event type chips */}
                <div>
                  <label className="mb-1.5 block text-xs font-bold tracking-wider text-slate-400 uppercase">
                    Activity Type
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {EVENT_TYPE_KEYS.map((key) => {
                      const meta = EVENT_TYPES[key];
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => setApptEventType(key)}
                          className={cn(
                            'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors',
                            apptEventType === key
                              ? meta.chip
                              : 'border-slate-800 text-slate-500 hover:text-white'
                          )}
                        >
                          <meta.icon className="h-3 w-3" />
                          {meta.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex items-start justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950 px-3 py-2.5">
                  <div className="space-y-0.5">
                    <label
                      htmlFor="appt-remind-creator"
                      className="block text-xs font-bold tracking-wider text-slate-400 uppercase"
                    >
                      {selectedAppt && selectedAppt.user_id !== user?.id
                        ? 'Remind the creator'
                        : 'Remind me'}
                    </label>
                    <p className="text-[11px] text-slate-500">
                      WhatsApp brief before the event and a line in the morning
                      digest, as well as the person it is assigned to.
                    </p>
                  </div>
                  <Switch
                    id="appt-remind-creator"
                    checked={apptRemindCreator}
                    onCheckedChange={setApptRemindCreator}
                  />
                </div>

                {members.length > 1 && (
                  <div>
                    <label className="mb-1 block text-xs font-bold tracking-wider text-slate-400 uppercase">
                      Assign To
                    </label>
                    <select
                      value={apptAssignedTo}
                      onChange={(e) => setApptAssignedTo(e.target.value)}
                      className="focus:border-primary w-full rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-white focus:outline-none"
                    >
                      {members.map((m) => (
                        <option key={m.user_id} value={m.user_id}>
                          {m.full_name}
                          {m.user_id === user?.id ? ' (me)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="mb-1 block text-xs font-bold tracking-wider text-slate-400 uppercase">
                      Link Contacts (buyer, agent…)
                    </label>
                    <SearchableContactMultiSelect
                      previewable
                      contacts={contacts}
                      value={apptContactIds}
                      onChange={handleApptContactsChange}
                      placeholder={
                        pickersQuery.isLoading
                          ? 'Loading contacts…'
                          : 'Search contacts...'
                      }
                      disabled={pickersQuery.isLoading}
                    />
                    <p className="mt-1 text-[11px] font-medium text-slate-500">
                      {apptEventType === 'call'
                        ? 'Calls stay internal — only you get the reminder, linked contacts are not messaged.'
                        : 'Reminders go to every linked contact — 7 AM on the day & 1 hour before.'}
                    </p>
                    {selectedAppt && apptContactIds.length > 0 && (
                      <div className="mt-2">
                        <label className="mb-1 block text-[11px] font-bold tracking-wider text-slate-500 uppercase">
                          WhatsApp after saving
                        </label>
                        <select
                          value={apptNotificationScope}
                          onChange={(e) =>
                            setApptNotificationScope(
                              e.target.value as 'none' | 'new' | 'all'
                            )
                          }
                          className="focus:border-primary w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-2 text-xs text-white focus:outline-none"
                        >
                          <option value="new">
                            Inform newly added participants
                          </option>
                          <option value="all">
                            Send updated details to everyone
                          </option>
                          <option value="none">Do not send a message</option>
                        </select>
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-bold tracking-wider text-slate-400 uppercase">
                      Link Property Listing
                    </label>
                    <SearchablePropertySelect
                      properties={properties}
                      value={apptPropertyId || null}
                      onChange={handleApptPropertyChange}
                      placeholder={
                        pickersQuery.isLoading
                          ? 'Loading properties…'
                          : 'Search by title or ID...'
                      }
                      disabled={pickersQuery.isLoading}
                    />
                  </div>
                </div>

                {selectedAppt && (
                  <EventDealLink
                    key={selectedAppt.id}
                    event={selectedAppt}
                    contacts={contacts}
                    properties={properties}
                    canEdit={canEdit}
                    onChanged={(deal) => {
                      setSelectedAppt((current) =>
                        current
                          ? { ...current, deal, deal_id: deal?.id ?? null }
                          : current
                      );
                      void reloadCalendar();
                    }}
                    onDealCreated={() => {
                      setIsApptModalOpen(false);
                      void reloadCalendar();
                    }}
                  />
                )}

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="mb-1 block text-xs font-bold tracking-wider text-slate-400 uppercase">
                      Start Time *
                    </label>
                    <DateTimePicker
                      value={apptStartTime}
                      onChange={changeApptStart}
                      align="left"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-bold tracking-wider text-slate-400 uppercase">
                      End Time *
                    </label>
                    <DateTimePicker
                      value={apptEndTime}
                      onChange={(val) => setApptEndTime(val)}
                      align="right"
                    />
                  </div>
                  {apptTimesError && (
                    <p
                      role="alert"
                      className="col-span-2 text-xs font-medium text-red-400"
                    >
                      {apptTimesError}
                    </p>
                  )}
                </div>

                <div>
                  <label className="mb-1 block text-xs font-bold tracking-wider text-slate-400 uppercase">
                    Location / Meeting Link
                  </label>
                  <ClearableInput
                    type="text"
                    placeholder="e.g. JP Nagar 5th Phase, or Google Meet URL"
                    value={apptLocation}
                    onChange={(e) => setApptLocation(e.target.value)}
                    className="focus:border-primary w-full rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-white focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-bold tracking-wider text-slate-400 uppercase">
                    Notes / Description
                  </label>
                  <ClearableTextarea
                    placeholder="Additional details regarding the client's interests, host requirements..."
                    value={apptDesc}
                    onChange={(e) => setApptDesc(e.target.value)}
                    rows={3}
                    className="focus:border-primary w-full rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-white focus:outline-none"
                  />
                </div>

                {/* Type-specific notes: agenda before the event, minutes /
                    outcome once it exists. Post fields only show when
                    editing — there's nothing to log before it happens. */}
                {eventTypeFields(apptEventType)
                  .filter((f) => f.phase === 'pre' || !!selectedAppt)
                  .map((f) => (
                    <div key={f.key}>
                      <label className="mb-1 block text-xs font-bold tracking-wider text-slate-400 uppercase">
                        {f.label}
                        {f.phase === 'pre' ? (
                          <span className="ml-1.5 font-semibold text-slate-500 normal-case">
                            — sent in the pre-event reminder
                          </span>
                        ) : (
                          <span className="ml-1.5 font-semibold text-slate-500 normal-case">
                            — fill in after the event
                          </span>
                        )}
                      </label>
                      <ClearableTextarea
                        placeholder={f.placeholder}
                        value={apptExtras[f.key]}
                        onChange={(e) =>
                          setApptExtras((prev) => ({
                            ...prev,
                            [f.key]: e.target.value,
                          }))
                        }
                        rows={2}
                        className="focus:border-primary w-full rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-white focus:outline-none"
                      />
                    </div>
                  ))}

                {selectedAppt?.transcript && (
                  <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
                    <p className="flex items-center gap-1.5 text-[11px] font-bold tracking-wider text-slate-500 uppercase">
                      <AudioLines className="h-3 w-3" />
                      Logged{' '}
                      {selectedAppt.source === 'voice'
                        ? 'by voice'
                        : 'via WhatsApp'}
                    </p>
                    <p className="mt-1 text-[11px] text-slate-400 italic">
                      &ldquo;{selectedAppt.transcript}&rdquo;
                    </p>
                  </div>
                )}

                <div className="mt-2 flex items-center justify-between border-t border-slate-800 pt-4">
                  <div>
                    {selectedAppt && (
                      <button
                        type="button"
                        onClick={() => deleteAppointment()}
                        className="flex items-center gap-1 text-xs text-rose-500 hover:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Delete Visit
                      </button>
                    )}
                  </div>
                  <div className="flex gap-2">
                    {selectedAppt && (
                      <select
                        value={apptStatus}
                        onChange={(e) =>
                          setApptStatus(
                            e.target.value as
                              'scheduled' | 'completed' | 'cancelled'
                          )
                        }
                        className="focus:border-primary rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-white focus:outline-none"
                      >
                        <option value="scheduled">Scheduled</option>
                        <option value="completed">Completed</option>
                        <option value="cancelled">Cancelled</option>
                      </select>
                    )}
                    <button
                      type="submit"
                      disabled={apptSaving || Boolean(apptTimesError)}
                      className="bg-primary text-primary-foreground rounded-lg px-4 py-2 text-sm font-semibold hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {apptSaving ? 'Saving…' : 'Save Changes'}
                    </button>
                  </div>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* ── Todo Edit Dialog Modal Overlay ────────────────── */}
        {isTodoModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-950/80 p-4 backdrop-blur-sm">
            <div className="my-auto max-h-[calc(100vh-2rem)] w-full max-w-lg overflow-y-auto rounded-xl border border-slate-800 bg-slate-900 p-6 shadow-2xl">
              {/* Modal Header */}
              <div className="mb-4 flex items-center justify-between border-b border-slate-800 pb-3">
                <h3 className="flex items-center gap-2 text-lg font-bold text-white">
                  <ListTodo className="text-primary h-5 w-5" />
                  Edit Task
                </h3>
                <button
                  onClick={() => setIsTodoModalOpen(false)}
                  className="text-slate-400 hover:text-white"
                  aria-label="Close modal"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {/* Modal Form */}
              <form onSubmit={updateTodo} className="space-y-4">
                <div>
                  <label className="mb-1 block text-xs font-bold tracking-wider text-slate-400 uppercase">
                    Task Name *
                  </label>
                  <ClearableInput
                    type="text"
                    required
                    placeholder="e.g. Send the EC copy to the advocate"
                    value={editTodoTitle}
                    onChange={(e) => setEditTodoTitle(e.target.value)}
                    className="focus:border-primary w-full rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-white focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-bold tracking-wider text-slate-400 uppercase">
                    Description / Notes
                  </label>
                  <ClearableTextarea
                    placeholder="Task details..."
                    value={editTodoDesc}
                    onChange={(e) => setEditTodoDesc(e.target.value)}
                    rows={3}
                    className="focus:border-primary w-full rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-white focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="mb-1 block text-xs font-bold tracking-wider text-slate-400 uppercase">
                      Due Date
                    </label>
                    <DateTimePicker
                      value={editTodoDueDate}
                      onChange={(val) => setEditTodoDueDate(val)}
                      align="left"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-bold tracking-wider text-slate-400 uppercase">
                      Priority
                    </label>
                    <select
                      value={editTodoPriority}
                      onChange={(e) =>
                        setEditTodoPriority(
                          e.target.value as 'low' | 'medium' | 'high'
                        )
                      }
                      className="focus:border-primary w-full rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-white focus:outline-none"
                    >
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                    </select>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    id="edit-todo-completed"
                    checked={editTodoCompleted}
                    onChange={(e) => setEditTodoCompleted(e.target.checked)}
                    className="text-primary h-4 w-4 cursor-pointer rounded border-slate-700 bg-slate-950 focus:ring-0 focus:ring-offset-0"
                  />
                  <label
                    htmlFor="edit-todo-completed"
                    className="text-slate-350 cursor-pointer text-sm font-semibold select-none"
                  >
                    Mark as Completed
                  </label>
                </div>

                <div className="mt-2 flex items-center justify-between border-t border-slate-800 pt-4">
                  <div>
                    <button
                      type="button"
                      onClick={() => {
                        deleteTodo(selectedTodo!);
                        setIsTodoModalOpen(false);
                      }}
                      className="flex items-center gap-1 text-xs text-rose-500 hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Delete Task
                    </button>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setIsTodoModalOpen(false)}
                      className="hover:bg-slate-850 rounded-lg border border-slate-800 bg-slate-950 px-4 py-2 text-sm font-semibold text-slate-300 hover:text-white"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="bg-primary text-primary-foreground rounded-lg px-4 py-2 text-sm font-semibold hover:opacity-90"
                    >
                      Save Changes
                    </button>
                  </div>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
