// Mirror of src/lib/notifications/events.ts (the mobile app can't import
// from the web src tree). Keep the keys and defaults in sync with it —
// the backend resolves channels from the same notification_preferences
// rows regardless of which app wrote them.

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
    key: 'referred_enquiry',
    group: 'Showcase',
    label: 'Guest of a shared link enquires',
    description:
      "Someone who opened a link you shared with another contact asks for details. An agent's guest stays masked until that agent approves.",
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
