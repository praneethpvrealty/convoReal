import type { AccountRole, OrgRole } from '@/lib/auth/roles';
import type { LanguageCode } from '@/lib/languages';
import type { ShowcaseStyle } from '@/lib/showcase/style';

export interface Profile {
  id: string;
  user_id: string;
  full_name: string;
  email: string;
  phone?: string;
  avatar_url?: string;
  /**
   * Legacy free-form role column from migration 001. Never read
   * by the app since 017_account_sharing.sql introduced the typed
   * `account_role` enum. Flagged for removal in a later cleanup
   * migration — kept on the type so existing destructures don't
   * break.
   */
  role: string;
  /**
   * Opted-in beta feature keys for this account. The column survives
   * for future beta gates; no current feature reads it (Flows was
   * the last user and went to soft-GA in PR #134). Defaults to `[]`
   * for every profile; toggled per-account via a direct UPDATE on
   * the `profiles` row.
   */
  beta_features?: string[];
  /**
   * Account this profile is a member of. Added by
   * `017_account_sharing.sql`; NOT NULL in the DB post-backfill.
   * Optional on the type only because older serialised payloads
   * (cached client state, test fixtures) may not have it yet.
   */
  account_id?: string;
  /**
   * Caller's role within their account. Source of truth for every
   * role-gated UI / API check — call `hasMinRole` from
   * `@/lib/auth/roles` rather than comparing this string directly.
   */
  account_role?: AccountRole;
  /**
   * Org-hierarchy role (migration 082_org_hierarchy.sql) — source of
   * truth going forward. `account_role` above is kept in sync by a DB
   * trigger for as-yet-unmigrated readers, but new code should prefer
   * this field and `hasMinOrgRole` from `@/lib/auth/roles`.
   */
  org_role?: OrgRole;
  /** Team this profile belongs to. Null for Org Managers and for any
   *  account still in Solo Mode (no teams created yet). */
  team_id?: string | null;
  /** Former 'viewer' role folds into org_agent + this flag. */
  is_read_only?: boolean;
  /** Locality keywords this agent covers, for routing rule 3. */
  coverage_areas?: string[] | null;
  /** Toggled by the agent themselves or their leader — used by the
   *  routing engine's round-robin rule to skip unavailable agents. */
  is_available?: boolean;
  showcase_style?: ShowcaseStyle | null;
  showcase_3d_enabled?: boolean | null;
  created_at: string;
}

// ============================================================
// Account-sharing entities (017_account_sharing.sql)
// ============================================================

export interface Account {
  id: string;
  name: string;
  /** auth.users.id of the immutable owner. */
  owner_user_id: string;
  /** Outbound language used when the recipient's own is unknown
   *  (migration 246). Defaults to English. */
  default_language?: LanguageCode;
  created_at: string;
  updated_at: string;
}

/**
 * Hydrated member row for the Settings → Members tab. Combines
 * the profile and its account_role for a single member of the
 * caller's account. Sensitive fields (email) are populated only
 * when the caller has admin+ — agents and viewers see name +
 * avatar + role only.
 */
export interface AccountMember {
  user_id: string;
  /** profiles.id — what deals.assigned_to references (CAL-008). */
  profile_id?: string;
  full_name: string;
  email: string | null;
  avatar_url: string | null;
  role: AccountRole;
  joined_at: string;
  /** Org-hierarchy role (migration 082) — source of truth going forward. */
  org_role?: OrgRole;
  team_id?: string | null;
}

/**
 * Outstanding invite link row. `token_hash` is intentionally
 * absent — it lives only in the DB and on the server. The
 * plaintext token is returned once at creation time and surfaced
 * via the invite URL; never re-emitted.
 */
export interface AccountInvitation {
  id: string;
  account_id: string;
  /** Roles offered via invite — owner is never offered. */
  role: Exclude<AccountRole, 'owner'>;
  created_by_user_id: string | null;
  label: string | null;
  created_at: string;
  expires_at: string;
  accepted_at: string | null;
  accepted_by_user_id: string | null;
}

/** Coordinates for one area of interest, resolved via Google Places
 *  (migration 126). `name` matches the entry in areas_of_interest. */
export interface AreaOfInterestGeo {
  name: string;
  lat: number;
  lng: number;
}

export interface ContactRequirementProfile {
  id: string;
  title: string;
  raw_text: string;
  source: 'personal_whatsapp' | 'manual';
  active: boolean;
  property_types: string[];
  property_categories: string[];
  bhk_min: number | null;
  bhk_max: number | null;
  budget_min: number | null;
  budget_max: number | null;
  land_area_min_sqft: number | null;
  land_area_max_sqft: number | null;
  areas: string[];
  excluded_areas: string[];
  projects: string[];
  min_roi: number | null;
  requires_tenanted?: boolean;
  facing?: string[];
  towers?: string[];
  floor_min?: number | null;
  floor_max?: number | null;
  listing_types: string[];
  created_at: string;
  updated_at: string;
}

