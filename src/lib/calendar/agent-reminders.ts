// ============================================================
// Agent-facing WhatsApp reminders — the other half of the
// reminder cron. checkAndSendAppointmentReminders() (lib/
// appointments/reminder.ts) nudges the CLIENT; these nudge the
// TEAM MEMBER the event is assigned to, on their own WhatsApp:
//
//  1. Pre-event brief ~1h before: what, who (with tap-to-call
//     number), where (with a Google Maps link).
//  2. Morning digest: the member's full day, sent once per IST
//     day (deduped via agent_digest_log even across cron races).
//  3. Overdue nudge: an event that ended hours ago but was never
//     marked complete — the Engine asks instead of the manager.
//
// Sends are free-form cards via the account's own WhatsApp number;
// if the 24h service window is closed Meta rejects the send and we
// simply log it (flags stay unset for pre-event so the next tick
// can retry).
// ============================================================

import { withOwnLinks } from '@/lib/calendar/own-links';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { sendWhatsAppMessageAndPersist } from '@/lib/whatsapp/meta-api-dispatcher';
import {
  sanitizePhoneForMeta,
  isValidE164,
  phonesMatch,
} from '@/lib/whatsapp/phone-utils';
import type {
  AgendaContact,
  AgendaProperty,
} from '@/lib/calendar/agenda-format';
import { agendaPdfLinkFor, istDateOf } from '@/lib/calendar/agenda-pdf-link';
import {
  formatAgendaMessage,
  istDayWindow,
  istHourOf,
} from '@/lib/calendar/whatsapp-scheduler';
import { createNotification } from '@/lib/notifications/create';
import { recordBotTarget } from '@/lib/whatsapp/bot-message-target';
import {
  agentMessageButtonTitle,
  buildAgentMessageContactReplyId,
} from '@/lib/calendar/agent-reminder-actions';
import { resolveChannels } from '@/lib/notifications/preferences';
import { resolveQuietPeriod } from '@/lib/notifications/quiet-hours';
import { reminderMemberIds } from '@/lib/calendar/reminder-members';

const EVENT_TYPE_EMOJI: Record<string, string> = {
  site_visit: '📍',
  call: '📞',
  follow_up: '🔁',
  document: '📄',
  meeting: '🤝',
  other: '🗓',
};

