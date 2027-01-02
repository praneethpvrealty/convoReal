/**
 * Types shared with the web app, plus the mobile-only shapes.
 *
 * `Contact` and `Property` are re-exported straight from
 * src/types/index.ts via the @shared alias — they are DB row shapes,
 * and hand-copying them let columns drift: a field added on the web
 * was simply absent here, so mobile read it as undefined and wrote it
 * back as null. The web file is type-only, so this costs nothing at
 * runtime and nothing reaches the bundle.
 *
 * The rest below are mobile-only view models with no web counterpart.
 * Anything that IS a DB row shape belongs in src/types, not here.
 */

import type {
  Contact,
  ContactRequirementProfile,
  JourneyOverviewEnquiry,
  JourneyOverviewGroup,
  Property,
} from '@shared/types';

export type {
  Contact,
  ContactRequirementProfile,
  JourneyOverviewEnquiry,
  JourneyOverviewGroup,
  Property,
};

export type ConversationStatus = 'open' | 'pending' | 'closed';

export type ConversationCloseReason =
  | 'requirement_unmatched'
  | 'not_responding'
  | 'requirement_on_hold'
  | 'budget_or_location_changed'
  | 'completed_elsewhere'
  | 'enquiry_resolved'
  | 'duplicate_or_invalid'
  | 'other';

export {
  CONTACT_CLASSIFICATIONS as CLASSIFICATIONS,
  DEFAULT_CONTACT_CLASSIFICATION,
  type ContactClassification as Classification,
} from '@shared/lib/contacts/classifications';

/** Coordinates for one area of interest, resolved via Google Places.
 *  `name` matches the entry in areas_of_interest (web parity). */
export interface AreaOfInterestGeo {
  name: string;
  lat: number;
  lng: number;
}

export interface Tag {
  id: string;
  name: string;
  color?: string | null;
}

export interface ContactNote {
  id: string;
  contact_id: string;
  note_text: string;
  created_at: string;
}

export interface Conversation {
  id: string;
  account_id?: string;
  contact_id: string;
  status: ConversationStatus;
  close_reason?: ConversationCloseReason | null;
  close_note?: string | null;
  closed_at?: string | null;
  assigned_agent_id?: string | null;
  last_message_text?: string;
  last_message_at?: string;
  unread_count: number;
  is_archived: boolean;
  bot_paused_at?: string | null;
  bot_paused_until?: string | null;
  awaiting_reply?: boolean;
  last_customer_message_at?: string | null;
  contact?: Contact;
  /** Set instead of `contact` when the thread is a WhatsApp group. A
   *  conversation is about exactly one of the two — see migration 222. */
  group?: WhatsAppGroup | null;
}

export interface WhatsAppGroup {
  id: string;
  subject: string;
  status: 'pending' | 'active' | 'suspended' | 'deleted' | 'failed';
}

/** The title a thread shows, whichever kind it is. */
export function conversationTitle(
  conversation: Pick<Conversation, 'contact' | 'group'> | null | undefined
): string {
  if (conversation?.group) return conversation.group.subject;
  return (
    conversation?.contact?.name ||
    conversation?.contact?.phone ||
    'Conversation'
  );
}

export type SenderType = 'customer' | 'agent' | 'bot';
export type MessageStatus =
  'sending' | 'sent' | 'delivered' | 'read' | 'failed';

export interface Message {
  id: string;
  conversation_id: string;
  sender_type: SenderType;
  content_type:
    | 'text'
    | 'image'
    | 'document'
    | 'audio'
    | 'video'
    | 'location'
    | 'template'
    | 'interactive';
  content_text?: string;
  media_url?: string;
  /** Name of the WhatsApp template a template bubble was sent as. */
  template_name?: string | null;
  status: MessageStatus;
  created_at: string;
  error_info?: string;
  error_code?: number | null;
  retry_after?: string | null;
  /** `messages.id` of the message this one quotes, when it is a reply. */
  reply_to_message_id?: string;
  /** Meta's own wamid, once WhatsApp has accepted the message. Absent
   *  while a send is queued and on anything that failed. */
  message_id?: string | null;
  /** Internal note for the team. Never sent to WhatsApp, so it must
   *  not render as something the contact received. */
  private?: boolean | null;
  /** Engine-local pin. Nothing changes on the contact's phone: the
   *  Cloud API's pin endpoint takes group recipients only. */
  pinned_at?: string | null;
  pinned_by?: string | null;
  /** Engine-local hide. The customer's copy is NOT deleted — Meta has
   *  no revoke endpoint — so this only removes the row from our inbox. */
  deleted_at?: string | null;
  deleted_by?: string | null;
}