export interface Contact {
  id: string;
  user_id: string;
  /** Null for records that only ever had an email — company/developer
   *  contacts imported from a mailbox. Every WhatsApp path must skip
   *  them rather than assume a number (migration 253). */
  phone: string | null;
  secondary_phones?: string[];
  /** Set once an agent has chosen which of the contact's numbers is on
   *  WhatsApp (migration 20260921103000). The chosen number is the
   *  primary; while this is null and there is more than one number, the
   *  WhatsApp action asks. */
  whatsapp_phone_confirmed_at?: string | null;
  name?: string | null;
  /** Client-facing honorific. Explicitly selected; never inferred from a name. */
  salutation?: string | null;
  /** Second name (surname) — with `name` forms the per-account unique
   *  full name (migration 166). Never included in outbound messages,
   *  which address the contact by `name` alone. */
  second_name?: string | null;
  /** Name Tag — short internal qualifier shown after the name in the Engine
   *  (e.g. "Bank DSA"). Never included in outbound messages, which use
   *  `name` only (migration 122). */
  name_tag?: string | null;
  /** Language this contact reads (migration 246). Null means unknown —
   *  the send path falls back to the account default, so null and 'en'
   *  are deliberately different: 'en' is a choice an agent made. */
  preferred_language?: string | null;
  email?: string | null;
  company?: string | null;
  classification?: string;
  avatar_url?: string | null;
  min_budget?: number | null;
  max_budget?: number | null;
  no_budget?: boolean | null;
  areas_of_interest?: string[] | null;
  /** Coordinates for Google-picked areas_of_interest entries (migration 126);
   *  proximity matching falls back to the static locality table otherwise. */
  areas_of_interest_geo?: AreaOfInterestGeo[] | null;
  /** Agent-entered named projects/societies the contact wants
   *  (migration 193). Explicit twin of the AI-extracted pref_projects;
   *  src/lib/matching.ts matches the union of both. */
  projects_of_interest?: string[] | null;
  /** When true, only listings in projects_of_interest/pref_projects can
   *  match this contact (migration 193) — everything else is excluded
   *  regardless of type, area or budget fit. */
  strict_project_match?: boolean | null;
  property_interests?: string[] | null;
  /** Agent bookmark (migration 203) — drives the Favourites tab on the
   *  Contacts page. Uncapped, and independent of `status`. */
  is_favorite?: boolean;
  /** Carried only to attribute a re-share hop (migration 215) — a
   *  co-broker's downstream party, not a lead of this account. Kept out
   *  of the contacts list and broadcast audiences, and unreachable by
   *  outbound except the consent-chain sends that created them. */
  chain_only?: boolean;
  status?: string;
  lead_temp?: string | null;
  /** How announcements/reminders reach this contact; null = no stated
   *  preference, the sender's default applies. */
  preferred_update_channel?: string | null;
  dob?: string | null;
  feedback_status?: string;
  last_contacted_at?: string | null;
  /** Meta 131049: marketing templates are paused until this time. A new
   * inbound message clears the pause; Utility templates remain eligible. */
  whatsapp_marketing_suppressed_until?: string | null;
  whatsapp_marketing_suppression_code?: number | null;
  strict_area_match?: boolean | null;
  referrer?: string | null;
  referrer_contact_id?: string | null;
  requirements?: string | null;
  /** Independent buyer briefs captured outside the Engine. Matching
   * evaluates each active profile separately, preventing unrelated
   * areas, sizes and property types from becoming one impossible AND. */
  requirement_profiles?: ContactRequirementProfile[] | null;
  /** False parks the requirement (migrations 194/197): src/lib/matching.ts
   *  skips the contact entirely, so they reach no match, Radar event,
   *  digest or co-broker share. The text is kept as the record. */
  requirement_active?: boolean;
  /** The lead ended their enquiry — "Close my enquiry" on the enquiry
   *  templates, or an agent saying so (migration 230). Blocks every
   *  automated send at the dispatcher and drops the contact out of
   *  matching. An agent can still reply by hand from the inbox. */
  is_dead?: boolean;
  dead_at?: string | null;
  /** 'closed_enquiry' | 'stop_alerts' | 'manual' | 'bulk_cleanup' */
  dead_reason?: string | null;
  /** Filed away by an agent (migration 230). Same exclusions as
   *  `is_dead`, and hidden from the contact list. Reversible. */
  is_archived?: boolean;
  /** Retired by a contact merge; the record in `merged_into_id` lives on. */
  is_merged?: boolean;
  archived_at?: string | null;
  /** An agent's instruction that nothing is sent to this person — no
   *  WhatsApp (inbox replies included), no bot reply, no call. Unlike
   *  `is_dead` the contact stays live for matching and listings. */
  do_not_contact?: boolean;
  do_not_contact_at?: string | null;
  do_not_contact_reason?: string | null;
  min_roi?: number | null;
  /** Hard buyer constraint: only currently tenanted / pre-leased assets. */
  requires_tenanted?: boolean | null;
  /** AI-extracted structured preferences (migration 092) — populated by
   *  /api/contacts/extract-preferences from requirements + notes text.
   *  Explicit fields above always win; these fill the gaps. */
  pref_property_types?: string[] | null;
  pref_property_categories?: string[] | null;
  pref_bhk_min?: number | null;
  pref_bhk_max?: number | null;
  pref_budget_min?: number | null;
  pref_budget_max?: number | null;
  pref_land_area_min_sqft?: number | null;
  pref_land_area_max_sqft?: number | null;
  pref_areas?: string[] | null;
  pref_excluded_areas?: string[] | null;
  /** AI-extracted named projects/societies the buyer wants (migration 156),
   *  distinct from pref_areas localities. A property whose project/title
   *  matches one is a strong, decisive signal in src/lib/matching.ts. */
  pref_projects?: string[] | null;
  pref_min_roi?: number | null;
  /** AI-extracted form of a stated pre-leased / already-rented requirement. */
  pref_requires_tenanted?: boolean | null;
  pref_facing?: string[] | null;
  pref_towers?: string[] | null;
  pref_floor_min?: number | null;
  pref_floor_max?: number | null;
  /** AI-suggested Engine tag labels (migration 150) — display-only until
   *  an agent confirms one, which creates/attaches a real tag. */
  pref_suggested_tags?: string[] | null;
  /** AI-extracted / inferred listing intent(s): 'Sale' | 'Rent' | 'JV/JD' |
   *  'Built to Suit' (migration 117). Gates JV/BTS properties out of
   *  matching for contacts who haven't stated that intent. */
  pref_listing_types?: string[] | null;
  pref_source_hash?: string | null;
  pref_extracted_at?: string | null;
  /** The pref_budget_max the portal lead webhook seeded from the
   *  enquired listing's price (migration 20261004131500). While
   *  pref_budget_max still equals it, matching reads it as a ceiling
   *  with no implied floor. */
  pref_budget_anchor?: number | null;
  contact_notes?: { note_text: string }[] | null;
  /** Listing types of the properties this contact actually enquired
   *  about, hydrated by attachInquiredListingTypes (not a column).
   *  Stands in for pref_listing_types in matching when the contact
   *  never stated an intent. */
  inquired_listing_types?: string[] | null;
  last_inquired_property_id?: string | null;
  /** The portal ad this lead enquired about (migration 260). Once an
   *  agent maps the pair into property_portal_listings, every later lead
   *  quoting the same id resolves exactly instead of being scored. */
  lead_portal?: string | null;
  lead_portal_listing_id?: string | null;
  source?: string | null;
  /** Buyer's WhatsApp property-alert consent (migration 160) — managed
   *  by STOP ALERTS/START ALERTS chat commands and the buyer portal.
   *  'declined' excludes the contact from broadcast audiences. */
  buyer_alerts_consent?: string;
  /** When the match digest last asked a 'pending' buyer to opt in
   *  (migration 174). Set once — a buyer who never answered is never
   *  asked again. */
  buyer_alerts_consent_requested_at?: string | null;
  /** A date this contact asked to be checked back on. Unprompted
   *  new-listing pitches hold until then; alerts they opted into and
   *  replies to their own messages are unaffected. */
  pitch_quiet_until?: string | null;
  /** Org hierarchy (migration 082) — which agent/team this contact is
   *  scoped to. Null = unassigned (visible to Org Manager/Leader via the
   *  "unassigned queue" RLS branch; invisible to Org Agents). */
  assigned_agent_id?: string | null;
  assigned_team_id?: string | null;
  created_at: string | null;
  updated_at: string | null;
}

// ── Match Radar (migration 094) ─────────────────────────────

/** One matched target inside a match_events row — a contact match for
 *  'new_property' events, a property match for 'buyer_updated' events. */