function istTime(iso: string): string {
  return new Date(iso).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

function mapsLink(location: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(location)}`;
}

interface ReminderPerson {
  id: string;
  account_id: string;
  name: string | null;
  phone: string | null;
}

interface ReminderAppointment {
  id: string;
  account_id: string;
  user_id: string | null;
  assigned_to: string | null;
  remind_creator?: boolean | null;
  title: string;
  event_type: string | null;
  start_time: string;
  end_time: string;
  location: string | null;
  agenda?: string | null;
  contact_ids?: string[] | null;
  contact: ReminderPerson | null;
  property: {
    id: string;
    account_id: string;
    title: string | null;
    location: string | null;
  } | null;
  liaison?: ReminderPerson | null;
}

/** Every attendee on the event — the contact_ids parties, with the
 *  legacy single contact as fallback — for the assignee's brief. */
function attendeesOf(
  appt: ReminderAppointment,
  contactById: Map<string, ReminderPerson>
): ReminderPerson[] {
  const ids = new Set<string>(appt.contact_ids || []);
  if (appt.contact?.id) ids.add(appt.contact.id);
  return [...ids]
    .map((id) => (appt.contact?.id === id ? appt.contact : contactById.get(id)))
    .filter((c): c is ReminderPerson => c?.account_id === appt.account_id);
}

const memberKey = (accountId: string, userId: string) =>
  `${accountId}:${userId}`;

/** Keyed by account as well as person: an event or to-do can still name
 *  somebody who has left the workspace it belongs to (ACC-037). */
async function loadAssigneePhones(
  userIds: string[]
): Promise<Map<string, { phone: string; full_name: string | null }>> {
  const map = new Map<string, { phone: string; full_name: string | null }>();
  if (userIds.length === 0) return map;
  const { data: profiles } = await supabaseAdmin()
    .from('profiles')
    .select('user_id, account_id, phone, full_name')
    .in('user_id', userIds);
  for (const p of profiles || []) {
    if (!p.phone) continue;
    const sanitized = sanitizePhoneForMeta(p.phone);
    if (!isValidE164(sanitized)) continue;
    map.set(memberKey(p.account_id, p.user_id), {
      phone: p.phone,
      full_name: p.full_name,
    });
  }
  return map;
}

/** ~1 hour before start: brief the assignee with everything they need
 *  to walk in prepared. Marked sent only on success so transient
 *  failures retry on the next cron tick. */
export async function sendAgentEventReminders(
  now: Date = new Date()
): Promise<void> {
  const admin = supabaseAdmin();
  const windowEnd = new Date(now.getTime() + 60 * 60 * 1000);

  const { data: appointments, error } = await admin
    .from('appointments')
    .select(
      'id, account_id, user_id, assigned_to, remind_creator, title, event_type, start_time, end_time, location, agenda, contact_ids, contact:contacts(id, account_id, name, phone), property:properties(id, account_id, title, location), liaison:liaisons(id, account_id, name, phone)'
    )
    .eq('status', 'scheduled')
    .eq('agent_reminder_sent', false)
    .gt('start_time', now.toISOString())
    .lte('start_time', windowEnd.toISOString());

  if (error) {
    console.error('[Agent Reminder] fetch failed:', error);
    return;
  }
  if (!appointments || appointments.length === 0) return;

  const rows = (appointments as unknown as ReminderAppointment[]).map(
    withOwnLinks
  );
  const assignees = await loadAssigneePhones([
    ...new Set(rows.flatMap((a) => reminderMemberIds(a))),
  ]);

  // Attendees beyond the primary contact (multi-contact events) need
  // their own lookup — the join above only covers contact_id.
  const extraContactIds = [
    ...new Set(
      rows.flatMap((a) =>
        (a.contact_ids || []).filter((id) => id !== a.contact?.id)
      )
    ),
  ];
  const contactById = new Map<string, ReminderPerson>();
  if (extraContactIds.length > 0) {
    const { data: extraContacts } = await admin
      .from('contacts')
      .select('id, account_id, name, phone')
      .in('id', extraContactIds);
    for (const c of extraContacts || []) contactById.set(c.id, c);
  }

  for (const appt of rows) {
    const emoji = EVENT_TYPE_EMOJI[appt.event_type || 'other'] || '🗓';
    const attendees = attendeesOf(appt, contactById);
    for (const assigneeId of reminderMemberIds(appt)) {
      const assignee = assignees.get(memberKey(appt.account_id, assigneeId));
      if (!assignee) continue;
      const canMessageContacts =
        assigneeId === (appt.assigned_to || appt.user_id);
      const messageableContacts = attendees.filter(
        (contact) =>
          canMessageContacts &&
          !!contact.phone &&
          isValidE164(sanitizePhoneForMeta(contact.phone)) &&
          !phonesMatch(contact.phone, assignee.phone)
      );
      const lines = [
        `⏰ *Coming up at ${istTime(appt.start_time)}*`,
        `${emoji} ${appt.title}`,
        ...attendees.map(
          (c) => `👤 ${c.name || 'Contact'}${c.phone ? ` — ${c.phone}` : ''}`
        ),
        appt.liaison
          ? `⚖️ ${appt.liaison.name || 'Liaison'}${appt.liaison.phone ? ` — ${appt.liaison.phone}` : ''}`
          : null,
        appt.property?.title ? `🏠 ${appt.property.title}` : null,
        appt.location
          ? `📌 ${appt.location}\n🗺 ${mapsLink(appt.location)}`
          : null,
        appt.agenda ? `📋 *Agenda:* ${appt.agenda}` : null,
        '',
        messageableContacts.length > 0
          ? '_Use the action below to send an approved Utility reminder through ConvoReal. Delivery and replies will be tracked._'
          : null,
        '_Reply to this message once it is done — or *today* for your full schedule._',
      ].filter((l): l is string => l !== null);

      const body = lines.join('\n');
      const quiet = await resolveQuietPeriod(appt.account_id, 'agent', now);
      const common = {
        accountId: appt.account_id,
        userId: assigneeId,
        toPhone: assignee.phone,
        senderType: 'bot' as const,
      };
      const result = quiet.isQuiet
        ? null
        : messageableContacts.length === 0
          ? await sendWhatsAppMessageAndPersist({
              ...common,
              kind: 'text',
              text: body,
            })
          : messageableContacts.length <= 3
            ? await sendWhatsAppMessageAndPersist({
                ...common,
                kind: 'interactive',
                interactiveType: 'buttons',
                interactiveBody: body,
                interactiveButtons: messageableContacts.map((contact) => ({
                  id: buildAgentMessageContactReplyId(appt.id, contact.id),
                  title: agentMessageButtonTitle(contact.name),
                })),
              })
            : await sendWhatsAppMessageAndPersist({
                ...common,
                kind: 'interactive',
                interactiveType: 'list',
                interactiveBody: body,
                interactiveButtonLabel: 'Message a contact',
                interactiveSections: [
                  {
                    title: 'Appointment contacts',
                    rows: messageableContacts.slice(0, 10).map((contact) => ({
                      id: buildAgentMessageContactReplyId(appt.id, contact.id),
                      title: agentMessageButtonTitle(contact.name),
                      description: contact.phone || undefined,
                    })),
                  },
                ],
              });

      if (result && !result.success) {
        // Expected whenever the assignee hasn't messaged the bot in 24h: this
        // is free-form text, so Meta rejects it outside the service window.
        // An event booked days ahead reaches its reminder with the window
        // long closed, which is the common case rather than the edge one.
        console.warn(
          `[Agent Reminder] WhatsApp send failed for appt ${appt.id}:`,
          result.error
        );
      } else if (result?.success) {
        // Makes the card answerable. Without this a quote-reply on it
        // resolved to no target at all, so "This is already done" fell
        // through to the intake classifier and came back "I couldn't tell
        // what that was" — while the event it named stayed scheduled.
        await recordBotTarget({
          accountId: appt.account_id,
          waMessageId: result.whatsappMessageId,
          entityType: 'appointment',
          entityId: appt.id,
          client: admin,
        });
      }

      // In-app and push have no service window, so they are NOT gated on the
      // WhatsApp send — gating them meant a closed window silently cost the
      // assignee every channel at once, and the retry it bought could only
      // fail again for the same reason. One attempt per recipient, then the
      // event is marked, exactly as sendOverdueNudges does.
      const quietChannels = quiet.isQuiet
        ? {
            ...(await resolveChannels(appt.account_id, 'appointment_reminder')),
            whatsapp: true,
          }
        : undefined;
      await createNotification({
        accountId: appt.account_id,
        userId: assigneeId as string,
        type: 'appointment_reminder',
        eventKey: 'appointment_reminder',
        title: `Coming up at ${istTime(appt.start_time)}`,
        body: `${emoji} ${appt.title}${appt.location ? `\n📌 ${appt.location}` : ''}`,
        entityType: 'appointment',
        entityId: appt.id,
        link: '/calendar',
        whatsappText: body,
        channels: quietChannels,
        quietAudience: 'agent',
      });
    }
    await admin
      .from('appointments')
      .update({ agent_reminder_sent: true })
      .eq('id', appt.id)
      .eq('account_id', appt.account_id);
  }
}

/** Morning digest, once per member per IST day, sent during the
 *  morning window. The agent_digest_log unique constraint is the
 *  claim — whoever inserts first sends; racing cron ticks skip. */
export async function sendDailyScheduleDigests(
  now: Date = new Date()
): Promise<void> {
  const admin = supabaseAdmin();

  const istHour = istHourOf(now);
  if (istHour < 7 || istHour >= 11) return;

  const { startIso, endIso, label } = istDayWindow(now);

  const { data: appointments, error } = await admin
    .from('appointments')
    .select(
      'id, account_id, user_id, assigned_to, remind_creator, title, event_type, start_time, location, status, contact:contacts(id, account_id, name, phone), property:properties(id, account_id, title, property_code)'
    )
    .eq('status', 'scheduled')
    .gte('start_time', startIso)
    .lt('start_time', endIso)
    .order('start_time', { ascending: true });

  if (error) {
    console.error('[Daily Digest] fetch failed:', error);
    return;
  }

  const { data: todos } = await admin
    .from('todos')
    // Dated only, unlike the on-demand "today" reply: this one is pushed
    // every morning, so an undated backlog would repeat in full daily.
    // No lower bound: a still-open todo overdue from an earlier day
    // belongs on today's agenda too, not just the ones due today.
    .select(
      'account_id, user_id, assigned_to, title, priority, due_date, contact:contacts(id, account_id, name, phone), property:properties(id, account_id, title, property_code)'
    )
    .eq('completed', false)
    .not('due_date', 'is', null)
    .lt('due_date', endIso);

  if (
    (!appointments || appointments.length === 0) &&
    (!todos || todos.length === 0)
  )
    return;

  type DigestEvent = (typeof appointments)[number];
  type DigestTodo = NonNullable<typeof todos>[number];

  const byAccountUser = new Map<
    string,
    {
      accountId: string;
      userId: string;
      events: DigestEvent[];
      todos: DigestTodo[];
    }
  >();
  const bucket = (accountId: string, userId: string) => {
    const key = memberKey(accountId, userId);
    let entry = byAccountUser.get(key);
    if (!entry) {
      entry = { accountId, userId, events: [], todos: [] };
      byAccountUser.set(key, entry);
    }
    return entry;
  };

  for (const appt of appointments.map(withOwnLinks)) {
    for (const uid of reminderMemberIds(appt)) {
      bucket(appt.account_id as string, uid).events.push(appt);
    }
  }
  for (const todo of (todos || []).map(withOwnLinks)) {
    const uid = (todo.assigned_to || todo.user_id) as string | null;
    if (uid) bucket(todo.account_id as string, uid).todos.push(todo);
  }

  const assignees = await loadAssigneePhones([
    ...new Set([...byAccountUser.values()].map((b) => b.userId)),
  ]);
  const digestDate = startIso.substring(0, 10);

  for (const entry of byAccountUser.values()) {
    const assignee = assignees.get(memberKey(entry.accountId, entry.userId));
    if (!assignee) continue;

    const { error: claimErr } = await admin.from('agent_digest_log').insert({
      account_id: entry.accountId,
      user_id: entry.userId,
      digest_date: digestDate,
    });
    if (claimErr) {
      if (claimErr.code !== '23505') {
        console.error('[Daily Digest] claim failed:', claimErr);
      }
      continue;
    }

    const firstName = assignee.full_name?.trim().split(/\s+/)[0];
    const text =
      `☀️ *Good morning${firstName ? `, ${firstName}` : ''}!*\n\n` +
      formatAgendaMessage(
        label,
        entry.events.map((e) => ({
          title: e.title as string,
          event_type: e.event_type as string | null,
          start_time: e.start_time as string,
          location: e.location as string | null,
          status: e.status as string,
          contact: e.contact as unknown as AgendaContact | null,
          property: e.property as unknown as AgendaProperty | null,
        })),
        entry.todos.map((t) => ({
          title: t.title as string,
          priority: t.priority as string,
          due_date: (t.due_date as string | null) ?? null,
          contact: t.contact as unknown as AgendaContact | null,
          property: t.property as unknown as AgendaProperty | null,
        })),
        {
          dayStartIso: startIso,
          pdfUrl: agendaPdfLinkFor(
            {
              accountId: entry.accountId,
              userId: entry.userId,
              date: istDateOf(now),
            },
            now
          ),
        }
      );

    const quiet = await resolveQuietPeriod(entry.accountId, 'agent', now);
    const result = quiet.isQuiet
      ? null
      : await sendWhatsAppMessageAndPersist({
          accountId: entry.accountId,
          userId: entry.userId,
          toPhone: assignee.phone,
          kind: 'text',
          senderType: 'bot',
          text,
        });
    if (result && !result.success) {
      console.warn(
        `[Daily Digest] send failed for user ${entry.userId}:`,
        result.error
      );
    }

    const apptCount = entry.events.length;
    const todoCount = entry.todos.length;
    const quietChannels = quiet.isQuiet
      ? {
          ...(await resolveChannels(entry.accountId, 'daily_digest')),
          whatsapp: true,
        }
      : undefined;
    await createNotification({
      accountId: entry.accountId,
      userId: entry.userId,
      type: 'daily_digest',
      eventKey: 'daily_digest',
      title: `☀️ Your schedule for ${label}`,
      body: `${apptCount} appointment${apptCount === 1 ? '' : 's'}${todoCount > 0 ? ` · ${todoCount} task${todoCount === 1 ? '' : 's'} due` : ''}`,
      link: '/calendar',
      whatsappText: text,
      channels: quietChannels,
      quietAudience: 'agent',
    });
  }
}

/** An event that ended >2h ago and is still "scheduled" gets one
 *  gentle accountability nudge to its assignee. */
export async function sendOverdueNudges(now: Date = new Date()): Promise<void> {
  const admin = supabaseAdmin();
  const cutoff = new Date(now.getTime() - 2 * 60 * 60 * 1000);
  const oldest = new Date(now.getTime() - 48 * 60 * 60 * 1000);

  const { data: appointments, error } = await admin
    .from('appointments')
    .select(
      'id, account_id, user_id, assigned_to, remind_creator, title, event_type, start_time, end_time, location, contact:contacts(id, account_id, name, phone), property:properties(id, account_id, title, location)'
    )
    .eq('status', 'scheduled')
    .eq('overdue_nudge_sent', false)
    .lt('end_time', cutoff.toISOString())
    .gt('end_time', oldest.toISOString());

  if (error) {
    console.error('[Overdue Nudge] fetch failed:', error);
    return;
  }
  if (!appointments || appointments.length === 0) return;

  const rows = (appointments as unknown as ReminderAppointment[]).map(
    withOwnLinks
  );
  const assignees = await loadAssigneePhones([
    ...new Set(rows.flatMap((a) => reminderMemberIds(a))),
  ]);

  for (const appt of rows) {
    // One attempt only — mark first so a send failure can't loop.
    await admin
      .from('appointments')
      .update({ overdue_nudge_sent: true })
      .eq('id', appt.id)
      .eq('account_id', appt.account_id);
    for (const assigneeId of reminderMemberIds(appt)) {
      const assignee = assignees.get(memberKey(appt.account_id, assigneeId));
      if (!assignee) continue;

      const emoji = EVENT_TYPE_EMOJI[appt.event_type || 'other'] || '🗓';
      const text = [
        `🤔 *How did it go?*`,
        `${emoji} ${appt.title}${appt.contact?.name ? ` with ${appt.contact.name}` : ''} was scheduled for ${istTime(appt.start_time)} and is still open.`,
        '',
        "_Reply to this message and tell me how it went — I'll close it off. Or say when to move it to._",
      ].join('\n');

      const quiet = await resolveQuietPeriod(appt.account_id, 'agent', now);
      const result = quiet.isQuiet
        ? null
        : await sendWhatsAppMessageAndPersist({
            accountId: appt.account_id,
            userId: assigneeId,
            toPhone: assignee.phone,
            kind: 'text',
            senderType: 'bot',
            text,
          });
      if (result && !result.success) {
        console.warn(
          `[Overdue Nudge] send failed for appt ${appt.id}:`,
          result.error
        );
      } else if (result?.success) {
        // The card that asks "how did it go?" was the one card a reply
        // could not reach: without a target row a quote-reply on it
        // resolved to nothing, so "he visited the property yesterday"
        // fell through to the intake classifier and came back "I
        // couldn't tell what that was" — while the visit it asked about
        // stayed open.
        await recordBotTarget({
          accountId: appt.account_id,
          waMessageId: result.whatsappMessageId,
          entityType: 'appointment',
          entityId: appt.id,
          client: admin,
        });
      }

      const quietChannels = quiet.isQuiet
        ? {
            ...(await resolveChannels(appt.account_id, 'appointment_overdue')),
            whatsapp: true,
          }
        : undefined;
      await createNotification({
        accountId: appt.account_id,
        userId: assigneeId as string,
        type: 'appointment_overdue',
        eventKey: 'appointment_overdue',
        title: `How did it go? ${appt.title}`,
        body: `${emoji} Scheduled for ${istTime(appt.start_time)} and still open — mark it complete or reschedule.`,
        entityType: 'appointment',
        entityId: appt.id,
        link: '/calendar',
        whatsappText: text,
        channels: quietChannels,
        quietAudience: 'agent',
      });
    }
  }
}