export type ReactionActor = 'agent' | 'customer';

export interface MessageReaction {
  id: string;
  message_id: string;
  conversation_id: string;
  actor_type: ReactionActor;
  actor_id?: string | null;
  emoji: string;
  created_at: string;
}

export interface Profile {
  account_id: string;
  account_role: string;
  /** Org-hierarchy role (migration 082) — source of truth for the
   *  manager-only capabilities, e.g. hard-deleting a contact. */
  org_role?: string | null;
  full_name?: string | null;
  /** App display language (migration 247) — set from the web header
   *  toggle; the helper UI renders in it. */
  active_ui_language?: string | null;
  /** Read-only member (migration 082): an agent who may view but never
   *  write; the API's requireWriteRole refuses them. */
  is_read_only?: boolean | null;
  account_status?: string | null;
}

// ------------------------------------------------------------------
// Inventory (properties table; list served by GET /api/properties)
// ------------------------------------------------------------------

/** A locality picked from the Google-backed autocomplete proxy. */
export interface PickedLocality {
  place_id: string;
  label: string;
  latitude: number;
  longitude: number;
}

export interface PropertiesResponse {
  data: Property[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

// ------------------------------------------------------------------
// Pipelines / deals (direct RLS-scoped reads, like the web kanban)
// ------------------------------------------------------------------

export interface Pipeline {
  id: string;
  name: string;
}

export interface PipelineStage {
  id: string;
  pipeline_id: string;
  name: string;
  position: number;
  color?: string | null;
  stage_type?: string | null;
}

export interface Deal {
  id: string;
  pipeline_id: string;
  stage_id: string;
  contact_id?: string | null;
  conversation_id?: string | null;
  property_id?: string | null;
  title: string;
  value?: number | null;
  currency?: string | null;
  status: 'open' | 'won' | 'lost';
  expected_close_date?: string | null;
  /** The day the deal actually closed, as opposed to the forecast in
   *  `expected_close_date` (migration 20260914114500). */
  actual_close_date?: string | null;
  brokerage_type?: 'percentage' | 'fixed' | null;
  brokerage_value?: number | null;
  brokerage_amount?: number | null;
  brokerage_paid_at?: string | null;
  co_broker_payout_total?: number | null;
  source_journey_item_id?: string | null;
  contact?: Contact | null;
  property?: Property | null;
  /** PostgREST aggregate: `milestones:deal_milestones(count)`. */
  milestones?: Array<{ count: number }> | null;
  lost_reason?: string | null;
  lost_note?: string | null;
}

// ------------------------------------------------------------------
// Calendar (appointments table — direct reads/inserts, like the web)
// ------------------------------------------------------------------

export type AppointmentType =
  'site_visit' | 'call' | 'follow_up' | 'document' | 'meeting' | 'other';

export interface Appointment {
  id: string;
  title: string;
  description?: string | null;
  start_time: string;
  end_time?: string | null;
  location?: string | null;
  status: 'scheduled' | 'completed' | 'cancelled';
  event_type: AppointmentType;
  contact_id?: string | null;
  contact_ids?: string[] | null;
  property_id?: string | null;
  user_id?: string | null;
  remind_creator?: boolean | null;
  /** Type-specific notes (migration 128). `agenda` is filled while
   *  planning and rides along on the pre-event brief; `minutes` and
   *  `outcome` are logged after the event. Which of the three apply
   *  depends on event_type — see lib/event-fields. */
  agenda?: string | null;
  minutes?: string | null;
  outcome?: string | null;
  archived_at?: string | null;
  reschedule_requested_at?: string | null;
  client_confirmed_at?: string | null;
  contact?: Contact | null;
  property?: { id: string; title: string; location?: string | null } | null;
  deal_id?: string | null;
  deal?: { id: string; title: string } | null;
}

// ------------------------------------------------------------------
// Broadcasts (user_id-scoped RLS — you see campaigns YOU created)
// ------------------------------------------------------------------

export type BroadcastStatus =
  'draft' | 'scheduled' | 'sending' | 'sent' | 'failed';

export interface Broadcast {
  id: string;
  name: string;
  template_name?: string | null;
  status: BroadcastStatus;
  scheduled_at?: string | null;
  total_recipients: number;
  sent_count: number;
  delivered_count: number;
  read_count: number;
  replied_count: number;
  failed_count: number;
  created_at: string;
}

export interface BroadcastRecipient {
  id: string;
  created_at: string;
  status:
    | 'pending'
    | 'sent'
    | 'delivered'
    | 'read'
    | 'replied'
    | 'failed'
    | 'rate_limited';
  error_message?: string | null;
  personal_sent_at?: string | null;
  contact?: Contact | null;
}

// ------------------------------------------------------------------
// Automations & Flows (user_id-scoped; toggled via API routes)
// ------------------------------------------------------------------

export interface AutomationRow {
  id: string;
  name: string;
  description?: string | null;
  trigger_type: string;
  trigger_config?: Record<string, unknown> | null;
  is_active: boolean;
  execution_count?: number | null;
  last_executed_at?: string | null;
}

export interface FlowRow {
  id: string;
  name: string;
  description?: string | null;
  status: 'draft' | 'active' | 'archived';
  trigger_type?: string | null;
  execution_count?: number | null;
}

// ------------------------------------------------------------------
// Journey (account-scoped; read-only list on mobile)
// ------------------------------------------------------------------

export interface JourneyStage {
  id: string;
  name: string;
  color?: string | null;
  position: number;
  pipeline_stage_id?: string | null;
}

export type JourneyItemSource =
  'manual' | 'whatsapp_share' | 'chat_import' | 'inquiry_import';

export interface JourneyItem {
  id: string;
  contact_id: string;
  property_id: string;
  stage_id: string;
  status: 'active' | 'dropped';
  source?: JourneyItemSource;
  drop_reason?: string | null;
  hidden: boolean;
  lead_interest?: 'interested' | 'shortlisted' | null;
  lead_interest_at?: string | null;
  created_at?: string;
  updated_at?: string;
  contact?: Contact | null;
  property?: {
    id: string;
    title: string;
    property_code?: string | null;
    location?: string | null;
  } | null;
  deal?: { id: string } | { id: string }[] | null;
}

export interface JourneyOverviewState {
  subject_id: string;
  lifecycle_status: 'active' | 'completed' | 'paused' | 'not_proceeding';
  closure_reason?: string | null;
  closed_at?: string | null;
  archived_at?: string | null;
  sort_order: number;
}

export interface JourneyStageNote {
  id: string;
  item_id: string;
  stage_id: string | null;
  stage_name: string;
  stage_color?: string | null;
  note: string;
  created_by_name?: string | null;
  created_at: string;
}

// ------------------------------------------------------------------
// WhatsApp templates (message_templates, status APPROVED)
// ------------------------------------------------------------------

export interface MessageTemplate {
  id: string;
  name: string;
  language: string;
  category?: string | null;
  header_type?: 'text' | 'image' | 'video' | 'document' | null;
  header_content?: string | null;
  body_text: string;
  footer_text?: string | null;
  buttons?: { type: string; text: string }[] | null;
  status: string;
}

// ------------------------------------------------------------------
// Showcase Pulse (showcase_events; read-only on mobile)
// ------------------------------------------------------------------

export type ShowcaseEventType =
  | 'open'
  | 'view_property'
  | 'map_click'
  | 'gallery'
  | 'search'
  | 'shortlist'
  | 'whatsapp_click';

export interface ShowcaseEvent {
  id: string;
  contact_id: string | null;
  property_id: string | null;
  session_key: string;
  share_id?: string | null;
  via_contact_id?: string | null;
  event_type: ShowcaseEventType;
  metadata: { duration_ms?: number; query?: string } & Record<string, unknown>;
  created_at: string;
}