export interface MatchEventTarget {
  id: string;
  name: string;
  /** Phone for contact targets; property_code for property targets. */
  detail: string | null;
  score: number;
  /** Honest chips from the matching engine's MatchDetails. */
  chips: string[];
}

/** An existing contact that can be added manually to a new-property
 * Radar alert. The server applies lifecycle, consent and tenant checks;
 * clients only render this deliberately small projection. */
export interface RadarManualContact {
  id: string;
  name: string | null;
  second_name: string | null;
  name_tag: string | null;
  phone: string;
  classification: 'Buyer' | 'Agent';
}

export interface MatchEvent {
  id: string;
  account_id: string;
  kind: 'new_property' | 'buyer_updated';
  property_id: string | null;
  contact_id: string | null;
  matches: MatchEventTarget[];
  status: 'new' | 'sent' | 'dismissed';
  sent_count: number;
  sent_at: string | null;
  send_claimed_at?: string | null;
  sent_target_ids?: string[] | null;
  created_at: string;
  updated_at: string;
  /** 'deal_mode' = cross-tenant Owners Den event (migration 134): the
   *  subject property belongs to ANOTHER tenant and is only visible
   *  through subject_snapshot until unlocked. */
  source?: 'internal' | 'deal_mode';
  /** Masked property snapshot for deal_mode events — see
   *  src/lib/den/masking.ts MaskedPropertySnapshot. */
  subject_snapshot?: import('@/lib/den/masking').MaskedPropertySnapshot | null;
  /** Hydrated by page queries, not stored columns. For deal_mode
   *  events this stays null (RLS blocks the cross-tenant join). */
  property?: Property | null;
  contact?: Contact | null;
}

// ── Showcase Pulse (migration 095) ──────────────────────────

