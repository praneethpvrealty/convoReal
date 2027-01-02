// ============================================================
// Catalog of configurable notification events. Each event maps to a
// createNotification() call site (passed as `eventKey`) and carries the
// default channels used when an account hasn't overridden them in
// Settings → Notifications. "App" folds the in-app bell and mobile push
// into one user-facing switch; WhatsApp is the agent-ping channel.
//
// Defaults here MUST match the historical hardcoded behaviour of each
// call site so turning this on changes nothing until an account edits it.
// ============================================================

export interface NotificationEventDef {
  key: string;
  group: string;
  label: string;
  description: string;
  defaults: { app: boolean; whatsapp: boolean };
}

export const NOTIFICATION_EVENTS: NotificationEventDef[] = [
  {
    key: 'first_inbound_message',
    group: 'Inbox',
    label: 'New lead messages you',
    description: "The first message on a brand-new lead's thread.",
    defaults: { app: true, whatsapp: true },
  },
  {
    key: 'inbound_reply',
    group: 'Inbox',
    label: 'Contact replies',
    description: 'A reply on a thread you had already caught up on.',
    defaults: { app: true, whatsapp: false },
  },
  {
    key: 'flow_handoff',
    group: 'Inbox',
    label: 'Lead asks for an agent',
    description: 'A lead in a WhatsApp flow taps through to a human.',
    defaults: { app: true, whatsapp: true },
  },
  {
    key: 'appointment_booked',
    group: 'Calendar',
    label: 'Appointment booked',
    description: 'A lead books a slot from your calendar.',
    defaults: { app: true, whatsapp: true },
  },
  {
    key: 'appointment_reminder',
    group: 'Calendar',
    label: 'Appointment reminder',
    description: 'A heads-up shortly before an appointment starts.',
    defaults: { app: true, whatsapp: false },
  },
  {
    key: 'todo_reminder',
    group: 'Calendar',
    label: 'Timed task reminder',
    description: 'A task reaches its specified due time.',
    defaults: { app: true, whatsapp: true },
  },
  {
    key: 'appointment_overdue',
    group: 'Calendar',
    label: 'Appointment follow-up',
    description: 'A nudge to log the outcome after an appointment.',
    defaults: { app: true, whatsapp: false },
  },
  {
    key: 'daily_digest',
    group: 'Calendar',
    label: 'Daily schedule digest',
    description: 'Your appointments and to-dos for the day.',
    defaults: { app: true, whatsapp: false },
  },
  {
    key: 'teammate_update',
    group: 'Calendar',
    label: 'Teammate sends you an update',
    description:
      'A colleague dictates an update for you ("send Sharan the outcome of the site visit"). WhatsApp is on by default — an update held back until the next digest has usually gone stale.',
    defaults: { app: true, whatsapp: true },
  },
  {
    key: 'location_request',
    group: 'Showcase',
    label: 'Location reveal requested',
    description:
      'A visitor asks for the exact location of a guarded listing. WhatsApp includes Approve/Reject buttons.',
    defaults: { app: true, whatsapp: true },
  },
  {
    key: 'referred_enquiry',
    group: 'Showcase',
    label: 'Guest of a shared link enquires',
    description:
      "Someone who opened a link you shared with another contact asks for details. An agent's guest stays masked until that agent approves.",
    defaults: { app: true, whatsapp: true },
  },
  {
    key: 'document_request',
    group: 'Showcase',
    label: 'Document access requested',
    description:
      'A visitor asks for property documents. WhatsApp includes Approve/Reject buttons.',
    defaults: { app: true, whatsapp: true },
  },
  {
    key: 'showcase_gate_lead',
    group: 'Showcase',
    label: 'New lead from the showcase popup',
    description:
      'A visitor who found your showcase through search or a direct visit gives their name and number to keep viewing or to share a listing. The alert carries both. WhatsApp and push wait out your quiet hours.',
    defaults: { app: true, whatsapp: true },
  },
  {
    key: 'showcase_hot_viewer',
    group: 'Showcase',
    label: 'Hot viewer on a listing',
    description:
      'A known contact spends 2+ minutes on one listing, or comes back to it on separate days. WhatsApp and push wait out your quiet hours.',
    defaults: { app: true, whatsapp: true },
  },
  {
    key: 'showcase_viewer_response',
    group: 'Showcase',
    label: 'Viewer asks for a visit or call',
    description:
      'A buyer who spent time on a listing answers the WhatsApp check-in with "Book a visit" or "Call me back". A to-do is added either way.',
    defaults: { app: true, whatsapp: true },
  },
  {
    key: 'seller_listing_submitted',
    group: 'Inventory',
    label: 'Seller submits a property',
    description:
      'An owner or agent sends a property through WhatsApp or your website listing form, and it is waiting in Pending Review. WhatsApp and push wait out your quiet hours.',
    defaults: { app: true, whatsapp: true },
  },
  {
    key: 'portal_listing_expiry',
    group: 'Inventory',
    label: 'Portal listing expiry',
    description:
      'Missing expiry dates, renewal countdowns and overdue portal listings.',
    defaults: { app: true, whatsapp: true },
  },
];

const EVENT_BY_KEY = new Map(NOTIFICATION_EVENTS.map((e) => [e.key, e]));

export function getNotificationEvent(
  key: string
): NotificationEventDef | undefined {
  return EVENT_BY_KEY.get(key);
}