export interface ShowcaseEvent {
  id: string;
  account_id: string;
  contact_id: string | null;
  property_id: string | null;
  session_key: string;
  /** Share-instance token the visit arrived through (migration 173). */
  share_id?: string | null;
  /** Contact whose personalized link this visitor arrived on without
   *  being that contact — a forwarded link (migration 20260926130000). */
  via_contact_id?: string | null;
  event_type:
    | 'open'
    | 'view_property'
    | 'map_click'
    | 'gallery'
    | 'search'
    | 'shortlist'
    | 'whatsapp_click';
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface Tag {
  id: string;
  user_id: string;
  name: string;
  color: string;
  created_at: string;
}

export interface ContactTag {
  id: string;
  contact_id: string;
  tag_id: string;
}

export interface CustomField {
  id: string;
  user_id: string;
  field_name: string;
  field_type: string;
  field_options?: Record<string, unknown>;
  created_at: string;
}

export interface ContactCustomValue {
  id: string;
  contact_id: string;
  custom_field_id: string;
  value?: string;
}

export interface ContactNote {
  id: string;
  contact_id: string;
  user_id: string | null;
  note_text: string;
  is_completed: boolean;
  created_at: string;
  updated_at?: string;
}

export type CallDirection = 'outbound' | 'inbound';
export type CallOutcome =
  | 'connected'
  | 'no_answer'
  | 'busy'
  | 'voicemail'
  | 'wrong_number'
  | 'callback_requested';

export interface CallLog {
  id: string;
  account_id: string;
  contact_id: string;
  user_id: string;
  called_at: string;
  direction: CallDirection;
  duration_seconds: number | null;
  outcome: CallOutcome;
  notes: string | null;
  recording_url?: string | null;
  transcript?: string | null;
  summary?: string | null;
  key_points?: string[] | null;
  action_items?: string[] | null;
  update_draft?: string | null;
  update_sent_at?: string | null;
  events_created_at?: string | null;
  created_at: string;
}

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

export interface Conversation {
  id: string;
  account_id?: string;
  user_id: string;
  contact_id: string;
  status: ConversationStatus;
  close_reason?: ConversationCloseReason | null;
  close_note?: string | null;
  closed_at?: string | null;
  assigned_agent_id?: string | null;
  /** Org hierarchy (migration 082) — routing-engine assignment fields. */
  assigned_team_id?: string | null;
  assigned_by?: string | null;
  routing_rule_used?: string | null;
  assigned_at?: string | null;
  last_message_text?: string;
  last_message_at?: string;
  unread_count: number;
  is_archived: boolean;
  bot_paused_at?: string | null;
  bot_paused_until?: string | null;
  awaiting_reply?: boolean;
  last_customer_message_at?: string | null;
  created_at: string;
  updated_at: string;
  contact?: Contact;
}

// ============================================================
// Org hierarchy (migration 082_org_hierarchy.sql)
// ============================================================

export interface Team {
  id: string;
  account_id: string;
  name: string;
  leader_id: string | null;
  created_at: string;
  updated_at: string;
}

export type RoutingRuleType =
  | 'locality_match'
  | 'source_match'
  | 'keyword_match'
  | 'round_robin'
  | 'fallback';

export interface RoutingRule {
  id: string;
  account_id: string;
  rule_type: RoutingRuleType;
  match_value: string | null;
  target_team_id: string | null;
  target_agent_id: string | null;
  priority: number;
  is_active: boolean;
  created_at: string;
}

export type SenderType = 'customer' | 'agent' | 'bot';
export type ContentType =
  | 'text'
  | 'image'
  | 'document'
  | 'audio'
  | 'video'
  | 'location'
  | 'template'
  /** Customer tapped a reply button or list row on a message we sent. */
  | 'interactive';
export type MessageStatus =
  'sending' | 'sent' | 'delivered' | 'read' | 'failed';

export interface Message {
  id: string;
  conversation_id: string;
  sender_type: SenderType;
  sender_id?: string;
  content_type: ContentType;
  content_text?: string;
  media_url?: string;
  template_name?: string;
  message_id?: string;
  status: MessageStatus;
  created_at: string;
  reply_to_message_id?: string;
  /** Engine-local pin. Nothing changes on the contact's phone — the
   *  Cloud API's pin endpoint takes group recipients only. */
  pinned_at?: string | null;
  pinned_by?: string | null;
  /** Engine-local hide. The customer's copy is NOT deleted; Meta has no
   *  revoke endpoint for a sent message. */
  deleted_at?: string | null;
  deleted_by?: string | null;
  /** Who wrote an inbound GROUP message. In a 1:1 thread the
   *  conversation identifies the author; in a group it cannot. */
  sender_wa_id?: string | null;
  sender_contact_id?: string | null;
  /**
   * Only set when `content_type === 'interactive'` — the stable id of
   * the button or list row the customer tapped. The Flows engine uses
   * this to route the next node; the inbox bubble uses it as a styling
   * cue (renders with a "↩ button reply" affordance).
   */
  interactive_reply_id?: string;
  /**
   * Error information when message delivery fails.
   * Contains user-friendly error details from Meta API.
   */
  error_info?: string;
  /** Structured delivery failure fields. These never alter content_text. */
  error_code?: number | null;
  retry_after?: string | null;
  /**
   * An internal note that never reached WhatsApp — written by staff
   * commands (`SET BUDGET 2CR`). Rendered as a centred note rather
   * than an outgoing bubble, so it can't be mistaken for something
   * the contact received.
   */
  private?: boolean;
}

export type ReactionActor = 'customer' | 'agent';

export interface MessageReaction {
  id: string;
  message_id: string;
  conversation_id: string;
  actor_type: ReactionActor;
  actor_id?: string;
  emoji: string;
  created_at: string;
}

export interface WhatsAppConfig {
  id: string;
  user_id: string;
  phone_number_id: string;
  waba_id?: string;
  access_token: string;
  verify_token?: string;
  status: 'connected' | 'disconnected';
  connected_at?: string;
  /**
   * Set when POST /{phone_number_id}/register last succeeded. NULL
   * means the number was saved but never actually subscribed for
   * webhooks on Meta's side — inbound events will be silently lost.
   */
  registered_at?: string;
  /** Set when POST /{waba_id}/subscribed_apps last succeeded. */
  subscribed_apps_at?: string;
  /** Last error from /register; cleared on success. */
  last_registration_error?: string;
  catalog_id?: string;
  auto_sync_catalog?: boolean;
  integration_type?: 'sandbox' | 'web_qr' | 'official_api';
  trial_ends_at?: string | null;
  sandbox_code?: string | null;
  sandbox_message_count?: number;
  sandbox_message_limit?: number;
  migrated_from_sandbox_at?: string | null;
  migrated_sandbox_code?: string | null;
  display_phone_number?: string | null;
  previous_display_phone_number?: string | null;
  number_changed_at?: string | null;
  onboarded_via?: 'manual' | 'embedded_signup' | 'coexistence' | null;
  business_id?: string | null;
  additional_waba_ids?: string[] | null;
  token_expires_at?: string | null;
  updated_at?: string;
}

export interface WhatsAppNumberProfile {
  id: string;
  label: string;
  phone_number_id: string;
  display_phone_number: string | null;
  verified_name: string | null;
  waba_id: string | null;
  catalog_id: string | null;
  auto_sync_catalog: boolean;
  registered_at: string | null;
  last_registration_error: string | null;
  last_activated_at: string | null;
  auto_reply_enabled: boolean;
  auto_reply_message: string | null;
  created_at: string;
  is_active: boolean;
}

export interface SandboxSenderMapping {
  sender_phone: string;
  account_id: string;
  sandbox_code: string;
  created_at?: string;
  updated_at?: string;
  last_message_at?: string | null;
}

export interface SandboxSystemTemplate {
  id: string;
  name: string;
  language: string;
  category: string;
  body: string;
  header_type?: string | null;
  header_text?: string | null;
  footer?: string | null;
  buttons?: unknown;
  created_at?: string;
}

export interface SystemSetting {
  key: string;
  value: unknown;
  updated_at?: string;
}

// Raw Meta status enum. We persist this verbatim from Meta (sync + webhook)
// rather than collapsing to a local TitleCase set — distinctions like
// PAUSED vs DISABLED vs IN_APPEAL drive the edit/resubmit/delete flows.
// DRAFT is the local-only state before the row is submitted to Meta.
export type MessageTemplateStatus =
  | 'DRAFT'
  | 'PENDING'
  | 'APPROVED'
  | 'REJECTED'
  | 'PAUSED'
  | 'DISABLED'
  | 'IN_APPEAL'
  | 'PENDING_DELETION';

export type TemplateButton =
  | { type: 'QUICK_REPLY'; text: string }
  | { type: 'URL'; text: string; url: string; example?: string }
  | { type: 'PHONE_NUMBER'; text: string; phone_number: string }
  | { type: 'COPY_CODE'; text: string; example: string };

export interface TemplateSampleValues {
  body?: string[];
  header?: string[];
}

export interface MessageTemplate {
  id: string;
  user_id: string;
  name: string;
  category: 'Marketing' | 'Utility' | 'Authentication';
  language?: string;
  header_type?: 'text' | 'image' | 'video' | 'document';
  header_content?: string;
  header_handle?: string;
  header_media_url?: string;
  body_text: string;
  footer_text?: string;
  buttons?: TemplateButton[];
  sample_values?: TemplateSampleValues;
  status?: MessageTemplateStatus;
  meta_template_id?: string;
  rejection_reason?: string;
  quality_score?: 'GREEN' | 'YELLOW' | 'RED';
  submission_error?: string;
  last_submitted_at?: string;
  /** When a reader of this language signed the copy off (migration
   *  244). Null blocks submission of a non-English Engine template,
   *  and is cleared automatically whenever the body changes. */
  translation_reviewed_at?: string | null;
  translation_reviewed_by?: string | null;
  /** Which revision of ConvoReal's shipped copy this row was built
   *  from (migration 253), so an account's own rewording stays
   *  distinguishable from copy that has simply fallen behind ours.
   *  Null on rows predating the column and on account-authored
   *  templates. See src/lib/whatsapp/template-drift.ts. */
  copy_revision?: string | null;
  created_at: string;
}

export interface Pipeline {
  id: string;
  user_id: string;
  account_id?: string;
  name: string;
  created_at: string;
}

export interface PipelineStage {
  id: string;
  pipeline_id: string;
  name: string;
  position: number;
  color: string;
  stage_type?: string | null;
  created_at: string;
}

export type DealStatus = 'open' | 'won' | 'lost';

export interface Deal {
  id: string;
  user_id: string;
  pipeline_id: string;
  stage_id: string;
  /**
   * Nullable after migration 004 — becomes NULL when the referenced
   * contact is deleted (ON DELETE SET NULL). History preserved.
   */
  contact_id: string | null;
  conversation_id?: string | null;
  assigned_to?: string | null;
  title: string;
  value: number;
  currency?: string | null;
  notes?: string | null;
  expected_close_date?: string | null;
  /** The day the deal actually closed, as opposed to the forecast in
   *  `expected_close_date` (migration 20260914114500). */
  actual_close_date?: string | null;
  status?: string | null;
  created_at: string | null;
  updated_at?: string | null;
  property_id?: string | null;
  property?: Property;
  contact?: Contact;
  stage?: PipelineStage;
  assignee?: Profile;
  brokerage_type?: string | null;
  brokerage_value?: number | null;
  brokerage_amount?: number | null;
  brokerage_paid_at?: string | null;
  /** Transaction Workspace (migration 20260918010000). Provenance,
   *  bundle and Den linkage; the financial columns are internal only
   *  and deny-listed in src/lib/deals/financials.ts. */
  source_journey_item_id?: string | null;
  deal_group_id?: string | null;
  deal_room_id?: string | null;
  agreed_consideration?: number | null;
  registered_consideration?: number | null;
  other_component?: number | null;
  token_amount?: number | null;
  token_received_at?: string | null;
  token_instrument_ref?: string | null;
  tds_status?: string | null;
  tds_amount?: number | null;
  payment_instrument_refs?: string | null;
  brokerage_received_amount?: number | null;
  /** Co-broking (migration 20260928042711). Internal only. */
  deal_position?: string | null;
  co_broker_payout_total?: number | null;
  lost_reason?: string | null;
  lost_note?: string | null;
}

// ── Journey Mind Map (migration 131) ────────────────────────

/** Several people, one requirement — a couple buying together, or two
 *  colleagues from one firm (migration 288). Not a merge: each keeps
 *  their own contact row, number, consent and WhatsApp thread. */
export type PartyKind = 'household' | 'company' | 'partners';

export interface ContactPartyMember {
  contact_id: string;
  is_primary: boolean;
  name: string | null;
  phone: string | null;
}

export interface ContactPartySummary {
  id: string;
  name: string | null;
  kind: PartyKind;
  members: ContactPartyMember[];
}

/** What a stage means for a relationship (migration 286). `closing`
 *  and `won` put the deal past the enquiry, which holds the contact out
 *  of the follow-up radar. */
export type JourneyStageKind = 'prospecting' | 'closing' | 'won' | 'lost';

export interface JourneyStage {
  id: string;
  account_id: string;
  name: string;
  color: string;
  position: number;
  stage_kind: JourneyStageKind;
  pipeline_stage_id?: string | null;
  created_at: string;
  updated_at: string;
}

export type JourneyItemStatus = 'active' | 'dropped';

/** How a journey item landed on the map (migration 138). */
export type JourneyItemSource =
  'manual' | 'whatsapp_share' | 'chat_import' | 'inquiry_import';

/** One contact×property pair on the Journey mind map. `stage_id` is the
 *  FURTHEST stage reached; status 'dropped' means it exited at that
 *  stage (with `drop_reason`). Buyer view groups by contact_id, seller
 *  view groups by property_id — same rows, both directions. `hidden`
 *  items stay off the canvas and wait in the Captured tray. */
export interface JourneyItem {
  id: string;
  account_id: string;
  contact_id: string;
  property_id: string;
  stage_id: string;
  status: JourneyItemStatus;
  source: JourneyItemSource;
  hidden: boolean;
  drop_reason?: string | null;
  dropped_at?: string | null;
  /** Planned next step (migration 142) — ghost node on the map until
   *  reached or cleared; any stage move clears it. */
  planned_stage_id?: string | null;
  planned_at?: string | null;
  /** The lead's own yes on this listing (Interested / Shortlist tap,
   *  showcase check-in visit or call); interested outranks shortlisted. */
  lead_interest?: 'interested' | 'shortlisted' | null;
  lead_interest_at?: string | null;
  notes?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
  /** Hydrated by page queries, not stored columns. */
  contact?: Contact | null;
  property?: Property | null;
}

export type JourneyEventType =
  | 'added'
  | 'advanced'
  | 'moved'
  | 'dropped'
  | 'reactivated'
  | 'hidden'
  | 'unhidden'
  | 'planned'
  | 'plan_cleared'
  | 'client_response'
  | 'outbound_whatsapp'
  | 'converted_to_deal';

export interface JourneyEvent {
  id: string;
  account_id: string;
  item_id: string;
  event_type: JourneyEventType;
  from_stage_id?: string | null;
  to_stage_id?: string | null;
  reason?: string | null;
  metadata?: Record<string, unknown> | null;
  created_by?: string | null;
  dedupe_key?: string | null;
  created_at: string;
}

export interface JourneyStageNote {
  id: string;
  account_id: string;
  item_id: string;
  stage_id: string | null;
  stage_name: string;
  stage_color?: string | null;
  note: string;
  created_by?: string | null;
  created_by_name?: string | null;
  created_at: string;
}

export interface JourneyOverviewGroup {
  subject_id: string;
  active_count: number;
  dropped_count: number;
  captured_count: number;
  interested_count?: number;
  interested_hidden_count?: number;
  furthest_stage_id: string;
  lost_stage_id?: string | null;
  last_updated: string;
  contact_name?: string | null;
  contact_phone?: string | null;
  contact_name_tag?: string | null;
  property_title?: string | null;
  property_code?: string | null;
  property_location?: string | null;
}

export interface JourneyOverviewEnquiry {
  subject_id: string;
  enquiry_count: number;
  last_enquired_at: string | null;
  last_enquiry_source: string | null;
  enquiry_source_count: number;
  enquiry_sources: string[] | null;
}

export type BroadcastStatus =
  'draft' | 'scheduled' | 'sending' | 'sent' | 'failed';
export type RecipientStatus =
  | 'pending'
  | 'sent'
  | 'delivered'
  | 'read'
  | 'replied'
  | 'failed'
  | 'rate_limited';

export interface Broadcast {
  id: string;
  user_id: string;
  name: string;
  template_name: string;
  template_language: string;
  template_variables?: Record<string, unknown>;
  audience_filter?: Record<string, unknown>;
  header_media_url?: string | null;
  scheduled_at?: string;
  status: BroadcastStatus;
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
  broadcast_id: string;
  /**
   * Nullable after migration 004 — becomes NULL when the referenced
   * contact is deleted (ON DELETE SET NULL). History preserved; the
   * UI renders "Unknown" for orphaned rows.
   */
  contact_id: string | null;
  status: RecipientStatus;
  sent_at?: string;
  delivered_at?: string;
  read_at?: string;
  replied_at?: string;
  error_message?: string;
  retry_count?: number;
  retry_after?: string | null;
  /** Set once a member sent the message from their own WhatsApp instead. */
  personal_sent_at?: string | null;
  /**
   * Meta's message id, persisted when the broadcast send succeeds so
   * the webhook can mirror status updates back onto the recipient row.
   * Added in migration 003.
   */
  whatsapp_message_id?: string;
  created_at: string;
  contact?: Contact;
}

// ============================================================
// Automations (migration 006)
// ============================================================

export type AutomationTriggerType =
  | 'new_message_received'
  | 'first_inbound_message'
  | 'keyword_match'
  | 'new_contact_created'
  | 'conversation_assigned'
  | 'tag_added'
  | 'time_based';

export type AutomationStepType =
  | 'send_message'
  | 'send_template'
  | 'add_tag'
  | 'remove_tag'
  | 'assign_conversation'
  | 'update_contact_field'
  | 'create_deal'
  | 'wait'
  | 'condition'
  | 'send_webhook'
  | 'close_conversation';

export type AutomationLogStatus = 'success' | 'partial' | 'failed';

export interface KeywordMatchTriggerConfig {
  keywords: string[];
  match_type: 'exact' | 'contains';
  case_sensitive?: boolean;
}

export interface TagTriggerConfig {
  tag_id: string;
}

export interface TimeBasedTriggerConfig {
  /** Cron expression or simple HH:mm string; engine can accept either. */
  schedule: string;
  timezone?: string;
}

export type AutomationTriggerConfig =
  | Record<string, never>
  | KeywordMatchTriggerConfig
  | TagTriggerConfig
  | TimeBasedTriggerConfig
  | Record<string, unknown>;

export interface SendMessageStepConfig {
  text: string;
  /** Skip the send when the contact's own message is the latest one. */
  skip_if_waiting?: boolean;
}

export interface SendTemplateStepConfig {
  template_name: string;
  language?: string;
  variables?: Record<string, string>;
}

export interface TagStepConfig {
  tag_id: string;
}

export interface AssignConversationStepConfig {
  mode: 'specific' | 'round_robin';
  agent_id?: string;
}

export interface UpdateContactFieldStepConfig {
  field: string;
  value: string;
}

export interface CreateDealStepConfig {
  pipeline_id: string;
  stage_id: string;
  title: string;
  value?: number;
}

export interface WaitStepConfig {
  amount: number;
  unit: 'minutes' | 'hours' | 'days';
}

export type ConditionSubject =
  'contact_field' | 'tag_presence' | 'message_content' | 'time_of_day';

export interface ConditionStepConfig {
  subject: ConditionSubject;
  /** e.g. field name, tag id, substring, or "HH:mm-HH:mm" depending on subject */
  operand?: string;
  /** For contact_field equals / message_content contains — comparison value */
  value?: string;
}

export interface SendWebhookStepConfig {
  url: string;
  headers?: Record<string, string>;
  body_template?: string;
}

export type AutomationStepConfig =
  | SendMessageStepConfig
  | SendTemplateStepConfig
  | TagStepConfig
  | AssignConversationStepConfig
  | UpdateContactFieldStepConfig
  | CreateDealStepConfig
  | WaitStepConfig
  | ConditionStepConfig
  | SendWebhookStepConfig
  | Record<string, never>
  | Record<string, unknown>;

export interface Automation {
  id: string;
  /** Account tenancy key — every automation belongs to one account
   *  (migration 017 made the column NOT NULL). The engine looks up
   *  active automations by this field on inbound webhook events. */
  account_id: string;
  /** Original author. Used for log audit + outbound message
   *  sender-of-record, never for tenancy isolation. */
  user_id: string;
  name: string;
  description?: string;
  trigger_type: AutomationTriggerType;
  trigger_config: AutomationTriggerConfig;
  is_active: boolean;
  execution_count: number;
  last_executed_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface AutomationStep {
  id: string;
  automation_id: string;
  parent_step_id?: string | null;
  branch?: 'yes' | 'no' | null;
  step_type: AutomationStepType;
  step_config: AutomationStepConfig;
  position: number;
  created_at: string;
}

export interface AutomationLogStepResult {
  step_id: string;
  step_type: AutomationStepType;
  status: 'success' | 'skipped' | 'failed';
  detail?: string;
}

export interface AutomationLog {
  id: string;
  automation_id: string;
  user_id: string;
  contact_id: string | null;
  trigger_event: string;
  steps_executed: AutomationLogStepResult[];
  status: AutomationLogStatus;
  error_message?: string | null;
  created_at: string;
  contact?: Contact;
}

// ============================================================
// Real Estate Inventory (021_real_estate_inventory.sql)
// ============================================================

export interface Property {
  id: string;
  account_id: string;
  user_id: string | null;
  title: string;
  description?: string;
  /** Listing/quote price — the advertised figure, and the only price a
   *  public surface may show. */
  price: number;
  /** Rate quoted per Sq.Ft. at intake (migration 167). `price` is derived
   *  from it once an area is known; this keeps what the owner quoted. */
  price_per_sqft?: number | null;
  /** What the seller will actually accept, as a total and/or a per-Sq.Ft.
   *  rate (migration 216). Internal — absent from PUBLIC_PROPERTY_FIELDS
   *  and DEN_PROPERTY_SELECT, and reaches a buyer only through the
   *  WhatsApp lead Q&A when the account has opted in. */
  seller_final_price?: number | null;
  seller_final_price_per_sqft?: number | null;
  seller_final_price_at?: string | null;
  seller_final_price_source?: 'manual' | 'chat' | null;
  /** Final sale price captured when status → Sold. Optional, never buyer-facing. */
  sold_price?: number | null;
  location: string;
  type: string;
  status: string;
  listing_type?: 'Sale' | 'Rent' | 'JV/JD' | 'Built to Suit';
  rent_per_month?: number | null;
  maintenance?: number | null;
  advance?: number | null;
  gst?: number | null;
  /** JV/JD deal terms. */
  jv_structure?: 'Revenue Share' | 'Area Share' | 'Hybrid' | null;
  owner_share_percent?: number | null;
  builder_share_percent?: number | null;
  goodwill_amount?: number | null;
  /** Built to Suit lease terms. */
  bts_lease_years?: number | null;
  bts_lock_in_years?: number | null;
  bts_escalation_percent?: number | null;
  /** Land/JV deal notes (migration 118) — internal only, used to prefill
   *  the "Share via Email" draft. Never shown on the public showcase. */
  ownership_status?: string | null;
  land_use_zoning?: string | null;
  deal_remarks?: string | null;
  /** Title/extent of a raw land parcel (migration 195). */
  legal_status?: string | null;
  conversion_type?: string | null;
  /** Possession / handover date (migration 198). Day granularity —
   *  stored and carried as 'YYYY-MM-DD', never parsed through Date. */
  possession_date?: string | null;
  bedrooms?: number;
  bathrooms?: number;
  /** Unit details for portal posting (migration 179). */
  furnishing?: 'Furnished' | 'Semi-Furnished' | 'Unfurnished' | null;
  floor_number?: number | null;
  total_floors?: number | null;
  balconies?: number | null;
  /** Amenities-step details for portal posting (migration 206). */
  flooring?: string | null;
  power_backup?: 'None' | 'Partial' | 'Full' | null;
  area_sqft?: number;
  area_unit?: string;
  land_area?: number;
  land_area_unit?: string;
  super_built_area?: number;
  sublocality?: string;
  city?: string;
  state?: string;
  project?: string;
  /** The project this unit belongs to (migration 227). `project` above
   *  holds the same name as text and is kept in sync by a trigger, so
   *  every reader that predates this column keeps working. */
  project_id?: string | null;
  /** "G03", "1402", "Villa 7" — free text; numbering conventions are
   *  the builder's, not ours. */
  unit_no?: string | null;
  tower?: string | null;
  /** Locality coordinates (migration 093) — from the form's Places
   *  autocomplete pick or the server-side geocode fallback. */
  latitude?: number | null;
  longitude?: number | null;
  locality_place_id?: string | null;
  geocode_attempted_at?: string | null;
  locality_canonical?: string | null;
  /** Location guard (migration 175). NULL = derived from type: houses,
   *  villas, farm houses and land default to 'locality' (exact address,
   *  map pin and coordinates hidden), everything else to 'exact'. */
  location_privacy?: 'exact' | 'locality' | null;
  /** Showcase gating (migration 254). NULL = derived ('open'). 'teaser'
   *  reduces the public page to a stub behind a request-access gate. */
  showcase_visibility?: 'open' | 'teaser' | null;
  /** Showcase audience (migration 20261013041500). NULL = derived ('all').
   *  'buyers_only' withholds the listing from the co-broker view. */
  showcase_audience?: 'all' | 'buyers_only' | null;
  /** Set by the showcase serializer, never stored: this row was reduced
   *  to its teaser for the current viewer. */
  teaser_gated?: boolean;
  /** Teaser substitute for `price`, which is withheld — an exact figure
   *  plus a locality is near-unique in a thin market. */
  price_band?: string | null;
  /** How many photos exist behind the gate, without their URLs. Counts
   *  public and private together — after the confidential switch moves
   *  them (migration 255) the public array is empty. */
  image_count?: number;
  /** Photos moved to the private bucket BY the confidential switch
   *  (migration 255), so un-gating restores exactly these and leaves
   *  hand-locked ones private. */
  gated_locked_images?: string[];
  /** Photos moved to the non-public bucket (migration 175) — served only
   *  through the authenticated proxy or an approved reveal token. */
  private_images?: string[];
  /** Set by the masking helpers, never stored: this row was
   *  locality-substituted for the current viewer. */
  location_guarded?: boolean;
  /** Set by the masking helpers, never stored: this viewer is holding
   *  the exact address and map pin — either because the listing was
   *  never guarded, or because a share grant (migration 198) unmasked
   *  the link they arrived on. */
  location_revealed?: boolean;
  /** Attached by the masking helpers so a viewer can see how many
   *  photos exist behind the guard without receiving their paths. */
  private_images_count?: number;
  /** Set by the masking helpers, never stored: a share grant
   *  (migration 199) opened the guarded photos to this viewer. The
   *  paths still never travel — they fetch each one through
   *  /api/public/share-grant/[token]/image/[index]. */
  private_images_revealed?: boolean;
  earns_rent?: boolean;
  /** Set by the public serializer, never stored: which land paper types
   *  a land listing holds, without the files or custom names. */
  land_document_types?: string[];
  /** Transient fields attached by the tiered location search
   *  (GET /api/properties?near_lat=...), not stored columns. */
  distance_km?: number | null;
  location_tier?: 'exact' | 'nearby';
  land_zone?: string;
  ideal_for?: string;
  dimensions?: string;
  road_width?: number;
  road_width_unit?: string;
  facing_direction?: string;
  khata_epid?: string | null;
  khata_form?: 'A' | 'B' | null;
  year_built?: number | null;
  nearby_highlights?: string[];
  is_published: boolean;
  /** Account-wide star: shown as an interest-filter chip on Contacts (capped at 6). */
  is_starred?: boolean;
  features: string[];
  images: string[];
  /** Auto-generated listing teaser video (migration 151). */
  video_url?: string | null;
  video_status?: 'queued' | 'processing' | 'ready' | 'failed' | null;
  video_language?: string | null;
  video_error?: string | null;
  video_generated_at?: string | null;
  /** Unlisted YouTube copy of the listing video (migration 153). */
  youtube_video_id?: string | null;
  youtube_status?: 'queued' | 'uploading' | 'ready' | 'failed' | null;
  youtube_error?: string | null;
  youtube_uploaded_at?: string | null;
  documents?: string[];
  google_map_link?: string | null;
  property_code?: string;
  /** Internal agent notes — Engine-only, never shown on the public showcase. */
  notes?: string | null;
  /** Internal free-text search tags (migration 192) — Engine-only, never
   *  shown on the public showcase. Searchable via the generated tags_text
   *  column in GET /api/properties and by the shared buyer matcher. */
  tags?: string[];
  owner_contact_id?: string | null;
  owner?: Contact | null;
  interested_contacts?: Contact[];
  /** Thumbs-up tally from public showcase visitors (migration 158). */
  like_count?: number;
  /** 1–10 buyer interest rating tallies from showcase visitors (migration 159). */
  rating_count?: number;
  rating_total?: number;
  rental_income?: number | null;
  roi?: number | null;
  /** Floor-wise rent roll for pre-leased commercial buildings
   *  (migration 130) — Engine-only, never shown on the public showcase.
   *  Shape: src/lib/inventory/floor-tenancies.ts FloorTenancy[]. */
  floor_tenancies?:
    import('@/lib/inventory/floor-tenancies').FloorTenancy[] | null;
  /** Per-floor plan drawings (migration 285). Unlike floor_tenancies
   *  this applies to any property type.
   *  Shape: src/lib/inventory/floor-plans.ts FloorPlan[]. */
  floor_plans?: import('@/lib/inventory/floor-plans').FloorPlan[] | null;
  listing_source?: 'owner' | 'agent' | 'whatsapp_lister' | 'web_lister';
  /** Upstream property this listing was imported from via a co-broker
   *  share (migration 154) — cross-account lineage for indirect-reach
   *  counting. Never shown on the public showcase. */
  source_property_id?: string | null;
  /** Owners Den sell-readiness flag (migration 133). 'soft' = quietly
   *  open to offers (masked matching pool only), 'aggressive' =
   *  actively selling (matched buyers notified immediately). */
  deal_mode?: 'off' | 'soft' | 'aggressive';
  deal_mode_updated_at?: string | null;
  deal_mode_set_by?: 'owner' | 'staff' | null;
  /** Owner's optional floor for Deal Mode offers (migration 135). */
  min_bid?: number | null;
  agent_details?: {
    id: string;
    name: string;
    phone: string;
    email?: string | null;
    avatar_url?: string | null;
  } | null;
  created_at: string;
  updated_at: string;
  meta_catalog_synced_at?: string | null;
  meta_catalog_error?: string | null;
}

// ============================================================
// Learned facts (219_learned_facts.sql)
// ============================================================

export interface LearnedFact {
  id: string;
  account_id: string;
  entity_type: 'property' | 'contact';
  entity_id: string;
  field: string;
  previous_value: unknown;
  value: unknown;
  /** The sentence this was read out of — what a reviewer confirms. */
  evidence: string;
  source: 'agent_reply' | 'lead_message' | 'owner_reply' | 'portal_sync';
  /** 'auto' wrote on sight and left this as the audit row; 'propose'
   *  wrote nothing until a human said so. */
  disposition: 'auto' | 'propose';
  status: 'pending' | 'approved' | 'rejected' | 'applied';
  contact_id: string | null;
  conversation_id: string | null;
  message_id: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
}

// ============================================================
// Showcase Website Settings (033_add_showcase_settings.sql)
// ============================================================

// The brokerage's name is NOT here — it lives once, on `accounts.name`,
// and reaches public pages via ShowcaseData.accountName. This table used
// to carry its own `website_name` copy (plus a `website_url` nothing ever
// read), so the showcase and the WhatsApp templates could greet the same
// client under two different brands.
export interface ShowcaseSettings {
  id: string;
  account_id: string;
  contact_phone: string;
  whatsapp_message_template: string;
  flyer_ai_provider?: 'google' | 'huggingface';
  currency?: string;
  default_country_code?: string;
  meta_pixel_id?: string | null;
  subdomain?: string | null;
  theme?: string;
  showcase_style?: ShowcaseStyle;
  showcase_3d_enabled?: boolean;
  visitor_gate_enabled?: boolean;
  public_business_description?: string | null;
  public_areas_served?: string[] | null;
  public_property_expertise?: string[] | null;
  created_at: string;
  updated_at: string;
}

// ============================================================
// Email Sync Settings (059_create_email_sync_configs.sql)
// ============================================================

export interface EmailSyncConfig {
  id: string;
  account_id: string;
  is_active: boolean;
  auto_reply_enabled: boolean;
  auto_reply_text: string | null;
  auto_reply_template_name: string | null;
  last_verification_code: string | null;
  last_verification_link: string | null;
  last_verification_at: string | null;
  created_at: string;
  updated_at: string;
}

// ============================================================
// Liaisoning People Directory (147_liaisons.sql)
// ============================================================

/** One service a liaison handles, with the fee they quoted for it. */
export interface LiaisonService {
  /** e.g. "Khata transfer", "New khata", "EC", "Registration" */
  name: string;
  /** What the liaison charges us, in INR. Null when it varies case-by-case. */
  fee: number | null;
  /** What we bill the client for this service, in INR. Margin = client_charge - fee. */
  client_charge?: number | null;
  /** Qualifier for the fee, e.g. "per property, excl. govt charges". */
  fee_note?: string | null;
}

export interface Liaison {
  id: string;
  account_id: string;
  user_id?: string | null;
  name: string;
  phone: string | null;
  alt_phone: string | null;
  email: string | null;
  /** Where they operate: "BBMP Bommanahalli", "SRO Jayanagar", ... */
  office_area: string | null;
  services: LiaisonService[];
  notes: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export type LiaisonJobStatus = 'open' | 'completed' | 'cancelled';

/** One actual engagement with a liaison (148_liaison_jobs.sql). */
export interface LiaisonJob {
  id: string;
  account_id: string;
  user_id?: string | null;
  liaison_id: string;
  /** Snapshot — rate-card entries get renamed, jobs keep their label. */
  service_name: string;
  contact_id: string | null;
  property_id: string | null;
  /** Agreed for this job; may differ from the directory rate card. */
  client_charge: number | null;
  liaison_fee: number | null;
  status: LiaisonJobStatus;
  notes: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
  /** Joined rows from client-side reads. */
  liaisons?: { name: string } | null;
  contacts?: { id: string; name: string | null; phone: string } | null;
  properties?: { id: string; title: string } | null;
  liaison_job_payments?: LiaisonJobPayment[];
}

/** Cash movement on a job: 'in' from client, 'out' to the liaison. */
export interface LiaisonJobPayment {
  id: string;
  account_id: string;
  job_id: string;
  user_id?: string | null;
  direction: 'in' | 'out';
  amount: number;
  paid_on: string;
  note: string | null;
  created_at: string;
}

/** One stage of a liaison process workflow (149_liaison_workflows.sql). */
export interface LiaisonWorkflowStage {
  /** e.g. "Case login", "ARO approval" */
  name: string;
  /** Who acts/approves at this stage: "Case worker", "ARO", "JD", "DC". */
  authority: string | null;
  /** Indicative duration in days. Null when it varies. */
  duration_days: number | null;
  /** Client-facing explanation of what happens in this stage. */
  description: string | null;
}

/** Client-shareable explanation of a government process, stage by stage. */
export interface LiaisonWorkflow {
  id: string;
  account_id: string;
  user_id?: string | null;
  service_name: string;
  description: string | null;
  /** Array order is the process order. */
  stages: LiaisonWorkflowStage[];
  created_at: string;
  updated_at: string;
}

/**
 * A multi-unit development: one row for the facts every unit shares.
 *
 * The units themselves stay `Property` rows pointing back through
 * `project_id` — they are what gets sold, shared, matched and digested
 * to owners, and all of that is built on properties.
 *
 * Ownership is per unit, on `Property.owner_contact_id`, so a tower
 * held by one seller and a landowner share split across eight need no
 * different shape.
 */
export interface ProjectReraRegistration {
  number: string;
  /** What this registration covers, e.g. "Phase 1" or "Towers A-D". */
  covers: string;
}

export interface Project {
  id: string;
  account_id: string;
  name: string;
  /** Stable even after a rename, so a shared link keeps resolving. */
  slug: string;
  /** The global RERA registry row, when this project is registered. */
  rera_project_id?: string | null;
  builder?: string | null;
  location?: string | null;
  sublocality?: string | null;
  city?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  amenities?: string[];
  images?: string[];
  brochure_url?: string | null;
  description?: string | null;
  possession_date?: string | null;
  /** As declared by the builder — not the count of units this
   *  brokerage holds, which is derived. */
  total_units?: number | null;
  total_floors?: number | null;
  towers?: number | null;
  total_land_acres?: number | null;
  /** As typed by the agent or found online; never checked against the
   *  RERA portal, so it is shown as unverified. */
  rera_number?: string | null;
  /** Every registration the project holds, one per phase or block; as
   *  unverified as `rera_number`, which mirrors the first of them. */
  rera_registrations?: ProjectReraRegistration[] | null;
  highlights?: string[];
  clubhouse?: string | null;
  /** Names of the sites an online lookup drew its details from. */
  detail_sources?: string[];
  is_published: boolean;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * What a project's units add up to right now. Computed by the
 * project_unit_stats RPC, never stored — a saved floor price goes
 * stale the day the cheapest unit sells.
 */
export interface ProjectUnitStats {
  project_id: string;
  units: number;
  available: number;
  sold_or_contract: number;
  /** Over AVAILABLE units only: quoting a price nobody can buy is the
   *  fault this avoids. Null when no available unit is priced. */
  min_price: number | null;
  max_price: number | null;
  min_rate_per_sqft: number | null;
  max_rate_per_sqft: number | null;
  min_bedrooms: number | null;
  max_bedrooms: number | null;
}

export interface AgencyService {
  id: string;
  account_id: string;
  title: string;
  slug: string | null;
  meta_title: string | null;
  meta_description: string | null;
  content: string | null;
  description: string | null;
  icon: string | null;
  is_active: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface AgencyArticle {
  id: string;
  account_id: string;
  title: string;
  slug: string | null;
  meta_title: string | null;
  meta_description: string | null;
  excerpt: string | null;
  content: string | null;
  image_url: string | null;
  published_at: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}
